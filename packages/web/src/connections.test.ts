import { expect, test } from 'bun:test';
import { hostedOrigin, signInUrl } from './connections';

test('local handoff accepts a separate hosted origin and builds a credential-free OAuth link', () => {
  const host = '127.0.0.1';
  expect(hostedOrigin(' https://preflight.example.com/ ', host)).toBe('https://preflight.example.com');
  expect(hostedOrigin('http://localhost:4949', host)).toBe('http://localhost:4949');
  for (const url of ['http://example.com', 'https://user:token@example.com', 'https://x.test/path', 'https://x.test/?key=x', 'https://x.test/#key', 'http://127.0.0.1:9999', 'https://127.1', 'javascript:alert(1)']) expect(hostedOrigin(url, host)).toBeNull();
  expect(signInUrl('https://preflight.example.com','github')).toBe('https://preflight.example.com/auth/github/start?returnTo=%2Fsettings%23connections');
});
