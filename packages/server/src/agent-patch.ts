import { PreflightError, type PreflightCore, type Snapshot, type Review } from '@preflight/core';
import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, mkdtemp, open, realpath, rename, rm, rmdir, unlink, writeFile, link } from 'node:fs/promises';
import { constants } from 'node:fs';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { spawn } from 'node:child_process';
import type { Readable } from 'node:stream';
import { homedir } from 'node:os';

type Image = { data: Buffer; mode: number } | null;
export type PatchBase = {cwd: string; files: Record<string, string | null>};
const FILE_LIMIT = 2 * 1024 * 1024;
const COPY_LIMIT = 64 * 1024 * 1024;
const OUTPUT_LIMIT = 64 * 1024;
const sensitive = /^(?:\.git|\.claude|\.codex|\.env(?:$|\..*)|\.mcp\.json|\.npmrc|\.netrc|\.pypirc|\.ssh|\.aws)$/i;

function safePath(value: unknown): string {
  if (typeof value !== 'string' || !value || value.length > 500 || /[\\:\x00-\x1f\x7f]/.test(value) ||
      value.split('/').some(part => !part || part === '.' || part === '..' || sensitive.test(part)))
    throw new PreflightError('Choose a regular repository file inside the checkout.', 422);
  return value;
}

function fingerprint(image: Image) {
  return image ? createHash('sha256').update(String(image.mode)).update('\0').update(image.data).digest('hex') : null;
}

async function imageAt(root: string, file: string): Promise<Image> {
  const path = join(root,safePath(file));
  let directory = root;
  for (const part of file.split('/').slice(0,-1)) {
    directory = join(directory,part);
    const stat = await statAt(directory);
    if (!stat) return null;
    if (!stat.isDirectory()) throw new PreflightError('Patch paths cannot use symlinks or special files.',422);
  }
  const expected = await statAt(path);
  if (!expected) return null;
  if (!expected.isFile() || expected.nlink !== 1 || expected.size > FILE_LIMIT)
    throw new PreflightError('Patch paths require regular, single-link files below 2 MiB.',422);
  const handle = await open(path,constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.ino !== expected.ino || stat.nlink !== 1 || stat.size > FILE_LIMIT)
      throw new PreflightError('An affected file changed while it was being read.',409);
    const data = Buffer.alloc(stat.size + 1);
    const {bytesRead} = await handle.read(data,0,data.length,0);
    if (bytesRead !== stat.size) throw new PreflightError('An affected file changed while it was being read.',409);
    return {data:data.subarray(0,bytesRead),mode:stat.mode & 0o777};
  } finally { await handle.close(); }
}

function statAt(path: string) {
  return lstat(path).catch((error:NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null;
    throw error;
  });
}

async function* readChunks(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader();
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return;
      yield chunk.value;
    }
  } finally { reader.releaseLock(); }
}

async function collect(stream: ReadableStream<Uint8Array>, max: number) {
  let length = 0;
  const chunks: Uint8Array[] = [];
  for await (const chunk of readChunks(stream)) {
    if (length < max) chunks.push(chunk.subarray(0,max-length));
    length += chunk.length;
  }
  return Buffer.concat(chunks).toString('utf8') + (length > max ? '\n[Output limit reached]' : '');
}

async function git(cwd: string, args: string[], input?: string) {
  const child = Bun.spawn(['git','--no-pager','--literal-pathspecs','-c','core.fsmonitor=false','-c','core.hooksPath=/dev/null',...args],{
    cwd,env:{PATH:process.env.PATH,HOME:process.env.HOME,GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_OPTIONAL_LOCKS:'0',GIT_TERMINAL_PROMPT:'0',GIT_NO_LAZY_FETCH:'1',GIT_ALLOW_PROTOCOL:'',...(input && {GIT_CEILING_DIRECTORIES:dirname(cwd)})},
    stdin:input === undefined ? 'ignore' : new Blob([input]),stdout:'pipe',stderr:'pipe',
  });
  const timer = setTimeout(() => child.kill(),12_000);
  try {
    const [out,err,code] = await Promise.all([collect(child.stdout,COPY_LIMIT),collect(child.stderr,4000),child.exited]);
    if (code !== 0) throw new PreflightError(`Git could not complete ${args[0]}: ${err.trim().slice(0,500)}`,422);
    return out;
  } finally { clearTimeout(timer); }
}

