import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { chmod, copyFile, mkdir, mkdtemp, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { nativeBinaryVersion } from './native-binary';

const root = resolve(import.meta.dir, '..');
const {values} = parseArgs({options: {binary: {type:'string'}, 'output-dir': {type:'string'}}});
const binary = resolve(values.binary ?? join(root, 'dist/preflight'));
const version = nativeBinaryVersion(binary);
const output = resolve(values['output-dir'] ?? join(root, 'dist/release'));
const target = process.platform + '-' + process.arch;
await mkdir(output, {recursive:true});
const staging = await mkdtemp(join(output, '.preflight-release-'));

async function checksum(name: string) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(join(output, name))) hash.update(chunk);
  return hash.digest('hex') + '  ' + name;
}

function makeTarball(file: string, entries: string[]) {
  execFileSync('tar', ['-czf', join(staging, file), ...entries], {
    cwd: staging, env: {...process.env, COPYFILE_DISABLE:'1'},
  });
}

try {
  for (const host of ['chatgpt', 'claude']) {
    execFileSync(process.execPath, [join(root, 'scripts/package-' + host + '.ts'), '--binary', binary, '--output-dir', output], {stdio:'inherit'});
  }
  await copyFile(binary, join(staging, 'preflight'));
  await chmod(join(staging, 'preflight'), 0o755);
  await copyFile(join(root, 'install.sh'), join(staging, 'install.sh'));
  await copyFile(join(root, 'scripts/connect-chatgpt.sh'), join(staging, 'connect-chatgpt.sh'));
  await copyFile(join(root, 'docs/installation.md'), join(staging, 'INSTALL.md'));
  await copyFile(join(root, 'LICENSE'), join(staging, 'LICENSE'));
  const cli = 'preflight-cli-' + target + '.tar.gz';
  const marketplace = 'preflight-chatgpt-marketplace-' + target + '.tar.gz';
  makeTarball(cli, ['preflight', 'install.sh', 'connect-chatgpt.sh', 'INSTALL.md', 'LICENSE']);
  makeTarball(marketplace, ['install.sh', 'INSTALL.md', 'LICENSE', '-C', output, 'chatgpt-marketplace']);
  await rename(join(staging, cli), join(output, cli));
  await rename(join(staging, marketplace), join(output, marketplace));
  const files = [cli, marketplace, 'preflight-chatgpt-' + target + '.zip', 'preflight-claude-' + target + '.mcpb'];
  const sums = await Promise.all(files.map(checksum));
  const checksumName = 'SHA256SUMS-' + target + '.txt';
  await writeFile(join(staging, checksumName), sums.join('\n') + '\n');
  await rename(join(staging, checksumName), join(output, checksumName));
  console.log('Preflight ' + version + ' · ' + target + '\n' + files.concat(checksumName).join('\n'));
} finally {
  await rm(staging, {recursive:true, force:true});
}
