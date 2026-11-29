import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import cliPackage from '../packages/cli/package.json';

export function nativeBinaryVersion(binary: string): string {
  const {platform, arch} = process;
  if (!['darwin','linux'].includes(platform) || !['arm64','x64'].includes(arch)) {
    throw Error('Package the desktop integration on a supported macOS or Linux host.');
  }
  if (!existsSync(binary)) throw Error('Preflight executable missing. Run bun run build or pass --binary PATH.');
  const format = execFileSync('file',['-bL', binary],{encoding:'utf8',env:{...process.env,LC_ALL:'C'}});
  const nativePlatform = platform === 'darwin' ? format.includes('Mach-O') : format.includes('ELF');
  const nativeArch = arch === 'arm64' ? /arm64|aarch64/.test(format) : /x86_64|x86-64/.test(format);
  if (!nativePlatform || !nativeArch) throw Error(`Supply a compiled Preflight executable for ${platform}-${arch}.`);
  const version = execFileSync(binary, ['--version'], {encoding:'utf8'}).trim();
  if (version !== cliPackage.version) throw Error('Binary and CLI package versions differ. Rebuild before packaging.');
  return version;
}