async function checkoutRoot(core: PreflightCore, review: Review, snapshot: Snapshot) {
  if (review.status !== 'open' || review.source || review.latestSnapshotId !== snapshot.id || !isAbsolute(review.repoPath))
    throw new PreflightError('Open the latest snapshot of a registered local checkout to edit files.',409);
  const cwd = await realpath(review.repoPath);
  const [repo,common,head,branch] = await Promise.all([
    git(cwd,['rev-parse','--show-toplevel']),git(cwd,['rev-parse','--git-common-dir']),
    git(cwd,['rev-parse','--verify','HEAD']),git(cwd,['symbolic-ref','--quiet','--short','HEAD']),
  ]);
  if (await realpath(repo.trim()) !== cwd || await realpath(resolve(cwd,common.trim())) !== review.repoIdentity ||
      head.trim() !== snapshot.head || branch.trim() !== review.branch ||
      core.getReview(review.id).latestSnapshotId !== snapshot.id || core.getReview(review.id).status !== 'open')
    throw new PreflightError('The registered checkout or branch changed. Refresh the snapshot before editing.',409);
  return cwd;
}

async function checkoutFiles(cwd: string) {
  const files = (await git(cwd,['ls-files','-z','--cached','--others','--exclude-standard'])).split('\0').filter(Boolean);
  return new Set(files);
}

export async function readCheckoutFile(core: PreflightCore, review: Review, snapshot: Snapshot, input: {path:unknown;offset?:unknown}) {
  const cwd = await checkoutRoot(core,review,snapshot);
  const path = safePath(input.path);
  if (!(await checkoutFiles(cwd)).has(path)) throw new PreflightError('File is outside the tracked and visible checkout.',404);
  const image = await imageAt(cwd,path);
  if (!image || image.data.includes(0)) throw new PreflightError('Choose an existing text file.',422);
  const offset = input.offset ?? 0;
  const text = new TextDecoder('utf-8',{fatal:true}).decode(image.data);
  if (typeof offset !== 'number' || !Number.isSafeInteger(offset) || offset < 0 || offset > text.length)
    throw new PreflightError('Invalid offset.');
  let end = Math.min(offset+6000,text.length);
  if (end < text.length && /[\uD800-\uDBFF]/.test(text[end-1] ?? '')) end--;
  return {path,offset,text:text.slice(offset,end),nextOffset:end < text.length ? end : null};
}

async function patchPaths(scratch: string, patch: string) {
  if (!patch.startsWith('diff --git ') || /^(rename|copy) (from|to) |^GIT binary patch$|^Binary files |^(new file mode|deleted file mode) (?!100[67][0-7]{2}$)|^old mode |^new mode /m.test(patch) || patch.includes('\0'))
    throw new PreflightError('Provide a unified Git text patch for regular files. Use a deletion and addition for a rename.',422);
  const stats = await git(scratch,['apply','--numstat','-z','-'],patch);
  const files = stats.split('\0').filter(Boolean).map(row => {
    const match = /^\d+\t\d+\t(.+)$/s.exec(row);
    if (!match) throw new PreflightError('Invalid Git text patch.',422);
    return safePath(match[1]);
  });
  if (!files.length || files.length > 80 || new Set(files).size !== files.length)
    throw new PreflightError('A patch must change 1 to 80 distinct files.',422);
  return files;
}

async function writeImage(root: string, file: string, image: Image) {
  if (!image) return;
  const path = join(root,file);
  await mkdir(dirname(path),{recursive:true,mode:0o700});
  await writeFile(path,image.data,{mode:image.mode});
}

