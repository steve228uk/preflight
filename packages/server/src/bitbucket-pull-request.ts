import type { BitbucketReader } from './bitbucket-local';

type Branch = { branch: string; commit: string; repository: string };
export type BitbucketPullRequestDetail = {
  url: string; repository: string; number: number; title: string; description: string;
  author: string; state: string; draft: boolean; reviewers: string[];
  source: Branch; destination: Branch; diff: string; diffUnavailable?: string;
};

type ProviderBranch = {
  branch?: { name?: string };
  commit?: { hash?: string };
  repository?: { full_name?: string };
};
type Person = { display_name?: string; nickname?: string };
type ProviderPr = {
  id?: number; title?: string; description?: string; state?: string; draft?: boolean;
  author?: Person; reviewers?: Person[]; source?: ProviderBranch; destination?: ProviderBranch;
};
const maxDiffBytes = 2 * 1024 * 1024;
const invalidUrl = () => Object.assign(new Error('Enter a Bitbucket Cloud pull request URL.'), { status: 400 });

export function parseBitbucketPullRequestUrl(input: string) {
  let url: URL;
  try { url = new URL(input); } catch { throw invalidUrl(); }
  const match = /^\/([\w.-]+)\/([\w.-]+)\/pull-requests\/([1-9]\d*)(?:\/(?:overview|diff|commits|activity))?\/?$/.exec(url.pathname);
  if (url.origin !== 'https://bitbucket.org' || url.username || url.password || !match || !Number.isSafeInteger(Number(match[3]))) throw invalidUrl();
  const repository = (match[1] + '/' + match[2]).toLowerCase();
  const number = Number(match[3]);
  return { repository, number, url: `https://bitbucket.org/${repository}/pull-requests/${number}` };
}

const branch = (value?: ProviderBranch): Branch => ({
  branch: value?.branch?.name || '',
  commit: value?.commit?.hash || '',
  repository: value?.repository?.full_name || '',
});
const person = (value?: Person) => value?.display_name || value?.nickname || '';

export async function readBitbucketPullRequest(client: BitbucketReader, input: string): Promise<BitbucketPullRequestDetail> {
  const target = parseBitbucketPullRequestUrl(input);
  const path = `/repositories/${target.repository}/pullrequests/${target.number}`;
  const pr = await client.json<ProviderPr>(path);
  if (pr.id !== target.number || typeof pr.title !== 'string') {
    throw Object.assign(new Error('Bitbucket returned an unexpected pull request.'), { status: 502 });
  }
  const source = branch(pr.source);
  const destination = branch(pr.destination);
  const detail: BitbucketPullRequestDetail = {
    ...target, title: pr.title, description: pr.description || '', author: person(pr.author),
    state: pr.state || '', draft: Boolean(pr.draft), reviewers: (pr.reviewers || []).map(person).filter(Boolean),
    source, destination, diff: '',
  };
  if (!source.commit || !destination.commit) {
    return { ...detail, diffUnavailable: 'Bitbucket did not return both commit references for this diff.' };
  }
  let diff: string;
  try {
    // Use the provider's PR diff, including for fork-based changes.
    diff = await client.text(path + '/diff', maxDiffBytes);
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 401 || status === 429) throw error;
    return { ...detail, diffUnavailable: status === 413
      ? 'This diff exceeds the 2 MiB preview limit. Open it in Bitbucket to see all changes.'
      : 'Bitbucket could not return this diff. Check repository access or open it in Bitbucket.' };
  }
  // The PR diff endpoint follows the moving branch. Recheck both ends before
  // labelling the result with the refs obtained in the metadata read.
  const current = await client.json<ProviderPr>(path + '?fields=id,source.commit.hash,destination.commit.hash');
  if (current.id !== target.number || current.source?.commit?.hash !== source.commit || current.destination?.commit?.hash !== destination.commit) {
    throw Object.assign(new Error('The pull request changed while its diff was loading. Refresh to load the latest version.'), { status: 409 });
  }
  return { ...detail, diff };
}
