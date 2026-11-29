import { execFileSync } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import template from '../plugins/claude-desktop/manifest.json';
import { nativeBinaryVersion } from './native-binary';

const root = resolve(import.meta.dir, '..');
const {values} = parseArgs({options: {
  binary: {type:'string'},
  'output-dir': {type:'string'},
}});
const binary = resolve(values.binary ?? join(root, 'dist/preflight'));
const output = resolve(values['output-dir'] ?? join(root, 'dist/release'));
const {platform, arch} = process;
const version = nativeBinaryVersion(binary);
if (!Bun.which('zip')) throw new Error('Install the zip utility to build an MCPB bundle.');

await mkdir(output, {recursive:true});
const staging = await mkdtemp(join(output,'.claude-package-'));
const archive = join(staging,'extension.mcpb');
const destination = join(output,`preflight-claude-${platform}-${arch}.mcpb`);
try {
  await mkdir(join(staging,'server'));
  const manifest = {...template,version,compatibility:{platforms:[platform]}};
  await writeFile(join(staging,'manifest.json'), JSON.stringify(manifest,null,2) + '\n');
  await copyFile(join(root,'LICENSE'),join(staging,'LICENSE'));
  await copyFile(join(root,'packages/web/public/brand/preflight-icon.png'),join(staging,'icon.png'));
  const entry = join(staging,manifest.server.entry_point);
  await copyFile(binary,entry);
  await chmod(entry,0o755);
  execFileSync('zip',['-q','-X','-1',archive,'manifest.json','LICENSE','icon.png',manifest.server.entry_point],{cwd:staging});
  await rename(archive,destination);
  console.log(destination);
} finally {
  await rm(staging,{force:true,recursive:true});
}
