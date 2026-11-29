type ReviewRequest = { repository: string; number: number; title: string; url: string };
const repoName = /^[\w.-]+\/[\w.-]+$/;
const maxPages = 30;

type PageReader = (url: string) => Promise<{data: any; next?: string}>;
const invalidPage = (message: string) => Object.assign(new Error(message), {status: 502});
const accessDenied = (error: unknown) => error instanceof Error && "status" in error && error.status === 403;

export async function collectReviewRequests(provider: 'github' | 'bitbucket', ownerId: string, read: PageReader) {
  const github = provider === 'github';
  const origin = github ? 'https://api.github.com' : 'https://api.bitbucket.org';
  const requests = new Map<string, ReviewRequest>();
  const deadline = Date.now() + 20000;
  let partial = false, calls = 0;

  async function* pages(path: string): AsyncGenerator<any> {
    const endpoint = new URL((github ? '' : '/2.0') + path, origin);
    let next: string | undefined = endpoint.href;
    const seen = new Set<string>();
    while (next) {
      if (calls >= maxPages || Date.now() > deadline || seen.has(next)) { partial = true; return; }
      const url = new URL(next);
      if (url.origin !== origin || url.pathname !== endpoint.pathname || url.username || url.password) {
        throw invalidPage('Invalid review request pagination');
      }
      seen.add(next);
      calls++;
      const result = await read(next);
      const rows = github ? result.data?.items : result.data?.values;
      if (!Array.isArray(rows)) throw invalidPage('Provider returned an invalid review list');
      if (github && (result.data.incomplete_results || result.data.total_count > 1000)) partial = true;
      yield* rows;
      next = result.next;
    }
  }

  function add(repository: unknown, number: unknown, title: unknown) {
    if (typeof repository !== 'string' || !repoName.test(repository) || repository.split('/').some(part => part === '..' || part === '.') ||
        typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1 || typeof title !== 'string') {
      partial = true;
      return;
    }
    const url = github ? 'https://github.com/' + repository + '/pull/' + number : 'https://bitbucket.org/' + repository + '/pull-requests/' + number;
    requests.set(url, { repository, number, title, url });
  }

  if (github) {
    const query = new URLSearchParams({ q: 'is:pr is:open review-requested:@me', sort: 'updated', order: 'desc', per_page: '100' });
    for await (const pr of pages('/search/issues?' + query)) {
      const repo = /^https:\/\/api\.github\.com\/repos\/([^/?#]+\/[^/?#]+)$/.exec(pr.repository_url)?.[1];
      if (pr.pull_request && pr.state === 'open') add(repo, pr.number, pr.title);
    }
  } else {
    const uuid = ownerId.slice('bitbucket:'.length);
    for await (const membership of pages('/user/workspaces?pagelen=100&fields=next,values.workspace.slug')) {
      const slug = membership.workspace?.slug;
      if (typeof slug !== 'string' || !/^[\w-]+$/.test(slug)) { partial = true; continue; }
      const repositories = '/user/workspaces/' + slug + '/permissions/repositories?pagelen=100&fields=next,values.repository.full_name';
      try {
        for await (const permission of pages(repositories)) {
          const name = permission.repository?.full_name;
          if (typeof name !== 'string' || !repoName.test(name) || name.split('/').some(p => p === '.' || p === '..')) { partial = true; continue; }
          const query = new URLSearchParams({ state: 'OPEN', pagelen: '50', fields: 'next,values.id,values.title,values.reviewers.uuid,values.participants.user.uuid,values.participants.state,values.participants.approved' });
          try {
            for await (const pr of pages('/repositories/' + name + '/pullrequests?' + query)) {
              if (!Array.isArray(pr.reviewers)) { partial = true; continue; }
              if (!pr.reviewers.some((reviewer: any) => reviewer.uuid === uuid)) continue;
              if (!Array.isArray(pr.participants)) { partial = true; continue; }
              const participant = pr.participants.find((person: any) => person.user?.uuid === uuid);
              if (!participant?.approved && !['approved', 'changes_requested'].includes(participant?.state)) add(name, pr.id, pr.title);
            }
          } catch (error) { if (!accessDenied(error)) throw error; partial = true; }
        }
      } catch (error) { if (!accessDenied(error)) throw error; partial = true; }
    }
  }
  return { requests: [...requests.values()], partial };
}
