import { credentials } from '@preflight/server';
import type { ReviewFocus, ReviewSettings } from '../../core/src/review-focus';
import { api, cliPort, ensureDaemon } from './daemon';

export function reviewSettings(reviewFocus?: ReviewFocus): Promise<ReviewSettings> {
  return api('/review-preferences', reviewFocus === undefined ? {} : {method:'PUT', data:{reviewFocus}});
}

// Only the device browser receives the owner bootstrap link. The calling host
// gets a fixed receipt, even when the OS opener fails.
export async function openConnectionSettings() {
  try {
    await ensureDaemon();
    const url = new URL('/bootstrap', 'http://127.0.0.1:' + cliPort());
    url.hash = new URLSearchParams({token:credentials().bootstrapToken, page:'connections'}).toString();
    const opener = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer.exe' : 'xdg-open';
    const child = Bun.spawn([opener, url.href], {stdin:'ignore', stdout:'ignore', stderr:'ignore'});
    if (await child.exited === 0) return {opened:true};
  } catch { /* Never forward opener errors, which can contain its arguments. */ }
  throw new Error('Open Preflight on this device, then choose Settings → Connections. From a terminal, run preflight open.');
}
