import { execFile } from 'node:child_process';
import { isAbsolute } from 'node:path';
import { promisify } from 'node:util';

const execute = promisify(execFile);
const unavailable = () => Object.assign(new Error('Folder picker unavailable. Enter the repository path.'), {status: 503});

export async function chooseFolder(signal: AbortSignal): Promise<string | null> {
  let command: string;
  let args: string[];
  if (process.platform === 'darwin') {
    command = '/usr/bin/osascript';
    args = ['-e', 'try\nactivate\nreturn POSIX path of (choose folder with prompt "Choose a repository folder")\non error number -128\nreturn ""\nend try'];
  } else if (process.platform === 'linux' && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) && Bun.which('zenity')) {
    command = 'zenity';
    args = ['--file-selection', '--directory', '--title=Choose a repository folder'];
  } else if (process.platform === 'linux' && (process.env.DISPLAY || process.env.WAYLAND_DISPLAY) && Bun.which('kdialog')) {
    command = 'kdialog';
    args = ['--title', 'Choose a repository folder', '--getexistingdirectory'];
  } else {
    throw unavailable();
  }
  try {
    const result = await execute(command, args, { signal, timeout: 120_000, maxBuffer: 64 * 1024 });
    const path = result.stdout.replace(/\n$/, '');
    if (!path) return null;
    if (!isAbsolute(path)) throw unavailable();
    return path;
  } catch (error) {
    // Linux dialogs use exit code 1 when dismissed. macOS handles cancel in AppleScript.
    if (process.platform === 'linux' && (error as {code?: number}).code === 1 &&
        !(error as {stderr?: string}).stderr?.trim()) return null;
    throw unavailable();
  }
}
