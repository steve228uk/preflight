import {execFileSync, spawnSync} from 'node:child_process';
import {copyFileSync, cpSync, mkdirSync, mkdtempSync, renameSync, existsSync, rmSync, symlinkSync, writeFileSync} from 'node:fs';
import {join, resolve} from 'node:path';
import {nativeBinaryVersion} from './native-binary';

if (process.platform !== 'darwin' || process.arch !== 'arm64') throw Error('Build the desktop app on an Apple Silicon Mac.');
const root = resolve(import.meta.dir, '..');
const dist = join(root, 'dist', 'desktop');
const helper = join(root, 'dist', 'preflight');
const version = nativeBinaryVersion(helper);
const minimumMacOS = '13.0';
const iconSource = join(root, 'docs/brand/icon-composer/Preflight - Iris Fold');
const run = (program: string, args: string[]) => execFileSync(program, args, {cwd: root, stdio: 'inherit'});
const xcode = spawnSync('xcodebuild', ['-version'], {encoding: 'utf8'});
const layeredIcon = Number(xcode.stdout?.match(/^Xcode (\d+)/m)?.[1]) >= 26;
run('cargo', ['build', '--locked', '--release', '--manifest-path', 'desktop/Cargo.toml']);
mkdirSync(dist, {recursive:true});
const staging = mkdtempSync(join(dist, '.package-'));
const bundle = join(staging, 'Preflight.app');
const contents = join(bundle, 'Contents');
const resources = join(contents, 'Resources');
const signIdentity = process.env.PREFLIGHT_SIGN_IDENTITY || '-';
const hardened = signIdentity === '-' ? [] : ['--options', 'runtime', '--timestamp'];
try {
  for (const directory of ['MacOS', 'Helpers', 'Resources']) mkdirSync(join(contents, directory), {recursive:true});
  copyFileSync(join(root, 'desktop/target/release/preflight-desktop'), join(contents, 'MacOS/Preflight'));
  copyFileSync(helper, join(contents, 'Helpers/preflight'));
  const marketplace = join(resources, '.claude-plugin');
  mkdirSync(marketplace);
  copyFileSync(join(root, 'desktop/claude-marketplace.json'), join(marketplace, 'marketplace.json'));
  cpSync(join(root, 'plugins/claude'), join(resources, 'claude-plugin'), {recursive: true});
  if (layeredIcon) {
    const icon = join(staging, 'Preflight.icon');
    cpSync(iconSource + '.icon', icon, {recursive: true});
    run('xcrun', ['actool', icon, '--compile', resources, '--platform', 'macosx',
      '--minimum-deployment-target', minimumMacOS, '--app-icon', 'Preflight',
      '--output-partial-info-plist', join(staging, 'icon-info.plist')]);
    if (!existsSync(join(resources, 'Assets.car')) || !existsSync(join(resources, 'Preflight.icns'))) {
      throw Error('Xcode did not produce the layered icon and legacy icon for Preflight.');
    }
  } else {
    run('sips', ['-s', 'format', 'icns', iconSource + '.png', '--out', join(resources, 'Preflight.icns')]);
  }
  writeFileSync(join(contents,'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>dev.preflight.desktop</string>
<key>CFBundleExecutable</key><string>Preflight</string>
<key>CFBundleName</key><string>Preflight</string>
<key>CFBundleDisplayName</key><string>Preflight</string>
${layeredIcon ? '<key>CFBundleIconName</key><string>Preflight</string>\n' : ''}<key>CFBundleIconFile</key><string>Preflight.icns</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleShortVersionString</key><string>${version}</string>
<key>CFBundleVersion</key><string>${version}</string>
<key>LSMinimumSystemVersion</key><string>${minimumMacOS}</string>
<key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict>
<key>NSExceptionDomains</key><dict><key>127.0.0.1</key><dict>
<key>NSExceptionAllowsInsecureHTTPLoads</key><true/>
</dict></dict></dict>
</dict></plist>\n`);
  const helperEntitlements = signIdentity === '-' ? [] : ['--entitlements', 'desktop/helper-entitlements.plist'];
  run('codesign', ['--force', '--sign', signIdentity, ...hardened, ...helperEntitlements, join(contents,'Helpers/preflight')]);
  run('codesign', ['--force', '--sign', signIdentity, ...hardened, bundle]);
  run('codesign', ['--verify', '--deep', '--strict', bundle]);
  const zip = join(staging, 'Preflight-macos-arm64.zip');
  run('ditto', ['-c', '-k', '--keepParent', bundle, zip]);
  const dmg = join(staging, 'Preflight-macos-arm64.dmg');
  if (process.env.PREFLIGHT_DMG === '1') {
    const installer = join(staging, 'installer');
    mkdirSync(installer);
    run('ditto', [bundle, join(installer, 'Preflight.app')]);
    symlinkSync('/Applications', join(installer, 'Applications'));
    run('hdiutil', ['create', '-volname', 'Preflight', '-srcfolder', installer, '-fs', 'HFS+', '-format', 'UDZO', dmg]);
    run('codesign', ['--force', '--sign', signIdentity, ...(signIdentity === '-' ? [] : ['--timestamp']), dmg]);
    run('codesign', ['--verify', '--strict', dmg]);
  }
  const target = join(dist, 'Preflight.app');
  if (existsSync(target)) renameSync(target, join(staging, 'previous.app'));
  try { renameSync(bundle, target); }
  catch (error) {
    if (existsSync(join(staging,'previous.app'))) renameSync(join(staging,'previous.app'), target);
    throw error;
  }
  renameSync(zip, join(dist, 'Preflight-macos-arm64.zip'));
  if (existsSync(dmg)) renameSync(dmg, join(dist,'Preflight-macos-arm64.dmg'));
  console.log(target);
} finally { rmSync(staging, {recursive: true, force:true}); }
