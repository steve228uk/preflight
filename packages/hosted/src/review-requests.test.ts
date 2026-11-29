import { expect, test } from 'bun:test';
import { Forge } from './forge';
import { personalReviewRequests } from './review-requests';
import { startHostedServer } from './server';

const github = { provider: 'github' as const, ownerId: 'github:42', name: 'Owner', accessToken: 'mock' };
const bitbucket = { ...github, provider: 'bitbucket' as const, ownerId: 'bitbucket:{42}' };
const issue = { repository_url: 'https://api.github.com/repos/acme/catalog', number: 5, title: 'Audit log', state: 'open', pull_request: {} };

test('GitHub searches for the authenticated reviewer, paginates and deduplicates personal results', async () => {
  let calls = 0;
  const forge = new Forge(async (input, init) => {
    const url = new URL(String(input));
    expect(url.pathname).toBe('/search/issues');
    expect(url.searchParams.get('q')).toBe('is:pr is:open review-requested:@me');
    expect(init?.method).toBe('GET');
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer mock');
    calls++;
    if (calls === 1) {
      url.searchParams.set('page', '2');
      return Response.json({ items: [issue] }, { headers: { Link: '<' + url.href + '>; rel="next"' } });
    }
    return Response.json({ items: [issue, { ...issue, number: 6 }], incomplete_results: true });
  });
  const feed = await personalReviewRequests(forge, github);
  expect(feed.requests.map(p => p.url)).toEqual(['https://github.com/acme/catalog/pull/5', 'https://github.com/acme/catalog/pull/6']);
  expect(feed.partial).toBe(true);
});

test('Bitbucket checks reviewer identity and excludes submitted decisions across authorized repositories', async () => {
  const reviewer = { uuid: '{42}' };
  const pr = { id: 6, title: 'Queue retry', reviewers: [reviewer], participants: [] };
  const forge = new Forge(async (input, init) => {
    const url = new URL(String(input));
    expect(init?.method).toBe('GET');
    if (url.pathname === '/2.0/user/workspaces') return Response.json({ values: [{ workspace: { slug: 'acme' } }] });
    if (url.pathname.endsWith('/permissions/repositories')) return Response.json({ values: ['catalog', 'restricted'].map(slug => ({ repository: { full_name: 'acme/' + slug } })) });
    if (url.pathname.endsWith('/restricted/pullrequests')) return new Response('', { status: 403 });
    expect(url.pathname).toBe('/2.0/repositories/acme/catalog/pullrequests');
    expect(url.searchParams.get('state')).toBe('OPEN');
    return Response.json({ values: [pr, { ...pr, id: 7, reviewers: [] }, { ...pr, id: 8, participants: [{ user: reviewer, approved: true }] }, { ...pr, id: 9, participants: [{ user: reviewer, state: 'changes_requested' }] }] });
  });
  expect(await personalReviewRequests(forge, bitbucket)).toEqual({ requests: [{ repository: 'acme/catalog', number: 6, url: 'https://bitbucket.org/acme/catalog/pull-requests/6', title: 'Queue retry' }], partial: true });
});

test('provider pagination rejects navigation outside the review feed endpoint', async () => {
  for (const next of ['https://other.test/search/issues', 'https://api.github.com/user']) {
    let calls = 0;
    const forge = new Forge(async () => { calls++; return Response.json({ items: [] }, { headers: { link: '<' + next + '>; rel="next"' } }); });
    await expect(personalReviewRequests(forge, github)).rejects.toThrow('Invalid review request pagination');
    expect(calls).toBe(1);
  }
});

test('hosted review request route restricts the personal feed to the browser owner', async () => {
  const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response() });
  const port = probe.port!;
  probe.stop(true);
  const base = 'http://127.0.0.1:' + port;
  let calls = 0;
  const forge = new Forge(async () => { calls++; return Response.json({ items: [issue] }); });
  const auth: any = { getSession: async (req: Request) => {
    const kind = req.headers.get('x-test-session');
    return !kind ? null : { ...github, id: 'fixture', authorKind: kind === 'agent' ? 'agent' : 'human', credentialId: kind === 'owner' ? undefined : 'paired' };
  } };
  const server = startHostedServer({ store: {} as any, auth, forge, publicUrl: base, port, hostname: '127.0.0.1', secret: 'fixture' });
  const get = (kind: string) => fetch(base + '/api/v1/connections/review-requests', { headers: { 'x-test-session': kind } });
  try {
    expect((await get('')).status).toBe(401);
    expect((await get('agent')).status).toBe(403);
    expect((await get('producer')).status).toBe(403);
    expect(calls).toBe(0);
    const result = await get('owner');
    expect(result.status).toBe(200);
    expect(result.headers.get('cache-control')).toBe('no-store');
    expect(calls).toBe(1);
  } finally { server.stop(true); }
});
