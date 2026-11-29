import { expect, test } from 'bun:test';
import type { BitbucketReader } from './bitbucket-local';
import { readBitbucketPullRequest } from './bitbucket-pull-request';

const link = 'https://bitbucket.org/desk/team/pull-requests/9';
const path = '/repositories/desk/team/pullrequests/9';
const pr = {
  id: 9, title: 'Support keyboard navigation', description: 'Review the diff', state: 'OPEN',
  author: { display_name: 'Riley' }, reviewers: [{ display_name: 'Lee' }],
  source: { branch: { name: 'fix/kbd' }, commit: { hash: '1234abcd' }, repository: { full_name: 'contributor/team' } },
  destination: { branch: { name: 'main' }, commit: { hash: 'abcd1234' }, repository: { full_name: 'desk/team' } },
};
const patch = 'diff --git a/a.ts b/a.ts\n@@ -1 +1 @@\n-foo\n+bar\n';

function fixture({ oversized = false, changed = false } = {}) {
  const calls: string[] = [];
  const reader: BitbucketReader = {
    async json<T>(uri: string) {
      calls.push(uri);
      const response = changed && uri.includes('?') ? { ...pr, source: { commit: { hash: 'updated' } } } : pr;
      return response as T;
    },
    async text(uri, maxBytes) {
      calls.push(uri);
      expect(maxBytes).toBe(2 * 1024 * 1024);
      if (oversized) throw Object.assign(new Error('too large'), { status: 413 });
      return patch;
    },
  };
  return { calls, reader };
}

test('reads official PR diff with source and target verification, preserving fork identity', async () => {
  const { reader, calls } = fixture();
  const result = await readBitbucketPullRequest(reader, link + '/diff?ref=branch#file');
  expect(calls).toEqual([path, path + '/diff', path + '?fields=id,source.commit.hash,destination.commit.hash']);
  expect(result.url).toBe(link);
  expect(result.diff).toBe(patch);
  expect(result.source).toEqual({ branch: 'fix/kbd', commit: '1234abcd', repository: 'contributor/team' });
  expect(result.reviewers).toEqual(['Lee']);
});

test('requires a Bitbucket Cloud PR address before making requests', async () => {
  const { reader, calls } = fixture();
  for (const url of ['http://bitbucket.org/desk/team/pull-requests/9', 'https://bitbucket.org.evil.example/desk/team/pull-requests/9',
    'https://reader:secret@bitbucket.org/desk/team/pull-requests/9', link + '/other', link.replace('/9', '/0'),
    link.replace('/desk/', '/desk%2Fsecond/'), link.replace('.org/', '.org:444/')]) {
    await expect(readBitbucketPullRequest(reader, url)).rejects.toMatchObject({ status: 400 });
  }
  expect(calls).toEqual([]);
});

test('preserves metadata and identifies an oversized diff explicitly', async () => {
  const { reader } = fixture({ oversized: true });
  const result = await readBitbucketPullRequest(reader, link);
  expect(result.title).toBe(pr.title);
  expect(result.diff).toBe('');
  expect(result.diffUnavailable).toContain('2 MiB');
});

test('rejects a diff if the PR changes between metadata and patch reads', async () => {
  const { reader } = fixture({ changed: true });
  await expect(readBitbucketPullRequest(reader, link)).rejects.toMatchObject({ status: 409 });
});