async function inScratch<T>(home: string, run: (path:string) => Promise<T>) {
  const directory = join(home,'agent-work');
  await mkdir(directory,{recursive:true,mode:0o700});
  const scratch = await mkdtemp(join(directory,'patch-'));
  try { return await run(scratch); }
  finally { await rm(scratch,{recursive:true,force:true}); }
}

async function simulate(scratch: string, cwd: string, patch: string, base?: PatchBase) {
  const files: Record<string,string|null> = Object.create(null);
  const before = new Map<string,Image>();
  const paths = await patchPaths(scratch,patch);
  const visible = await checkoutFiles(cwd);
  let size = 0;
  for (const file of paths) {
    const image = await imageAt(cwd,file);
    if (image && !visible.has(file)) throw new PreflightError('A patch cannot change an ignored checkout file.',422);
    if (image && (size += image.data.length) > COPY_LIMIT) throw new PreflightError('Patch contents exceed the copy limit.',413);
    files[file] = fingerprint(image);
    if (base && (!Object.hasOwn(base.files,file) || base.files[file] !== files[file]))
      throw new PreflightError('An affected file changed after the preview. Ask the agent for a fresh patch.',409);
    before.set(file,image);
    await writeImage(scratch,file,image);
  }
  await git(scratch,['apply','--whitespace=nowarn','-'],patch);
  return {base:{cwd,files},before,after:new Map(await Promise.all(paths.map(async file => [file,await imageAt(scratch,file)] as const)))};
}

async function checkBase(core:PreflightCore, review:Review, snapshot:Snapshot, base?:PatchBase) {
  const cwd = await checkoutRoot(core,review,snapshot);
  if ((base && base.cwd !== cwd) || (await core.inspectSnapshot(review.id)).hash !== snapshot.hash)
    throw new PreflightError('The checkout changed. Refresh the snapshot and ask for a fresh patch.',409);
  return cwd;
}

export async function preparePatch(core:PreflightCore, review:Review, snapshot:Snapshot, patch:string) {
  const cwd = await checkBase(core,review,snapshot);
  return inScratch(core.home,async scratch => (await simulate(scratch,cwd,patch)).base);
}

async function replaceImage(root:string,file:string,image:Image,expected:Image,created:string[]) {
  const path = join(root,file);
  const assertCurrent = async () => {
    if (fingerprint(await imageAt(root,file)) !== fingerprint(expected))
      throw new PreflightError('An affected file changed while applying the patch.',409);
  };
  await assertCurrent();
  if (!image) return unlink(path);
  const missing: string[] = [];
  for (let parent = dirname(path); parent !== root && !await statAt(parent); parent = dirname(parent)) missing.push(parent);
  for (const parent of missing.reverse()) { await mkdir(parent,{mode:0o755}); created.push(parent); }
  const temp = join(dirname(path),'.preflight-' + randomUUID());
  try {
    await writeFile(temp,image.data,{flag:'wx',mode:image.mode});
    await assertCurrent();
    // A new file must never replace another process's newly created file.
    if (expected) await rename(temp,path);
    else await link(temp,path);
  } finally { await rm(temp,{force:true}); }
}

export async function applyAgentPatch(core:PreflightCore,review:Review,snapshot:Snapshot,patch:string,base:PatchBase) {
  const cwd = await checkBase(core,review,snapshot,base);
  return inScratch(core.home,async scratch => {
    const {before,after} = await simulate(scratch,cwd,patch,base);
    await checkoutRoot(core,review,snapshot);
    const changed: string[] = [], created: string[] = [];
    try {
      for (const [file,image] of after) {
        await replaceImage(cwd,file,image,before.get(file)!,created);
        changed.push(file);
      }
    } catch (error) {
      const restored = await Promise.allSettled(changed.reverse().map(file => replaceImage(cwd,file,before.get(file)!,after.get(file)!,created)));
      for (const directory of created.reverse()) await rmdir(directory).catch(() => {});
      if (restored.some(result => result.status === 'rejected'))
        throw new PreflightError('An affected file changed during recovery. Inspect the checkout before retrying.',409);
      throw error;
    }
    return `Applied ${changed.length} ${changed.length === 1 ? 'file' : 'files'}. Refresh the snapshot to review the working changes.`;
  });
}

