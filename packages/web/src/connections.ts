export type ConnectionProvider = 'github' | 'bitbucket';
export const providerNames = { github: 'GitHub', bitbucket: 'Bitbucket' };
export const hostedOriginKey = 'preflight.hosted-origin';

export function hostedOrigin(input: string, localHost: string): string | null {
  try {
    const url = new URL(input.trim());
    const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if ((url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
        url.hostname.replace(/\.$/, '') === localHost.replace(/\.$/, '') ||
        url.username || url.password || url.pathname !== '/' || url.search || url.hash) return null;
    return url.origin;
  } catch { return null; }
}

export function signInUrl(origin: string, provider: ConnectionProvider) {
  const url = new URL('/auth/' + provider + '/start', origin);
  url.searchParams.set('returnTo', '/settings#connections');
  return url.href;
}

export type PersonalReviewRequests = {
  requests: Array<{ repository: string; number: number; title: string; url: string }>;
  partial: boolean;
};
