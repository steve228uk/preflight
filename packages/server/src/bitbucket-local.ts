import { closeSync, constants, fstatSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { collectReviewRequests } from '../../core/src/review-requests';

const origin = 'https://api.bitbucket.org';
const maxResponse = 5 * 1024 * 1024;
const fail = (status: number, message: string) => Object.assign(new Error(message), {status});
type Credential = {email?: string; token: string; uuid: string; displayName: string};
export type BitbucketFetch = (url: string, options: RequestInit) => Promise<Response>;
export type BitbucketReader = {
  json<T = unknown>(path: string): Promise<T>;
  text(path: string, maxBytes?: number): Promise<string>;
};

function checkedUrl(url: URL) {
  if (url.origin !== origin || url.username || url.password || !url.pathname.startsWith('/2.0/') || url.hash) {
    throw fail(502, 'Invalid Bitbucket API address.');
  }
  return url;
}

function reader(email: string | undefined, token: string, transport: BitbucketFetch): BitbucketReader {
  const authorization = email === undefined ? 'Bearer ' + token : 'Basic ' + Buffer.from(email + ':' + token).toString('base64');
  async function read(path: string, limit: number, accept: string) {
    let url = checkedUrl(path.startsWith('/') ? new URL('/2.0' + path, origin) : new URL(path));
    const signal = AbortSignal.timeout(12000);
    for (let hop = 0; hop < 3; hop++) {
      const response = await transport(url.href, {method: 'GET', redirect: 'manual', signal,
        headers: {Authorization: authorization, Accept: accept, 'User-Agent': 'Preflight/0.1'}})
        .catch(() => { throw fail(504, 'Bitbucket is unreachable. Try again.'); });
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        await response.body?.cancel();
        const location = response.headers.get('location');
        if (!location) throw fail(502, 'Invalid Bitbucket redirect.');
        url = checkedUrl(new URL(location, url));
        continue;
      }
      if (!response.ok) {
        await response.body?.cancel();
        switch (response.status) {
          case 401: throw fail(401, email === undefined
            ? 'Bitbucket rejected the API token. Check that it is an active, scoped Bitbucket API token.'
            : 'Bitbucket rejected the credentials. Check that the Atlassian account email matches the token, or try connecting with the token alone.');
          case 403: throw fail(403, path === '/user'
            ? 'Bitbucket denied account access. Check that the token has the read:user:bitbucket scope.'
            : 'Bitbucket denied access. Check repository access and token read permissions.');
          case 404: throw fail(404, 'Bitbucket could not find this resource.');
          case 429: throw fail(429, 'Bitbucket rate limit reached. Try again later.');
          default: throw fail(502, 'Bitbucket could not complete this request.');
        }
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      const stream = response.body?.getReader();
      if (stream) for (;;) {
        const part = await stream.read().catch(() => { throw fail(504, 'The Bitbucket response was interrupted.'); });
        if (part.done) break;
        size += part.value.length;
        if (size > limit) {
          await stream.cancel();
          throw fail(413, 'Bitbucket response exceeds the size limit.');
        }
        chunks.push(part.value);
      }
      return Buffer.concat(chunks).toString('utf8');
    }
    throw fail(502, 'Too many Bitbucket redirects.');
  }
  return {
    async json<T>(path: string) {
      const text = await read(path, maxResponse, 'application/json');
      try { return JSON.parse(text) as T; } catch { throw fail(502, 'Bitbucket returned an invalid response.'); }
    },
    text: (path, limit = maxResponse) => read(path, limit, 'text/plain, */*'),
  };
}

export class LocalBitbucket {
  private file: string;
  private generation = 0;
  constructor(home: string, private transport: BitbucketFetch = fetch) {
    this.file = join(home, 'bitbucket-credentials.json');
  }
  private credential(): Credential | null {
    let fd: number;
    try { fd = openSync(this.file, constants.O_RDONLY | constants.O_NOFOLLOW); }
    catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; }
    try {
      const stat = fstatSync(fd);
      if (!stat.isFile() || (stat.mode & 0o077) !== 0 || stat.size > 64 * 1024) throw fail(500, 'Invalid credential file.');
      return JSON.parse(readFileSync(fd, 'utf8'));
    } finally { closeSync(fd); }
  }
  status() {
    const saved = this.credential();
    return saved ? {connected: true, displayName: saved.displayName} : {connected: false};
  }
  async connect(input: {email?: unknown; token?: unknown}) {
    const email = typeof input.email === 'string' ? input.email.trim() : undefined;
    const token = typeof input.token === 'string' ? input.token.trim() : '';
    if (input.email !== undefined && (!email || !/^[^\s:@]+@[^\s:@]+$/.test(email) || email.length > 320)) {
      throw fail(400, 'Enter the Atlassian account email associated with your token.');
    }
    if (!token || token.length > 8192 || /[^\x21-\x7e]/.test(token)) {
      throw fail(400, 'Enter a scoped Bitbucket API token.');
    }
    const attempt = ++this.generation;
    const user = await reader(email, token, this.transport).json<{uuid?: string; display_name?: string}>('/user');
    if (typeof user?.uuid !== 'string' || !user.uuid || user.uuid.length > 128 ||
        typeof user.display_name !== 'string' || !user.display_name || user.display_name.length > 512) {
      throw fail(502, 'Bitbucket returned an incomplete account identity.');
    }
    if (attempt !== this.generation) throw fail(409, 'The connection changed while Bitbucket was responding.');
    const temp = this.file + '.' + randomUUID();
    try {
      writeFileSync(temp, JSON.stringify({email, token, uuid: user.uuid, displayName: user.display_name}), {flag: 'wx', mode: 0o600});
      renameSync(temp, this.file);
    } finally { rmSync(temp, {force: true}); }
    return {connected: true, displayName: user.display_name};
  }
  disconnect() {
    this.generation++;
    rmSync(this.file, {force: true});
    return {connected: false};
  }
  private account() {
    const saved = this.credential();
    if (!saved) throw fail(409, 'Connect Bitbucket in Settings first.');
    return {uuid: saved.uuid, client: reader(saved.email, saved.token, this.transport)};
  }
  client() { return this.account().client; }
  reviewRequests() {
    const {uuid, client} = this.account();
    return collectReviewRequests('bitbucket', 'bitbucket:' + uuid, async url => {
      const data = await client.json<{next?: string}>(url);
      return {data, next: data.next};
    });
  }
}