export async function resolveValidationProgram(name:string) {
  if (process.platform !== 'darwin' || !Bun.which('/usr/bin/sandbox-exec'))
    throw new PreflightError('The isolated command runner is unavailable on this device.',503);
  const paths = ['/usr/bin','/bin','/opt/homebrew/bin','/usr/local/bin',join(homedir(),'.bun','bin'),join(homedir(),'.local','bin')];
  const executable = Bun.which(name,{PATH:paths.join(':')});
  if (!executable) throw new PreflightError('This validation program was not found in the supported executable locations.',422);
  return realpath(executable);
}

export async function validateAgentPatch(
  core:PreflightCore,review:Review,snapshot:Snapshot,patch:string,base:PatchBase,
  argv:string[],signal:AbortSignal,onOutput:(output:string)=>void,
) {
  const cwd = await checkBase(core,review,snapshot,base);
  if (process.platform !== 'darwin' || !Bun.which('/usr/bin/sandbox-exec'))
    throw new PreflightError('The isolated command runner is unavailable on this device.',503);
  return inScratch(core.home,async scratch => {
    const {before} = await simulate(scratch,cwd,patch,base);
    let size = 0;
    for (const file of await checkoutFiles(cwd)) {
      if (before.has(file) || file.split('/').some(part => sensitive.test(part))) continue;
      const image = await imageAt(cwd,file).catch((error:unknown) => {
        if (error instanceof PreflightError && error.status === 422) return null;
        throw error;
      });
      if (!image) continue;
      size += image.data.length;
      if (size > COPY_LIMIT) throw new PreflightError('The checkout is too large for isolated validation.',413);
      await writeImage(scratch,file,image);
    }
    const root = await realpath(scratch);
    signal.throwIfAborted();
    const executable = argv[0]!;
    if (!isAbsolute(executable) || await realpath(executable) !== executable)
      throw new PreflightError('The validation program changed after the preview.',409);
    const profile = `(version 1)
      (deny default)
      (import "dyld-support.sb")
      (allow process-exec process-fork sysctl-read)
      (allow file-read* file-map-executable (subpath "/usr/bin") (subpath "/bin") (subpath "/usr/lib") (subpath "/System") (subpath "/Library/Apple/usr") (literal ${JSON.stringify(executable)}))
      (allow file-read* file-write* (subpath ${JSON.stringify(root)}))
      (allow file-read-metadata (literal "/") (literal "/private") (literal "/Users"))
      (allow file-read* file-write-data (literal "/dev/null"))
      (allow mach-lookup (global-name "com.apple.system.logger"))
      (deny network*)
    `;
    const child = spawn('/usr/bin/sandbox-exec',['-p',profile,...argv],{
      cwd:root,env:{PATH:'/usr/bin:/bin',HOME:root,TMPDIR:root,LANG:'en_US.UTF-8'},detached:true,stdio:['ignore','pipe','pipe'],
    });
    const abort = () => { if (child.pid) try { process.kill(-child.pid,'SIGKILL'); } catch {} };
    const exited = new Promise<number|null>((resolve,reject) => {
      child.once('error',reject);
      child.once('exit',code => { abort(); resolve(code); });
    });
    const timer = setTimeout(abort,60_000);
    signal.addEventListener('abort',abort,{once:true});
    let output = '';
    const pipe = async (stream:Readable) => {
      const decoder = new TextDecoder();
      for await (const chunk of stream) {
        if (output.length >= OUTPUT_LIMIT) continue;
        output += decoder.decode(chunk,{stream:true}).slice(0,OUTPUT_LIMIT-output.length);
        onOutput(output);
      }
    };
    try {
      const [,,code] = await Promise.all([pipe(child.stdout),pipe(child.stderr),exited]);
      signal.throwIfAborted();
      return {output,code};
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort',abort);
    }
  });
}
