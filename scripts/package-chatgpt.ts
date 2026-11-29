import { execFileSync } from 'node:child_process';
import { chmod, copyFile, link, lstat, mkdir, mkdtemp, readFile, readdir, rename, rm, rmdir, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { nativeBinaryVersion } from './native-binary';
import { parseArgs } from 'node:util';

const root = resolve(import.meta.dir, '..');
const {values} = parseArgs({options:{
  binary:{type:'string'}, 'output-dir':{type:'string'}, help:{type:'boolean'},
}});
if (values.help) {
  console.log('bun scripts/package-chatgpt.ts [--binary <native-preflight>] [--output-dir <directory>]');
  process.exit(0);
}

const binary = resolve(values.binary ?? join(root, 'dist/preflight'));
const version = nativeBinaryVersion(binary);
const output = resolve(values['output-dir'] ?? join(root, 'dist/release'));
const source = join(root, 'plugins/chatgpt');
const plugin = JSON.parse(await readFile(join(source, 'plugin.json'), 'utf8'));
if (version !== plugin.version) throw Error(`Native Preflight version ${version} differs from plugin version ${plugin.version}.`);

// Be explicit about the paths this packager may replace. Refuse a modified
// marketplace rather than deleting files when the output also serves as a user's install.
async function optionalEntry(path: string) {
  try { return await lstat(path); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
}

async function verifyPrevious(dir: string, staged: string, expected: string[], previousZip: string | null) {
  if (!(await lstat(dir)).isDirectory()) throw Error(`Expected a regular marketplace directory at ${dir}.`);
  const remaining = new Set(expected);
  const folders: string[] = [];
  async function inspect(folder: string) {
    for (const entry of await readdir(join(dir,folder),{withFileTypes:true})) {
      const relative = join(folder,entry.name);
      if (entry.isDirectory() && expected.some(path => path.startsWith(relative + '/'))) {
        await inspect(relative);
        folders.push(relative);
        continue;
      }
      if (!entry.isFile() || !remaining.delete(relative)) throw Error(`Unexpected marketplace entry: ${relative}. Choose a fresh output directory.`);
      const path = join(dir,relative);
      if ((await lstat(path)).size > 100 * 2**20) throw Error(`Unexpected marketplace file size: ${relative}.`);
      // Earlier builds shipped no receipt. The sibling plugin ZIP records
      // the bytes we previously produced, even when upgrading the executable.
      const prefix = 'plugins/preflight/';
      const original = previousZip && relative.startsWith(prefix)
        ? execFileSync('unzip',['-p',previousZip,relative.slice(prefix.length)],{maxBuffer:100 * 2**20 + 1})
        : await readFile(join(staged,relative));
      if (!(await readFile(path)).equals(original)) throw Error(`Modified marketplace file: ${relative}. Choose a fresh output directory.`);
    }
  }
  await inspect('');
  if (remaining.size) throw Error('Existing marketplace is incomplete. Choose a fresh output directory.');
  return folders;
}

const existingOutput = await optionalEntry(output);
if (existingOutput && !existingOutput.isDirectory()) throw Error('Output must be a regular directory, not a file or symlink.');
await mkdir(output,{recursive:true});
const stage = await mkdtemp(join(output,'.preflight-chatgpt-'));
const marketplaceName = 'chatgpt-marketplace';
const market = join(stage,marketplaceName);
const pack = join(market,'plugins/preflight');
let preserveBackup = false;
const zipName = `preflight-chatgpt-${process.platform}-${process.arch}.zip`;
try {
  const binaryEntry = 'bin/preflight';
  const entries = [
    [binary,binaryEntry], [join(source,'plugin.json'),'plugin.json'],
    [join(source,'skills/preflight/SKILL.md'),'skills/preflight/SKILL.md'],
    [join(root,'LICENSE'),'LICENSE'],
    ...['preflight-mark.png','preflight-icon.png'].map(name => [join(root,'packages/web/public/brand',name), 'assets/' + name]),
  ];
  let total = 0;
  for (const [path, entry] of entries) {
    const size = (await stat(path)).size;
    if (size > 100 * 2**20) throw Error(`ChatGPT ZIP member ${entry} exceeds 100 MiB.`);
    total += size;
    await mkdir(dirname(join(pack,entry)),{recursive:true});
    await copyFile(path,join(pack,entry));
  }
  await chmod(join(pack,binaryEntry),0o755);
  const config = await readFile(join(source,'mcp.json'),'utf8');
  await writeFile(join(pack,'mcp.json'),config);
  if (total + Buffer.byteLength(config) > 512 * 2**20) throw Error('Extracted ChatGPT ZIP exceeds 512 MiB.');

  // Archive only named distributable files. Daemon state and developer configuration live outside this tree.
  const paths = [...entries.map(([,entry]) => entry), 'mcp.json'];
  const archive = join(stage,zipName);
  execFileSync('zip',['-q','-X',archive,...paths],{cwd:pack});
  if ((await stat(archive)).size > 100_000_000) throw Error('Compressed ChatGPT ZIP exceeds 100 MB.');

  const catalogDir = join(market,'.agents/plugins');
  await mkdir(catalogDir,{recursive:true});
  await writeFile(join(catalogDir,'marketplace.json'),JSON.stringify({
    name:'preflight-local',interface:{displayName:'Preflight'},
    plugins:[{name:'preflight',source:{source:'local',path:'./plugins/preflight'},policy:{installation:'AVAILABLE',authentication:'ON_INSTALL'},category:'Developer Tools'}],
  },null,2)+'\n');
  const destination = join(output,marketplaceName);
  const archivePath = join(output,zipName);
  const oldArchive = await optionalEntry(archivePath);
  if (oldArchive && !oldArchive.isFile()) throw Error('The existing ZIP must be a regular file.');
  const backup = join(stage,'previous-marketplace');
  const files = ['.agents/plugins/marketplace.json', ...paths.map(path => 'plugins/preflight/' + path)];
  const exists = await optionalEntry(destination);
  if (exists && !exists.isDirectory()) throw Error('The marketplace path must be a regular directory.');
  if (exists) {
    // Move the old tree to private staging before validating it. On rejection
    // restore it untouched, or preserve the backup if another writer claimed the path.
    await rename(destination,backup);
    preserveBackup = true;
  }
  let folders: string[] = [];
  let publishedArchive = false;
  const archiveBackup = join(stage,'previous.zip');
  try {
    if (exists) folders = await verifyPrevious(backup,market,files,oldArchive ? archivePath : null);
    if (oldArchive) await link(archivePath,archiveBackup);
    await rename(archive,archivePath);
    publishedArchive = true;
    await rename(market,destination);
  } catch (error) {
    if (publishedArchive) {
      if (oldArchive) await rename(archiveBackup,archivePath);
      else await unlink(archivePath);
    }
    if (exists) {
      if (await optionalEntry(destination)) throw Error(`Packaging interrupted. Previous marketplace preserved at ${backup}.`,{cause:error});
      await rename(backup,destination);
      preserveBackup = false;
    }
    throw error;
  }
  if (exists) {
    // Remove recognized files individually. An unexpected addition keeps the
    // backup in place and can never be swept up by recursive stage cleanup.
    for (const file of files) await unlink(join(backup,file));
    for (const folder of folders) await rmdir(join(backup,folder));
    await rmdir(backup);
    preserveBackup = false;
  }
  console.log(join(output,zipName));
  console.log(destination);
} finally { if (!preserveBackup) await rm(stage,{recursive:true,force:true}); }
