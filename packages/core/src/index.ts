import { appendCommentRevision, commentBody, mergeCommentRevisions, projectCommentThread, type CommentRevision } from './comment-revisions';
export { projectCommentThread } from './comment-revisions';
import { isReviewFocus, type ReviewFocus } from "./review-focus";
import { nearestSavedParents, type BranchGraph, type SavedBranch } from './branch-relationships';
import { Database } from 'bun:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { constants, mkdirSync, realpathSync } from 'node:fs';
import { lstat, open, readFile } from 'node:fs/promises';
import { homedir, userInfo } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { parseLines, parsePullRequestPatch } from './pr-patch';
import { projectInbox, type InboxProjection } from './inbox';
import { projectLabel } from './review-project';
import { commentAnchor, validateReplyParents, validateReactions, setActorReaction, replyOriginal, reactionKey, type CommentSubject, type CommentAnchorInput, type Reaction, type ReactionEmoji } from './discussion';
export { REACTION_EMOJI, type CommentSubject, type CommentAnchorInput, type Reaction, type ReactionEmoji } from './discussion';
export { projectInbox, type InboxProjection, type InboxState } from './inbox';

export type Scope = 'committed' | 'working';
export type Author = { authorKind?: 'human' | 'agent'; authorName?: string; sessionId?:string };
export type DiffLine = { side: 'old' | 'new'; line: number; text: string; type: 'context' | 'add' | 'delete' };
export type SnapshotFile = { key: string; path: string; oldPath: string | null; status: string; diff: string; lines: DiffLine[]; binary: boolean };
type PrBranch = {repository:string; branch:string; commit:string};
export type BitbucketReviewSource = {
  kind:'bitbucket'; url:string; repository:string; number:number;
  source:PrBranch; destination:PrBranch; title:string; description:string;
  author:string; state:string; draft:boolean; reviewers:string[];
};
export type BitbucketReviewInput = Omit<BitbucketReviewSource,'kind'> & {diff:string; diffUnavailable?:string};
export type BitbucketReviewVersion = {reviewId:string; snapshotId:string; revision:number};
export type Snapshot = { source?:BitbucketReviewSource; id: string; reviewId: string; hash: string; scope: Scope; head: string; base: string; createdAt: string; files: SnapshotFile[] };
export type Review = { source?:BitbucketReviewSource; summarySnapshotId?:string|null; id: string; owner: string; repoPath: string; repoIdentity: string; branch: string; baseRef: string; scope: Scope; title: string; status: 'open' | 'archived'; latestSnapshotId: string | null; summary: string; policy: {agentApprove:boolean;agentResolve:boolean;agentReply:boolean;agentPublish:boolean}; createdAt: string; updatedAt: string };
export type RegisteredProject = { id: string; name: string; repoPath: string };
export type Reply = { revisions?: CommentRevision[]; id: string; body: string; authorKind: 'human' | 'agent'; authorName: string; createdAt: string; parentReplyId?: string; reactions?: Reaction[] };
export type Thread = Reply & { reviewId: string; snapshotId: string; subject?: CommentSubject; fileKey: string; side: 'old' | 'new'; line: number; endLine: number; state: 'draft' | 'submitted'; resolved: boolean; replies: Reply[]; legacy?: unknown };
export type AgentReviewWrite =
  | {kind:'summary';body:string}
  | ({kind:'finding';body:string} & CommentAnchorInput)
  | {kind:'reply';threadId:string;parentReplyId?:string;body:string}
  | {kind:'reaction';threadId:string;replyId?:string;emoji:ReactionEmoji;active:boolean};
// Imported threads may retain the source filesystem path and legacy payload.
function lineDiscussionThread({legacy, ...thread}:Thread) { return projectCommentThread(thread); }

type FileScope = {snapshotId:string; fileKey:string};
type LinePost = FileScope & {body:string; operationId:string} & (
  {kind:'comment'; side:'old'|'new'; line:number} |
  {kind:'reply'; threadId:string; parentReplyId?:string}
);
export type Acknowledgment = {id:string;reviewId?:string;submissionIds:string[];authorKind:'human'|'agent';authorName:string;sessionId:string|null;createdAt:string};
export type Submission = { id: string; reviewId: string; snapshotId: string; verdict: 'comment' | 'request_changes' | 'approve'; commentIds: string[]; createdAt: string; authorKind: 'human'|'agent'; authorName: string };
export type SyncBinding={enabled:boolean;remoteUrl:string;remoteReviewId:string;producerId:string;producerGeneration:number;revision:number};
export class PreflightError extends Error { constructor(message: string, public status = 400) { super(message); } }
const now = () => new Date().toISOString();
const id = (prefix: string) => `${prefix}_${randomUUID()}`;
const hash = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
function canonical(value:any):string {if(Array.isArray(value))return `[${value.map(canonical).join(',')}]`;if(value&&typeof value==='object')return `{${Object.keys(value).sort().map(k=>`${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;return JSON.stringify(value);}
const MAX_OUTPUT = 16 * 1024 * 1024;
const MAX_FILE = 2 * 1024 * 1024;
async function readUntracked(absolute:string):Promise<Buffer>{
  const handle=await open(absolute,constants.O_RDONLY|constants.O_NOFOLLOW);
  try{const stat=await handle.stat();if(!stat.isFile())throw new PreflightError('Untracked non-regular file cannot be captured');if(stat.size>MAX_FILE)throw new PreflightError('Untracked file exceeds 2 MiB',413);const buffer=Buffer.alloc(MAX_FILE+1);const {bytesRead}=await handle.read(buffer,0,buffer.length,0);if(bytesRead>MAX_FILE)throw new PreflightError('Untracked file exceeds 2 MiB',413);return buffer.subarray(0,bytesRead);}finally{await handle.close();}
}

async function collect(stream: ReadableStream<Uint8Array>) {
  const reader = stream.getReader(); let length = 0; const chunks: Uint8Array[] = [];
  for (;;) { const item = await reader.read(); if (item.done) break; length += item.value.byteLength; if (length > MAX_OUTPUT) { await reader.cancel(); throw new PreflightError('Diff exceeds the 16 MiB capture limit. Narrow the change before reviewing.', 413); } chunks.push(item.value); }
  return Buffer.concat(chunks).toString('utf8');
}
async function git(cwd: string, args: string[], env: Record<string, string> = {}): Promise<string> {
  const process = Bun.spawn(['git', '--no-pager', '--literal-pathspecs', '-c', 'core.quotePath=false', '-c', 'core.fsmonitor=false', ...args], { cwd, env: { ...globalThis.process.env, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', ...env }, stdout: 'pipe', stderr: 'pipe' });
  const timer = setTimeout(() => process.kill(), 15000);
  try {
    const [out, err, code] = await Promise.all([collect(process.stdout), collect(process.stderr), process.exited]);
    if (code !== 0) throw new PreflightError(`Git could not complete ${args[0]}: ${err.trim().slice(0, 500)}`, 422);
    return out;
  } catch (error) { process.kill(); throw error; } finally { clearTimeout(timer); }
}
async function locateWorktree(path: string) {
  const cwd = realpathSync(path);
  const repoPath = (await git(cwd, ['rev-parse', '--show-toplevel'])).trim();
  const repoIdentity = realpathSync(resolve(repoPath, (await git(repoPath, ['rev-parse', '--git-common-dir'])).trim()));
  return { repoPath, repoIdentity };
}
function validRef(ref: string) { if (!ref || ref.startsWith('-') || /[\x00-\x20]/.test(ref) || ref.length > 300) throw new PreflightError('Invalid Git reference'); return ref; }
function bodyText(value: unknown) { if (typeof value !== 'string' || !value.trim() || value.length > 100000) throw new PreflightError('Body must contain 1–100000 characters'); return value; }
function author(input: Author): { authorKind: 'human' | 'agent'; authorName: string } {
  const authorKind = input.authorKind ?? 'human'; if (authorKind !== 'human' && authorKind !== 'agent') throw new PreflightError('Unknown author kind');
  const authorName = input.authorName?.trim() || (authorKind === 'human' ? 'You' : '');
  if (!authorName || authorName.length > 100) throw new PreflightError('Agents must supply a name (maximum 100 characters)'); return { authorKind, authorName };
}
function storedAuthor(value:Author){const validated=author(value);return {...validated,authorName:value.authorName??validated.authorName};}
export class PreflightCore {
  readonly db: Database;
  readonly home: string;
  constructor({ home = globalThis.process.env.PREFLIGHT_HOME || join(homedir(), '.preflight') }: { home?: string } = {}) {
    this.home = resolve(home); mkdirSync(this.home, { recursive: true, mode: 0o700 });
    this.db = new Database(join(this.home, 'preflight.sqlite'), { create: true });
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS entities(kind TEXT NOT NULL,id TEXT NOT NULL,review_id TEXT,data TEXT NOT NULL,PRIMARY KEY(kind,id));
      CREATE INDEX IF NOT EXISTS entity_review ON entities(kind,review_id);
      CREATE TABLE IF NOT EXISTS deleted_reviews(review_id TEXT PRIMARY KEY,deleted_at TEXT NOT NULL);
      CREATE VIEW IF NOT EXISTS visible_entities AS SELECT e.rowid AS rowid,e.* FROM entities e
        WHERE NOT EXISTS (SELECT 1 FROM deleted_reviews d WHERE d.review_id=e.review_id);
      CREATE TABLE IF NOT EXISTS active_reviews(identity TEXT PRIMARY KEY,review_id TEXT UNIQUE NOT NULL);
      CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY AUTOINCREMENT,type TEXT NOT NULL,review_id TEXT,created_at TEXT NOT NULL,data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS events_by_review ON events(review_id,id);
      CREATE TABLE IF NOT EXISTS imports(source TEXT PRIMARY KEY,review_id TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sync_bindings(review_id TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sync_state(review_id TEXT PRIMARY KEY,data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sync_outbox(id TEXT PRIMARY KEY,review_id TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'pending',data TEXT NOT NULL,created_at TEXT NOT NULL);
      PRAGMA user_version=1;`);
  }
  reviewFocus(): ReviewFocus {
    const row = this.db.query("SELECT data FROM entities WHERE kind='preference' AND id='review-focus'").get() as {data:string} | null;
    return row ? JSON.parse(row.data).focus : 'balanced';
  }
  setReviewFocus(focus: unknown) {
    if (!isReviewFocus(focus)) throw new PreflightError('Choose a valid review focus.');
    this.put('preference', {id:'review-focus', focus});
  }
  close() { this.db.close(); }
  private put(kind: string, value: any, insertOnly = false) { this.db.query(`${insertOnly ? 'INSERT' : 'INSERT OR REPLACE'} INTO entities(kind,id,review_id,data) VALUES (?,?,?,?)`).run(kind, value.id, value.reviewId ?? (kind === 'review' ? value.id : null), JSON.stringify(value)); return value; }
  private one<T = any>(kind: string, entityId: string): T { const row = this.db.query('SELECT data FROM visible_entities WHERE kind=? AND id=?').get(kind, entityId) as { data: string } | null; if (!row) throw new PreflightError(`${kind} not found`, 404); return JSON.parse(row.data); }
  private all<T = any>(kind: string, reviewId?: string): T[] { const rows = (reviewId ? this.db.query('SELECT data FROM visible_entities WHERE kind=? AND review_id=? ORDER BY rowid').all(kind, reviewId) : this.db.query('SELECT data FROM visible_entities WHERE kind=? ORDER BY rowid').all(kind)) as { data: string }[]; return rows.map(row => JSON.parse(row.data)); }
  private event(type: string, reviewId: string | null, data: unknown = {}) { this.db.query('INSERT INTO events(type,review_id,created_at,data) VALUES (?,?,?,?)').run(type, reviewId, now(), JSON.stringify(data)); }
  private touch(review: Review) { review.updatedAt = now(); this.put('review', review); }
  private queueDiscussion(reviewId:string){const binding=this.getSync(reviewId);if(binding?.enabled)this.enqueueSync(reviewId,this.getSnapshot(reviewId),binding);}
  private actor(reviewId:string,input:Author) { return author({...input,authorName:input.authorName ?? (input.authorKind === 'agent' ? undefined : this.one<Review>('review',reviewId).owner)}); }
  listSnapshots(reviewId:string):Snapshot[] { this.one('review',reviewId); return this.all<Snapshot>('snapshot',reviewId); }
  listSnapshotMetadata(reviewId: string): Array<Omit<Snapshot, 'files'> & {files: Pick<SnapshotFile, 'key' | 'path'>[]}> {
    this.one('review', reviewId);
    const rows = this.db.query(`
      SELECT json_set(s.data, '$.files', (
        SELECT json_group_array(json_object('key', f.value ->> '$.key', 'path', f.value ->> '$.path'))
        FROM json_each(s.data, '$.files') AS f
      )) AS data
      FROM entities AS s
      WHERE s.kind = 'snapshot' AND s.review_id = ?
      ORDER BY s.rowid
    `).all(reviewId) as {data: string}[];
    return rows.map(row => JSON.parse(row.data));
  }
  listProjects(): RegisteredProject[] {
    return this.all<RegisteredProject>('project');
  }
  async registerProject(path: unknown): Promise<RegisteredProject> {
    if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0') || path.length > 4096) {
      throw new PreflightError('Enter an absolute path to a local Git checkout.');
    }
    const { repoPath, repoIdentity } = await locateWorktree(path).catch(() => {
      throw new PreflightError('Choose an accessible Git checkout.', 422);
    });
    return this.db.transaction(() => {
      const existing = this.db.query("SELECT data FROM entities WHERE kind='project' AND id=?").get(repoIdentity) as {data:string} | null;
      if (existing) return JSON.parse(existing.data) as RegisteredProject;
      const project = { id: repoIdentity, name: projectLabel(repoIdentity), repoPath };
      this.put('project', project, true);
      this.event('project.added', null);
      return project;
    }).immediate();
  }
  listReviews(): Array<Review&InboxProjection> {
    return this.all<Review>('review').map(review=>{
      const activity=this.db.query('SELECT MAX(created_at) AS createdAt FROM events WHERE review_id=?').get(review.id) as {createdAt:string|null};
      const request=this.db.query("SELECT data,created_at AS createdAt FROM events WHERE review_id=? AND type='review.requested' ORDER BY id DESC LIMIT 1").get(review.id) as {data:string;createdAt:string}|null;
      const submissions=this.db.query("SELECT json_extract(data,'$.snapshotId') AS snapshotId,json_extract(data,'$.verdict') AS verdict,json_extract(data,'$.createdAt') AS createdAt FROM entities WHERE kind='submission' AND review_id=? ORDER BY rowid").all(review.id) as Submission[];
      const threads=this.db.query("SELECT json_extract(data,'$.state') AS state,json_extract(data,'$.resolved') AS resolved FROM entities WHERE kind='thread' AND review_id=?").all(review.id) as Thread[];
      return {...review,...projectInbox({latestSnapshotId:review.latestSnapshotId,updatedAt:review.updatedAt,submissions,threads,lastEventAt:activity.createdAt??undefined,lastRequest:request?{snapshotId:JSON.parse(request.data).snapshotId,createdAt:request.createdAt}:null})};
    }).sort((a,b)=>b.lastActivity.localeCompare(a.lastActivity));
  }
  async comparisonBranches(reviewId: string): Promise<string[]> {
    const review = this.one<Review>('review', reviewId);
    if (review.source || !isAbsolute(review.repoIdentity)) throw new PreflightError('Choose a local Git project.',409);
    const refs = await git(review.repoIdentity, [
      '--git-dir=.', '-c', 'core.warnAmbiguousRefs=true', 'for-each-ref', '--sort=refname',
      '--format=%(refname)%09%(refname:short)%09%(symref)', 'refs/heads', 'refs/remotes',
    ], {GIT_NO_LAZY_FETCH:'1', GIT_ALLOW_PROTOCOL:''});
    const branches: string[] = [];
    for (const line of refs.split('\n')) {
      const [ref, name, symbolicTarget] = line.split('\t');
      if (name && !(symbolicTarget && ref?.endsWith('/HEAD'))) branches.push(name);
    }
    return branches;
  }
  async branchRelationships(reviewId: string): Promise<BranchGraph> {
    const review = this.one<Review>('review', reviewId);
    if (review.source || !isAbsolute(review.repoIdentity)) throw new PreflightError('Choose a local Git project.');
    const branches = this.db.query(`SELECT r.id,
      json_extract(r.data,'$.branch') AS branch, json_extract(r.data,'$.baseRef') AS baseRef,
      json_extract(s.data,'$.head') AS head, json_extract(s.data,'$.base') AS base
      FROM visible_entities r LEFT JOIN entities s ON s.kind='snapshot' AND s.review_id=r.id AND s.id=json_extract(r.data,'$.latestSnapshotId')
      WHERE r.kind='review' AND json_extract(r.data,'$.status')='open' AND json_extract(r.data,'$.repoIdentity')=? ORDER BY branch, r.id`).all(review.repoIdentity) as SavedBranch[];
    const fallback = {branches, parents:{}, verified:false};
    const oid = /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/;
    if (!branches.length || branches.length > 64 || branches.some(b => !b.head || !oid.test(b.head) || !b.base || !oid.test(b.base))) return fallback;
    const heads = [...new Set(branches.map(b => b.head!))];
    const bases = new Set(branches.map(b => b.base!));
    // All saved heads descend from their common captured merge base. Older history adds no edges.
    const commonBase = bases.size === 1 ? branches[0]?.base : null;
    const args = ['--no-replace-objects', '--git-dir=.', 'rev-list', '--parents', '--max-count=4097', ...heads];
    const offline = {GIT_NO_LAZY_FETCH:'1', GIT_ALLOW_PROTOCOL:''};
    try {
      const boundary = commonBase ?? (heads.length === 1 ? heads[0] :
        (await git(review.repoIdentity, ['--no-replace-objects', '--git-dir=.', 'merge-base', '--octopus', ...heads], offline)).trim());
      if (!boundary || !oid.test(boundary)) return fallback;
      args.push('^' + boundary);
      const history = await git(review.repoIdentity, args, offline);
      const commits = history.trim().split('\n');
      if (commits.length > 4096) return fallback;
      // A shallow boundary older than the comparison range cannot hide an edge within it.
      if ((await git(review.repoIdentity, ['--git-dir=.', 'rev-parse', '--is-shallow-repository'], offline)).trim() === 'true') {
        const path = (await git(review.repoIdentity, ['--git-dir=.', 'rev-parse', '--git-path', 'shallow'], offline)).trim();
        const shallow = new Set((await readFile(resolve(review.repoIdentity, path), 'utf8')).trim().split('\n'));
        if (commits.some(line => shallow.has(line.split(' ', 1)[0]!))) return fallback;
      }
      return {branches, parents:nearestSavedParents(branches, history), verified:true};
    } catch {
      return fallback;
    }
  }
  async addReview(input: { cwd: string; baseRef?: string; scope?: Scope; title?: string }) {
    if (!input.cwd || !isAbsolute(input.cwd)) throw new PreflightError('cwd must be an absolute worktree path');
    const { repoPath, repoIdentity } = await locateWorktree(input.cwd);
    const branch = (await git(repoPath, ['symbolic-ref', '--quiet', '--short', 'HEAD']).catch(() => '')).trim();
    if (!branch) throw new PreflightError('Check out a named branch before creating a review');
    const gitName = (await git(repoPath,['config','--get','user.name']).catch(()=>'' )).trim();
    const gitEmail = (await git(repoPath,['config','--get','user.email']).catch(()=>'' )).trim();
    const owner = gitName ? `${gitName}${gitEmail ? ` <${gitEmail}>` : ''}` : userInfo().username; const identity = JSON.stringify([owner, repoIdentity, branch]);
    const existing = this.db.query('SELECT review_id FROM active_reviews WHERE identity=?').get(identity) as { review_id: string } | null;
    if (existing) {
      const current=this.getReview(existing.review_id);
      if((input.scope && input.scope!==current.scope) || (input.baseRef && input.baseRef!==current.baseRef) || (input.title && input.title!==current.title)) return this.updateReview(current.id,input);
      return current;
    }
    const scope = input.scope ?? 'committed'; if (!['committed', 'working'].includes(scope)) throw new PreflightError('scope must be committed or working');
    let baseRef = input.baseRef;
    if (!baseRef) { for (const candidate of ['origin/main', 'main', 'origin/master', 'master']) { try { await git(repoPath, ['rev-parse', '--verify', `${candidate}^{commit}`]); baseRef = candidate; break; } catch {} } }
    if (!baseRef) throw new PreflightError('No default base branch found. Supply baseRef.');
    await git(repoPath, ['rev-parse', '--verify', `${validRef(baseRef)}^{commit}`]);
    const review: Review = { id: id('rev'), owner, repoPath, repoIdentity, branch, baseRef, scope, title: input.title?.trim() || branch, status: 'open', latestSnapshotId: null, summary: '', policy: {agentApprove:false,agentResolve:false,agentReply:true,agentPublish:false}, createdAt: now(), updatedAt: now() };
    const snapshot = await this.buildSnapshot(review);
    const concurrent = this.db.query('SELECT review_id FROM active_reviews WHERE identity=?').get(identity) as {review_id:string}|null;
    if (concurrent) return this.getReview(concurrent.review_id);
    this.db.transaction(() => { this.db.query('INSERT INTO active_reviews(identity,review_id) VALUES (?,?)').run(identity, review.id); this.put('snapshot', snapshot, true); review.latestSnapshotId = snapshot.id; this.put('review', review, true); this.event('review.created', review.id); })();
    return this.getReview(review.id);
  }
  bitbucketReviewVersion(url: string): BitbucketReviewVersion | null {
    return this.db.query(`SELECT a.review_id AS reviewId,json_extract(e.data,'$.latestSnapshotId') AS snapshotId,
      (SELECT MAX(id) FROM events WHERE review_id=a.review_id AND type IN ('review.created','review.updated','snapshot.captured')) AS revision
      FROM active_reviews a JOIN entities e ON e.kind='review' AND e.id=a.review_id WHERE a.identity=?`)
      .get(JSON.stringify(['bitbucket',url])) as BitbucketReviewVersion | null;
  }

  importBitbucketPullRequest(input: BitbucketReviewInput, expected: BitbucketReviewVersion | null) {
    if (input.diffUnavailable) throw new PreflightError(input.diffUnavailable,422);
    if (!Number.isSafeInteger(input.number) || input.number < 1 ||
        !/^[\w.-]+\/[\w.-]+$/.test(input.repository) ||
        input.repository.split('/').some(p => p === '.' || p === '..') ||
        input.url !== `https://bitbucket.org/${input.repository}/pull-requests/${input.number}`) throw new PreflightError('Invalid Bitbucket pull request identity.');
    for (const ref of [input.source,input.destination]) {
      if (!ref?.branch || !ref.repository || !/^[a-f0-9]{7,64}$/i.test(ref.commit)) {
        throw new PreflightError('The pull request is missing its repository, branch or commit.',422);
      }
    }
    const source: BitbucketReviewSource = {
      kind:'bitbucket',url:input.url,number:input.number,repository:input.repository,
      source:input.source,destination:input.destination,title:input.title,description:input.description,
      author:input.author,state:input.state,draft:input.draft,reviewers:input.reviewers,
    };
    const files = parsePullRequestPatch(input.diff);
    const contentHash = hash(canonical({url:source.url,source:source.source,destination:source.destination,diffHash:hash(input.diff)}));
    return this.db.transaction(() => {
      const current = this.bitbucketReviewVersion(input.url);
      const prior = current ? this.one<Review>('review',current.reviewId) : null;
      const previous = current ? this.getSnapshot(current.snapshotId) : null;
      const sameContent = previous?.hash === contentHash;
      if (expected?.reviewId !== current?.reviewId || expected?.snapshotId !== current?.snapshotId || expected?.revision !== current?.revision) {
        // Concurrent reads can reuse identical content. A stale read cannot roll
        // back a refresh or resurrect a review archived during the provider call.
        if (current && sameContent && (!expected || expected.reviewId === current.reviewId)) return this.getReview(current.reviewId);
        throw new PreflightError('The saved pull request changed during import. Refresh and retry.',409);
      }
      const reviewId = current?.reviewId ?? id('rev');
      const stamp = now();
      const review: Review = prior ?? {
        id:reviewId,owner:userInfo().username,repoPath:'',repoIdentity:'https://bitbucket.org/' + source.repository,
        branch:source.source.branch,baseRef:source.destination.branch,scope:'committed',title:source.title,status:'open',
        latestSnapshotId:null,summary:'',policy:{agentApprove:false,agentResolve:false,agentReply:true,agentPublish:false},
        createdAt:stamp,updatedAt:stamp,
      };
      if (sameContent && canonical(prior?.source) === canonical(source)) return this.getReview(reviewId);
      if (!sameContent) {
        const snapshot: Snapshot = {id:id('snap'),reviewId,hash:contentHash,scope:'committed',head:source.source.commit,
          base:source.destination.commit,createdAt:stamp,files,source};
        this.put('snapshot',snapshot,true);
        review.latestSnapshotId = snapshot.id;
      }
      Object.assign(review,{source,title:source.title,branch:source.source.branch,baseRef:source.destination.branch,updatedAt:stamp});
      this.put('review',review,!prior);
      if (!prior) this.db.query('INSERT INTO active_reviews(identity,review_id) VALUES (?,?)').run(JSON.stringify(['bitbucket',input.url]),reviewId);
      this.event(!prior ? 'review.created' : sameContent ? 'review.updated' : 'snapshot.captured',reviewId,{snapshotId:review.latestSnapshotId});
      return this.getReview(reviewId);
    }).immediate();
  }

  getReview(reviewId: string) {
    const review = this.one<Review>('review', reviewId); const snapshot = review.latestSnapshotId ? this.one<Snapshot>('snapshot', review.latestSnapshotId) : null;
    return { ...review, snapshot, acknowledgments:this.all<Acknowledgment>('acknowledgment',reviewId), threads: this.all<Thread>('thread', reviewId).map(t => ({ ...t, outdated: t.snapshotId !== review.latestSnapshotId || !!t.legacy })), notes: this.all('note', reviewId), submissions: this.all<Submission>('submission', reviewId).sort((a,b)=>a.createdAt.localeCompare(b.createdAt)) };
  }
  getSnapshot(snapshotOrReviewId: string): Snapshot { if (snapshotOrReviewId.startsWith('rev_')) { const review = this.one<Review>('review', snapshotOrReviewId); if (!review.latestSnapshotId) throw new PreflightError('No snapshot', 404); return this.one('snapshot', review.latestSnapshotId); } return this.one('snapshot', snapshotOrReviewId); }
  async updateReview(reviewId: string, input: {baseRef?: string; scope?: Scope; title?: string}) {
    const review = this.one<Review>('review',reviewId);
    if (review.source) throw new PreflightError('Bitbucket sets this review’s branch, comparison base and title.',409);
    if (review.status !== 'open') throw new PreflightError('Archived reviews cannot be changed',409);
    if (input.scope && !['committed','working'].includes(input.scope)) throw new PreflightError('Invalid scope');
    const changed = {...review,baseRef:input.baseRef === undefined ? review.baseRef : validRef(input.baseRef),scope:input.scope ?? review.scope,title:input.title?.trim() || review.title};
    const captured = await this.buildSnapshot(changed);
    const current=this.one<Review>('review',reviewId);
    if(current.status!=='open') throw new PreflightError('Review was archived during update',409);
    const prior=current.latestSnapshotId ? this.one<Snapshot>('snapshot',current.latestSnapshotId) : null;
    const snapshot=prior?.hash===captured.hash ? prior : captured;
    this.db.transaction(()=>{if(snapshot===captured)this.put('snapshot',snapshot,true);this.put('review',{...current,baseRef:changed.baseRef,scope:changed.scope,title:changed.title,latestSnapshotId:snapshot.id,updatedAt:now()});this.event('review.updated',reviewId,{snapshotId:snapshot.id});})();
    return this.getReview(reviewId);
  }
  archiveReview(reviewId:string) {
    const review=this.one<Review>('review',reviewId);review.status='archived';
    this.db.transaction(()=>{this.touch(review);this.db.query('DELETE FROM active_reviews WHERE review_id=?').run(reviewId);this.event('review.archived',reviewId);})();return this.getReview(reviewId);
  }
  isReviewDeleted(reviewId: string): boolean {
    return !!this.db.query('SELECT 1 FROM deleted_reviews WHERE review_id=?').get(reviewId);
  }
  deleteReview(reviewId: string) {
    this.db.transaction(() => {
      if (this.isReviewDeleted(reviewId)) return;
      const review = this.one<Review>('review', reviewId);
      // Older read-only CLI hooks inspect the original review row directly.
      this.put('review', {...review, status:'archived'});
      this.db.query('INSERT INTO deleted_reviews(review_id,deleted_at) VALUES (?,?)').run(reviewId, now());
      this.db.query('DELETE FROM active_reviews WHERE review_id=?').run(reviewId);
      this.db.query('DELETE FROM imports WHERE review_id=?').run(reviewId);
      this.db.query("UPDATE sync_outbox SET state='superseded' WHERE review_id=? AND state='pending'").run(reviewId);
      this.event('review.deleted', reviewId);
    }).immediate();
  }
  ackFeedback(reviewId:string,input:{submissionIds:string[]},actorInput:Author={}) {
    const actor=this.actor(reviewId,actorInput);const submissions=this.all<Submission>('submission',reviewId);
    if (!Array.isArray(input.submissionIds) || input.submissionIds.some(value=>!submissions.some(s=>s.id===value))) throw new PreflightError('Unknown feedback submission');
    const ack={id:id('ack'),reviewId,submissionIds:[...new Set(input.submissionIds)],...actor,sessionId:actorInput.sessionId??null,createdAt:now()};
    this.db.transaction(()=>{this.put('acknowledgment',ack,true);this.event('feedback.acknowledged',reviewId,ack);this.queueDiscussion(reviewId);})();return ack;
  }
  private async buildSnapshot(review: Review): Promise<Snapshot> {
    if (review.source) throw new PreflightError('Refresh this review from its Bitbucket pull request.',409);
    const branch = (await git(review.repoPath, ['symbolic-ref', '--quiet', '--short', 'HEAD'])).trim();
    if (branch !== review.branch) throw new PreflightError('The registered worktree is on a different branch. Return to the review branch before capturing.', 409);
    const head = (await git(review.repoPath, ['rev-parse', '--verify', 'HEAD^{commit}'])).trim();
    const baseHead = (await git(review.repoPath,['rev-parse','--verify',`${validRef(review.baseRef)}^{commit}`])).trim();
    const base = (await git(review.repoPath, ['merge-base', baseHead, head])).trim();
    const revisions = review.scope === 'committed' ? [base, head] : [base];
    const diffArgs = ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--ignore-submodules=none', '--find-renames', ...revisions];
    const initialRaw = await git(review.repoPath, [...diffArgs, '--binary', '--']);
    const visibleRaw = await git(review.repoPath,[...diffArgs,'--unified=3','--']);
    const patches = visibleRaw ? visibleRaw.split(/(?=^diff --git )/m).filter(Boolean) : [];
    const names = (await git(review.repoPath, [...diffArgs, '--name-status', '-z', '--'])).split('\0');
    const files: SnapshotFile[] = []; const fingerprints: string[] = [hash(initialRaw)];
    for (let i = 0; i < names.length && names[i];) {
      const status = names[i++]!; let path = names[i++]!; let oldPath: string | null = null;
      if (status.startsWith('R') || status.startsWith('C')) { oldPath = path; path = names[i++]!; }
      if (files.length >= 500) throw new PreflightError('Review exceeds the 500-file capture limit', 413);
      // Partition the complete patch. Querying both rename paths can also include a replacement at the old path.
      const diff = patches[files.length];
      if(diff===undefined || !diff.startsWith('diff --git ') || status.startsWith('U')) throw new PreflightError('Cannot capture an unmerged or inconsistent diff',409);
      if (review.scope === 'working' && /^index [^\n]+ 160000$/m.test(diff)) throw new PreflightError('Working submodule changes need a separate review inside the submodule', 422);
      files.push({ key: hash(path).slice(0, 24), path, oldPath, status: status[0]!, diff, lines: parseLines(diff), binary: diff.includes('Binary files ') || diff.includes('GIT binary patch') });
    }
    if(patches.length!==files.length) throw new PreflightError('Diff changed while gathering paths. Retry.',409);
    if (review.scope === 'working') {
      const paths = (await git(review.repoPath, ['ls-files', '--others', '--exclude-standard', '-z'])).split('\0').filter(Boolean);
      for (const path of paths) {
        if (files.length >= 500) throw new PreflightError('Review exceeds the 500-file capture limit', 413);
        const absolute = resolve(review.repoPath, path); if (relative(review.repoPath, absolute).startsWith('..')) throw new PreflightError('Untracked path escapes the worktree');
        const stat = await lstat(absolute); if (!stat.isFile()) throw new PreflightError(`Untracked non-regular file cannot be captured: ${path}`);
        if (stat.size > MAX_FILE) throw new PreflightError(`Untracked file exceeds 2 MiB: ${path}`, 413);
        const content = await readUntracked(absolute); const binary = content.includes(0); const rows = content.toString('utf8').split('\n'); if (rows.at(-1) === '') rows.pop();
        const diff = binary ? `Binary file ${path}\n` : `--- /dev/null\n+++ b/${path}\n@@ -0,0 +1,${rows.length} @@\n${rows.map(line => '+' + line).join('\n')}\n`;
        files.push({ key: hash(path).slice(0, 24), path, oldPath: null, status: '?', diff, lines: binary ? [] : rows.map((text, i) => ({ side: 'new', line: i + 1, text, type: 'add' })), binary }); fingerprints.push(hash(content));
      }
      if ((await git(review.repoPath, [...diffArgs, '--binary', '--'])) !== initialRaw) throw new PreflightError('Working tree changed during capture. Retry.', 409);
      const finalPaths = (await git(review.repoPath, ['ls-files', '--others', '--exclude-standard', '-z'])).split('\0').filter(Boolean);
      if (JSON.stringify(paths) !== JSON.stringify(finalPaths)) throw new PreflightError('Untracked files changed during capture. Retry.', 409);
      for (let i = 0; i < paths.length; i++) {
        const content = await readUntracked(resolve(review.repoPath, paths[i]!)); if (hash(content) !== fingerprints[i + 1]) throw new PreflightError('Untracked content changed during capture. Retry.', 409);
      }
    }
    if (files.reduce((sum, f) => sum + f.diff.length, 0) > MAX_OUTPUT) throw new PreflightError('Combined diff exceeds 16 MiB', 413);
    if ((await git(review.repoPath, ['rev-parse', 'HEAD'])).trim() !== head) throw new PreflightError('HEAD changed during capture. Retry.', 409);
    return { id: id('snap'), reviewId: review.id, hash: hash(JSON.stringify({ head, base, scope: review.scope, files, fingerprints })), scope: review.scope, head, base, createdAt: now(), files };
  }
  async captureSnapshot(reviewId: string) {
    let review = this.one<Review>('review', reviewId);
    if(review.status !== 'open') throw new PreflightError('Archived reviews cannot capture new snapshots',409);
    const originalScope=review.scope,originalBase=review.baseRef;
    const captured = await this.buildSnapshot(review);
    return this.db.transaction(() => {
      review = this.one<Review>('review', reviewId);
      if(review.status !== 'open') throw new PreflightError('Review was archived during capture',409);
      if(review.scope!==originalScope || review.baseRef!==originalBase) throw new PreflightError('Review configuration changed during capture. Retry.',409);
      const latest = review.latestSnapshotId ? this.one<Snapshot>('snapshot', review.latestSnapshotId) : null;
      if (latest?.hash === captured.hash) return latest;
      this.put('snapshot', captured, true); review.latestSnapshotId = captured.id; this.touch(review); this.event('snapshot.captured', reviewId, { snapshotId: captured.id }); return captured;
    }).immediate();
  }
  inspectSnapshot(reviewId: string) {
    return this.buildSnapshot(this.one<Review>('review',reviewId));
  }

  applyAgentReviewWrite(reviewId:string,snapshotId:string,write:AgentReviewWrite,input:Author) {
    const review = this.one<Review>('review',reviewId);
    const snapshot = this.one<Snapshot>('snapshot',snapshotId);
    if (snapshot.reviewId !== reviewId || review.status !== 'open' || review.latestSnapshotId !== snapshotId)
      throw new PreflightError('The review or snapshot changed. Open the latest snapshot to save.',409);
    const actor = this.actor(reviewId,{...input,authorKind:'agent'});
    if (write.kind === 'summary') {
      const summary = this.setSummary(reviewId,{body:write.body,snapshotId});
      return {key:'summary',body:summary.body};
    }
    if (!review.policy.agentReply) throw new PreflightError('Review policy does not permit agent discussion.',403);
    if (write.kind === 'finding') {
      const thread = this.addComment(reviewId,{...write,...actor,snapshotId});
      this.recordSubmission(reviewId,snapshotId,'comment',[thread],actor);
      return {key:thread.id};
    }
    const thread = this.one<Thread>('thread',write.threadId);
    if (thread.state !== 'submitted' || thread.reviewId !== reviewId || thread.snapshotId !== snapshotId)
      throw new PreflightError('The submitted discussion is outside this snapshot.',404);
    if (write.kind === 'reply') {
      const reply = this.reply(thread.id,{...write,...actor});
      return {key:reply.id};
    }
    this.setReaction(thread.id,{...write,...actor});
    return {key:JSON.stringify([write.replyId ?? thread.id,write.emoji,actor.authorName]),removed:!write.active};
  }
  addComment(reviewId: string, input: { snapshotId: string; body: string } & CommentAnchorInput & Author) {
    this.one('review', reviewId); const snapshot = this.one<Snapshot>('snapshot', input.snapshotId);
    if (snapshot.reviewId !== reviewId) throw new PreflightError('Snapshot belongs to another review');
    const anchor = commentAnchor(snapshot,input,message=>new PreflightError(message,422));
    const thread: Thread = { id: id('thread'), reviewId, snapshotId: snapshot.id, ...anchor, body: bodyText(input.body), ...this.actor(reviewId,input), state: 'draft', resolved: false, replies: [], createdAt: now() };
    this.db.transaction(() => { this.put('thread', thread, true); this.event('comment.drafted', reviewId, { threadId: thread.id }); })(); return thread;
  }
  changeComment(reviewId: string, threadId: string, change: {body: unknown} | {delete: true}, replyId?: string) {
    return this.db.transaction(() => {
      const review = this.one<Review>('review', reviewId);
      const thread = this.one<Thread>('thread', threadId);
      if (thread.reviewId !== reviewId) throw new PreflightError('Comment not found.',404);
      if (review.status !== 'open' || thread.legacy)
        throw new PreflightError('This comment is read-only.',409);
      const target = replyId === undefined ? thread : thread.replies.find(reply => reply.id === replyId);
      if (!target) throw new PreflightError('Reply not found in this thread.',404);
      if (target.authorKind !== 'human' || target.authorName !== review.owner)
        throw new PreflightError('Only your own comments can be changed.',403);
      const newBody = 'delete' in change ? null : bodyText(change.body);
      if (thread.state === 'draft' && replyId === undefined) {
        if (newBody === null) this.db.query("DELETE FROM entities WHERE kind='thread' AND id=?").run(threadId);
        else { thread.body = newBody; this.put('thread',thread); }
      } else {
        if (newBody !== null && commentBody(target) === null) throw new PreflightError('Comment is deleted.',409);
        if (!appendCommentRevision(target,newBody,review.owner,id('revision'))) return thread;
        if (newBody === null && replyId === undefined && !thread.replies.length) thread.resolved = true;
        this.put('thread',thread);
        if (thread.state === 'submitted') this.queueDiscussion(reviewId);
      }
      this.event(newBody === null ? 'comment.deleted' : 'comment.edited',reviewId,{threadId,replyId});
      return thread;
    }).immediate();
  }
  async submitReview(reviewId: string, input: { snapshotId: string; verdict: Submission['verdict']; commentIds?: string[] } & Author) {
    const actor = this.actor(reviewId,input); const policy = this.getPolicy(reviewId);
    if (actor.authorKind === 'agent' && (input.verdict === 'approve' ? !policy.agentApprove : !policy.agentReply)) throw new PreflightError('Review policy does not permit this agent verdict', 403);
    if (!['comment', 'request_changes', 'approve'].includes(input.verdict)) throw new PreflightError('Invalid verdict');
    const review = this.one<Review>('review',reviewId);
    if (review.status !== 'open') throw new PreflightError('Archived reviews cannot be submitted.',409);
    const current = review.source ? this.getSnapshot(reviewId) : await this.captureSnapshot(reviewId);
    if (current.id !== input.snapshotId) throw new PreflightError('The snapshot changed. Review the latest snapshot before submitting.', 409);
    return this.db.transaction(() => {
      const latest = this.one<Review>('review',reviewId);
      if (latest.status !== 'open' || latest.latestSnapshotId !== input.snapshotId) throw new PreflightError('Review changed before submission.',409);
      const drafts = this.all<Thread>('thread', reviewId).filter(t => t.state === 'draft' && t.snapshotId === input.snapshotId && t.authorKind === actor.authorKind && (actor.authorKind === 'human' || t.authorName === actor.authorName));
      const selected = input.commentIds ?? drafts.map(t => t.id); if (!Array.isArray(selected) || new Set(selected).size !== selected.length) throw new PreflightError('Invalid comment IDs');
      const threads = selected.map(commentId => { const thread = drafts.find(t => t.id === commentId); if (!thread) throw new PreflightError('Every comment must be your draft on this review and snapshot'); return thread; });
      return this.recordSubmission(reviewId, input.snapshotId, input.verdict, threads, actor);
    }).immediate();
  }
  private recordSubmission(reviewId:string, snapshotId:string, verdict:Submission['verdict'], threads:Thread[], actor:ReturnType<typeof author>) {
    const submission:Submission = {id:id('sub'), reviewId, snapshotId, verdict, commentIds:threads.map(t=>t.id), createdAt:now(), ...actor};
    for (const thread of threads) this.put('thread', {...thread, state:'submitted'});
    this.put('submission', submission, true);
    this.event('review.submitted', reviewId, {submissionId:submission.id, verdict});
    this.queueDiscussion(reviewId);
    return submission;
  }
  listLineDiscussions(reviewId:string, {snapshotId,fileKey}:FileScope, input:Author) {
    const review = this.one<Review>('review', reviewId);
    const snapshot = this.one<Snapshot>('snapshot', snapshotId);
    if (snapshot.reviewId !== reviewId || !snapshot.files.some(f => f.key === fileKey))
      throw new PreflightError('File not found on this review snapshot.', 404);
    const rows = this.db.query(`SELECT data FROM entities WHERE kind='thread' AND review_id=?
      AND json_extract(data,'$.snapshotId')=? AND json_extract(data,'$.fileKey')=?
      AND json_extract(data,'$.state')='submitted' AND coalesce(json_extract(data,'$.subject'),'line')='line'
      ORDER BY rowid`).all(reviewId,snapshotId,fileKey) as {data:string}[];
    const canReply = review.status === 'open' && (input.authorKind === 'human' || review.policy.agentReply);
    return {reviewId, snapshotId, fileKey, threads:rows.map(row=>lineDiscussionThread(JSON.parse(row.data))), canReply,
      canComment:canReply && snapshotId === review.latestSnapshotId};
  }
  async postLineDiscussion(reviewId:string, post:LinePost, input:Author) {
    if (!post.operationId || typeof post.operationId !== 'string' || post.operationId.length > 100)
      throw new PreflightError('A valid operation ID is required.');
    const actor = this.actor(reviewId,input);
    const receiptId = hash(JSON.stringify([actor.authorKind, actor.authorName, post.operationId]));
    const digest = hash(canonical({reviewId,...post}));
    const replay = () => {
      const row = this.db.query("SELECT data FROM entities WHERE kind='line-operation' AND id=?").get(receiptId) as {data:string}|null;
      if (!row) return null;
      const receipt = JSON.parse(row.data);
      if (receipt.digest !== digest) throw new PreflightError('Operation ID already used for another comment or reply.',409);
      return {thread:lineDiscussionThread(this.one<Thread>('thread',receipt.threadId))};
    };
    const completed = replay();
    if (completed) return completed;
    const checkWritable = () => {
      const review = this.one<Review>('review',reviewId);
      if (review.status !== 'open') throw new PreflightError('Archived reviews are read-only.',409);
      if (actor.authorKind === 'agent' && !review.policy.agentReply) throw new PreflightError('Review policy does not permit comments or replies from this app.',403);
      if (post.kind === 'comment' && review.latestSnapshotId !== post.snapshotId)
        throw new PreflightError('The snapshot changed. Open the latest snapshot to comment.',409);
      return review;
    };
    const review = checkWritable();
    // A comment submits feedback. Recapture local content with the same freshness
    // rule as submitReview, without ever holding a database write lock across Git.
    if (post.kind === 'comment' && !review.source) await this.captureSnapshot(reviewId);
    return this.db.transaction(() => {
      const previous = replay();
      if (previous) return previous;
      checkWritable();
      let threadId:string;
      if (post.kind === 'comment') {
        const draft = this.addComment(reviewId,{snapshotId:post.snapshotId,fileKey:post.fileKey,subject:'line',side:post.side,line:post.line,body:post.body,...actor});
        this.recordSubmission(reviewId,post.snapshotId,'comment',[draft],actor);
        threadId = draft.id;
      } else {
        const thread = this.one<Thread>('thread',post.threadId);
        if (thread.state !== 'submitted' || (thread.subject ?? 'line') !== 'line' || thread.reviewId !== reviewId ||
            thread.snapshotId !== post.snapshotId || thread.fileKey !== post.fileKey)
          throw new PreflightError('Discussion not found on this file and snapshot.',404);
        this.reply(thread.id,{body:post.body,parentReplyId:post.parentReplyId,...actor});
        threadId = thread.id;
      }
      this.put('line-operation',{id:receiptId,reviewId,digest,threadId},true);
      return {thread:lineDiscussionThread(this.one<Thread>('thread',threadId))};
    }).immediate();
  }
  reply(threadId: string, input: { body: string; parentReplyId?: string } & Author) {
    const thread = this.one<Thread>('thread', threadId); const actor = this.actor(thread.reviewId,input);
    if (actor.authorKind === 'agent' && (thread.state === 'draft' || !this.getPolicy(thread.reviewId).agentReply)) throw new PreflightError('Agents cannot reply here', 403);
    const reply: Reply = { id: id('reply'), body: bodyText(input.body), ...actor, createdAt: now(), ...(input.parentReplyId !== undefined ? {parentReplyId:input.parentReplyId} : {}) };
    validateReplyParents([...thread.replies,reply],message=>new PreflightError(message)); thread.replies.push(reply);
    this.db.transaction(() => { this.put('thread', thread); this.event('thread.replied', thread.reviewId, { threadId }); if(thread.state==='submitted')this.queueDiscussion(thread.reviewId); })(); return reply;
  }
  setReaction(threadId: string, input: {replyId?:string;emoji:ReactionEmoji;active:boolean} & Author) {
    const thread=this.one<Thread>('thread',threadId), actor=this.actor(thread.reviewId,input);
    if(actor.authorKind==='agent'&&(thread.state==='draft'||!this.getPolicy(thread.reviewId).agentReply))throw new PreflightError('Agents cannot react here',403);
    const target=input.replyId===undefined?thread:thread.replies.find(reply=>reply.id===input.replyId);
    if(!target)throw new PreflightError('Reply not found in this thread',404);
    if(!setActorReaction(target,input,actor,message=>new PreflightError(message)))return thread;
    this.db.transaction(()=>{this.put('thread',thread);this.event('thread.reacted',thread.reviewId,{threadId,replyId:input.replyId,emoji:input.emoji,active:input.active,...actor});if(thread.state==='submitted')this.queueDiscussion(thread.reviewId);})();return thread;
  }
  resolveThread(threadId: string, input: { resolved: boolean } & Author) {
    const thread = this.one<Thread>('thread', threadId); const actor = this.actor(thread.reviewId,input);
    if (typeof input.resolved !== 'boolean') throw new PreflightError('resolved must be a boolean');
    if (actor.authorKind === 'agent' && (!this.getPolicy(thread.reviewId).agentResolve || thread.state === 'draft')) throw new PreflightError('Review policy does not permit agent resolution', 403);
    thread.resolved = input.resolved; this.db.transaction(() => { this.put('thread', thread); this.event('thread.resolved', thread.reviewId, { threadId, resolved: input.resolved, ...actor });if(thread.state==='submitted')this.queueDiscussion(thread.reviewId); })(); return thread;
  }
  getPolicy(reviewId: string) { return this.one<Review>('review', reviewId).policy; }
  setPolicy(reviewId: string, policy: Partial<{agentReply:boolean;agentPublish:boolean;agentResolve:boolean;agentApprove:boolean}>, actor: Author = {}) {
    if (author(actor).authorKind !== 'human') throw new PreflightError('Only the owner can change policy', 403);
    const review = this.one<Review>('review', reviewId); for (const [key,value] of Object.entries(policy)) if (!['agentReply','agentPublish','agentResolve','agentApprove'].includes(key) || typeof value !== 'boolean') throw new PreflightError('Invalid policy');
    review.policy = {...this.getPolicy(reviewId),...policy}; this.db.transaction(() => { this.touch(review); this.event('policy.updated',reviewId,review.policy); })(); return review.policy;
  }
  setSummary(reviewId: string, { body, snapshotId }: { body: string; snapshotId?: string }) {
    return this.db.transaction(() => {
      const review = this.one<Review>('review', reviewId);
      if (snapshotId !== undefined && snapshotId !== review.latestSnapshotId) throw new PreflightError('Review snapshot changed', 409);
      review.summary = body === '' ? '' : bodyText(body);
      this.db.query("DELETE FROM entities WHERE kind='agent-attribution' AND id=?").run(reviewId + ':summary');
      if (review.source?.kind === 'bitbucket') review.summarySnapshotId = review.summary ? review.latestSnapshotId : null;
      this.touch(review);
      this.event('summary.updated', reviewId);
      this.queueDiscussion(reviewId);
      return { body: review.summary, ...(review.summarySnapshotId !== undefined && { summarySnapshotId:review.summarySnapshotId }) };
    }).immediate();
  }
  addNote(reviewId: string, input: { body: string } & Author) { this.one('review', reviewId); const note = { id: id('note'), reviewId, body: bodyText(input.body), ...this.actor(reviewId,input), createdAt: now() }; this.db.transaction(() => { this.put('note', note, true); this.event('note.added', reviewId);this.queueDiscussion(reviewId); })(); return note; }
  async requestReview(reviewId: string) {
    const review = this.one<Review>('review',reviewId);
    if (review.status !== 'open') throw new PreflightError('Archived reviews cannot request a review.',409);
    const snapshot = review.source ? this.getSnapshot(reviewId) : await this.captureSnapshot(reviewId);
    let outboxId:string|null=null;
    this.db.transaction(()=>{const binding=this.getSync(reviewId);if(binding?.enabled)outboxId=this.enqueueSync(reviewId,snapshot,binding);this.event('review.requested', reviewId, { snapshotId: snapshot.id,outboxId });})();
    return { reviewId, snapshotId: snapshot.id, requested: true,outboxId };
  }
  getSync(reviewId:string):SyncBinding|null {this.one('review',reviewId);const row=this.db.query('SELECT data FROM sync_bindings WHERE review_id=?').get(reviewId) as {data:string}|null;return row?JSON.parse(row.data):null;}
  configureSync(reviewId:string,input:SyncBinding,actorInput:Author={}) {
    if(this.actor(reviewId,actorInput).authorKind!=='human')throw new PreflightError('Only the owner can configure synchronization',403);
    if (this.one<Review>('review',reviewId).source) throw new PreflightError('Hosted synchronization is unavailable for imported pull requests.',409);
    const url=new URL(input.remoteUrl);if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw new PreflightError('Invalid hosted URL');
    if(url.protocol==='http:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))throw new PreflightError('Remote synchronization requires HTTPS');
    if(typeof input.enabled!=='boolean'||!input.remoteReviewId||!input.producerId||!Number.isSafeInteger(input.revision)||input.revision<0||!Number.isSafeInteger(input.producerGeneration)||input.producerGeneration<1)throw new PreflightError('Invalid sync binding');
    const binding:SyncBinding={enabled:input.enabled,remoteUrl:url.origin,remoteReviewId:input.remoteReviewId,producerId:input.producerId,producerGeneration:input.producerGeneration,revision:input.revision};
    this.db.transaction(()=>{const prior=this.getSync(reviewId);if(prior&&(prior.remoteReviewId!==binding.remoteReviewId||prior.producerId!==binding.producerId||prior.producerGeneration!==binding.producerGeneration))this.db.query("UPDATE sync_outbox SET state='superseded' WHERE review_id=? AND state='pending'").run(reviewId);this.db.query('INSERT OR REPLACE INTO sync_bindings(review_id,data) VALUES (?,?)').run(reviewId,JSON.stringify(binding));this.event('sync.configured',reviewId,{enabled:binding.enabled});})();return binding;
  }
  private enqueueSync(reviewId:string,snapshot:Snapshot,binding:SyncBinding){
    const review=this.getReview(reviewId);const threads=review.threads.filter(t=>t.state==='submitted'&&!t.legacy).map(({outdated,...thread})=>thread);
    const outboxId=id('op');const pending=this.db.query("SELECT COUNT(*) AS count FROM sync_outbox WHERE review_id=? AND state='pending'").get(reviewId) as {count:number};
    // Explicit allowlist: no worktree paths, environment, transcript, or credentials enter the upload.
    const data={id:outboxId,reviewId,remoteUrl:binding.remoteUrl,remoteReviewId:binding.remoteReviewId,producerId:binding.producerId,attempts:0,lastError:null,payload:{operationId:outboxId,expectedRevision:binding.revision+pending.count,producerGeneration:binding.producerGeneration,snapshot,snapshots:this.listSnapshots(reviewId),history:{threads,submissions:review.submissions,acknowledgments:review.acknowledgments,summary:review.summary,notes:review.notes.map(n=>({id:n.id,body:n.body,authorKind:n.authorKind??'human',authorName:n.authorName??'Imported',createdAt:n.createdAt}))}}};
    this.db.query('INSERT INTO sync_outbox(id,review_id,data,created_at) VALUES (?,?,?,?)').run(outboxId,reviewId,JSON.stringify(data),now());return outboxId;
  }
  listOutbox(reviewId?:string){const rows=(reviewId?this.db.query("SELECT data,state FROM sync_outbox WHERE review_id=? AND state='pending' ORDER BY created_at,rowid").all(reviewId):this.db.query("SELECT data,state FROM sync_outbox WHERE state='pending' ORDER BY created_at,rowid").all()) as {data:string;state:string}[];return rows.map(row=>({...JSON.parse(row.data),state:row.state})).filter(item=>this.getSync(item.reviewId)?.enabled);}
  acknowledgeOutbox(outboxId:string,{revision}:{revision:number}){
    if(!Number.isSafeInteger(revision)||revision<0)throw new PreflightError('Invalid remote revision');const row=this.db.query('SELECT data,state FROM sync_outbox WHERE id=?').get(outboxId) as {data:string;state:string}|null;if(!row)throw new PreflightError('Outbox operation not found',404);if(row.state!=='pending')return {acknowledged:row.state==='sent'};const data=JSON.parse(row.data);const binding=this.getSync(data.reviewId);
    if(!binding||binding.remoteReviewId!==data.remoteReviewId||binding.producerId!==data.producerId||binding.producerGeneration!==data.payload.producerGeneration)throw new PreflightError('Sync binding changed',409);
    if(revision!==data.payload.expectedRevision+1)throw new PreflightError('Unexpected remote revision',409);
    this.db.transaction(()=>{this.db.query("UPDATE sync_outbox SET state='sent' WHERE id=?").run(outboxId);binding.revision=Math.max(binding.revision,revision);this.db.query('UPDATE sync_bindings SET data=? WHERE review_id=?').run(JSON.stringify(binding),data.reviewId);this.event('sync.acknowledged',data.reviewId,{outboxId,revision});})();return {acknowledged:true};
  }
  failOutbox(outboxId:string,error:string){const row=this.db.query("SELECT data FROM sync_outbox WHERE id=? AND state='pending'").get(outboxId) as {data:string}|null;if(!row)throw new PreflightError('Pending outbox operation not found',404);const data=JSON.parse(row.data);data.attempts++;data.lastError=String(error).slice(0,1000);this.db.query('UPDATE sync_outbox SET data=? WHERE id=?').run(JSON.stringify(data),outboxId);return {pending:true,attempts:data.attempts};}
  getSyncState(reviewId:string){this.one('review',reviewId);const row=this.db.query('SELECT data FROM sync_state WHERE review_id=?').get(reviewId) as {data:string}|null;return row?JSON.parse(row.data):{revision:null,conflict:false};}
  reconcileRemote(reviewId:string,remote:any){
    const binding=this.getSync(reviewId);if(!binding?.enabled)throw new PreflightError('Synchronization is not enabled',409);
    if(remote.id!==binding.remoteReviewId||remote.producerId!==binding.producerId||remote.producerGeneration!==binding.producerGeneration)throw new PreflightError('Remote producer assignment changed. Reconnect this review explicitly.',409);
    if(!Number.isSafeInteger(remote.revision)||remote.revision<binding.revision)throw new PreflightError('Remote revision is stale',409);
    if(!Array.isArray(remote.snapshots)||!Array.isArray(remote.threads)||!Array.isArray(remote.submissions)||!Array.isArray(remote.notes))throw new PreflightError('Invalid remote history');
    const prior=this.getSyncState(reviewId);let conflict=false;
    return this.db.transaction(()=>{
      const review=this.one<Review>('review',reviewId),pending=this.listOutbox(reviewId);
      conflict=pending.some(item=>item.payload.expectedRevision<remote.revision);
      for(const value of remote.snapshots){
        if(!value||typeof value.id!=='string'||!Array.isArray(value.files)||!['working','committed'].includes(value.scope))throw new PreflightError('Invalid remote snapshot');
        const snapshot:Snapshot={id:value.id,reviewId,hash:value.hash,scope:value.scope,head:value.head,base:value.base,createdAt:value.createdAt,files:value.files};
        const row=this.db.query("SELECT data FROM entities WHERE kind='snapshot' AND id=?").get(snapshot.id) as {data:string}|null;
        if(row){if(canonical(JSON.parse(row.data))!==canonical(snapshot))throw new PreflightError('Remote snapshot attempted to change immutable source',409);}else this.put('snapshot',snapshot,true);
      }
      const resolutions:Record<string,boolean>={};const reactions:Record<string,Reaction[]>={};
      for(const value of remote.threads){
        if(value.state!=='submitted'||typeof value.id!=='string'||!Array.isArray(value.replies)||typeof value.resolved!=='boolean')throw new PreflightError('Only submitted remote threads may be synchronized');
        const snapshot=this.one<Snapshot>('snapshot',value.snapshotId);if(snapshot.reviewId!==reviewId)throw new PreflightError('Remote thread references another review');const anchor=commentAnchor(snapshot,value,message=>new PreflightError(message));
        const thread:Thread={id:value.id,reviewId,snapshotId:value.snapshotId,...anchor,body:bodyText(value.body),...storedAuthor(value),state:'submitted',resolved:value.resolved,reactions:validateReactions(value.reactions,message=>new PreflightError(message)),replies:value.replies.map((r:any)=>({id:r.id,body:bodyText(r.body),...storedAuthor(r),createdAt:r.createdAt,...(r.parentReplyId!==undefined?{parentReplyId:r.parentReplyId}:{}),reactions:validateReactions(r.reactions,message=>new PreflightError(message))})),createdAt:value.createdAt};
        const mergeRevisions = (current: CommentRevision[] | undefined, incoming: unknown) =>
          mergeCommentRevisions(current,incoming,message => new PreflightError(message,409));
        const incomingReplies = new Map<string,Reply>(value.replies.map((reply:Reply) => [reply.id,reply]));
        for (const item of [thread,...thread.replies]) {
          const incoming = item === thread ? value : incomingReplies.get(item.id);
          if (incoming?.revisions !== undefined) {
            const revisions = mergeRevisions(undefined,incoming.revisions);
            if (revisions.length) {
              if (item.authorKind !== 'human' || revisions.some(revision => revision.authorName !== item.authorName))
                throw new PreflightError('Revision author must match the original human author.',403);
              item.revisions = revisions;
            }
          }
        }
        validateReplyParents(thread.replies,message=>new PreflightError(message));
        for(const item of [thread,...thread.replies])reactions[item.id]=item.reactions??[];
        const row=this.db.query("SELECT data FROM entities WHERE kind='thread' AND id=?").get(thread.id) as {data:string}|null;
        if(row){const local=JSON.parse(row.data) as Thread;if(local.state==='draft')throw new PreflightError('Remote history collides with a local draft',409);const original=(t:Thread)=>({id:t.id,reviewId:t.reviewId,snapshotId:t.snapshotId,subject:t.subject??'line',fileKey:t.fileKey,side:t.side,line:t.line,endLine:t.endLine,body:t.body,authorKind:t.authorKind,authorName:t.authorName,createdAt:t.createdAt});if(canonical(original(local))!==canonical(original(thread)))throw new PreflightError('Remote history attempted to change a submitted original',409);
          for(const reply of thread.replies){const old=local.replies.find(r=>r.id===reply.id);if(old&&canonical(replyOriginal(old))!==canonical(replyOriginal(reply)))throw new PreflightError('Remote reply attempted to change an original',409);}
          for(const item of [thread,...thread.replies]){const old=item.id===local.id?local:local.replies.find(reply=>reply.id===item.id);if(old?.revisions) item.revisions=mergeRevisions(old.revisions,item.revisions);
            if(old&&pending.length){
            const local=new Map((old.reactions??[]).map(r=>[reactionKey(r),r])),remote=new Map((item.reactions??[]).map(r=>[reactionKey(r),r])),base=new Map<string,Reaction>((prior.reactions?.[item.id]??[]).map((r:Reaction)=>[reactionKey(r),r]));
            const merged:Reaction[]=[];for(const key of new Set([...local.keys(),...remote.keys(),...base.keys()])){const changed=canonical(local.get(key))!==canonical(base.get(key));const chosen=changed?local.get(key):remote.get(key);if(changed&&canonical(local.get(key))!==canonical(remote.get(key)))conflict=true;if(chosen)merged.push(chosen);}item.reactions=merged;
          }}
          thread.replies.push(...local.replies.filter(r=>!thread.replies.some(rr=>rr.id===r.id)));
          if(local.resolved!==value.resolved&&pending.length){thread.resolved=local.resolved;conflict=true;}
        }
        resolutions[thread.id]=value.resolved;this.put('thread',thread);
      }
      for(const value of remote.submissions){
        if(!['comment','request_changes','approve'].includes(value.verdict)||!Array.isArray(value.commentIds))throw new PreflightError('Invalid remote submission');
        const snapshot=this.one<Snapshot>('snapshot',value.snapshotId);if(snapshot.reviewId!==reviewId)throw new PreflightError('Remote submission references another review');
        const submission:Submission={id:value.id,reviewId,snapshotId:value.snapshotId,verdict:value.verdict,commentIds:value.commentIds,createdAt:value.createdAt,...storedAuthor(value)};
        for(const commentId of submission.commentIds){const thread=this.one<Thread>('thread',commentId);if(thread.reviewId!==reviewId||thread.snapshotId!==submission.snapshotId||thread.state!=='submitted')throw new PreflightError('Remote submission has an invalid comment');}
        const row=this.db.query("SELECT data FROM entities WHERE kind='submission' AND id=?").get(submission.id) as {data:string}|null;if(row){if(canonical(JSON.parse(row.data))!==canonical(submission))throw new PreflightError('Remote submission attempted to change original history',409);}else this.put('submission',submission,true);
      }
      for(const value of remote.notes){const note={id:value.id,reviewId,body:bodyText(value.body),...storedAuthor(value),createdAt:value.createdAt};const row=this.db.query("SELECT data FROM entities WHERE kind='note' AND id=?").get(note.id) as {data:string}|null;if(row){const local=JSON.parse(row.data);if(local.body!==note.body||local.authorName!==note.authorName)throw new PreflightError('Remote note attempted to change an original',409);}else this.put('note',note,true);}
      if(remote.acknowledgments!==undefined&&!Array.isArray(remote.acknowledgments))throw new PreflightError('Invalid remote acknowledgments');
      for(const value of remote.acknowledgments??[]){
        if(typeof value.id!=='string'||!value.id||!Array.isArray(value.submissionIds)||value.submissionIds.some((id:unknown)=>typeof id!=='string')||(value.sessionId!==null&&typeof value.sessionId!=='string')||typeof value.createdAt!=='string'||!Number.isFinite(Date.parse(value.createdAt)))throw new PreflightError('Invalid remote acknowledgment');
        for(const submissionId of value.submissionIds){const submission=this.one<Submission>('submission',submissionId);if(submission.reviewId!==reviewId)throw new PreflightError('Remote acknowledgment references another review');}
        const acknowledgment:Acknowledgment={id:value.id,reviewId,submissionIds:value.submissionIds,...storedAuthor(value),sessionId:value.sessionId,createdAt:value.createdAt};
        const row=this.db.query("SELECT data FROM entities WHERE kind='acknowledgment' AND id=?").get(value.id) as {data:string}|null;
        if(row){if(canonical(JSON.parse(row.data))!==canonical(acknowledgment))throw new PreflightError('Acknowledgments are immutable',409);}else this.put('acknowledgment',acknowledgment,true);
      }
      const remoteSummary=typeof remote.summary==='string'?remote.summary:'';
      if(review.summary===remoteSummary||review.summary===(prior.summary??'')){review.summary=remoteSummary;}else if(remoteSummary!==(prior.summary??'')){conflict=true;}
      const policy=remote.policy;if(!policy||['agentReply','agentResolve','agentApprove','agentPublish'].some(key=>typeof policy[key]!=='boolean'))throw new PreflightError('Invalid remote policy');review.policy={agentReply:policy.agentReply,agentResolve:policy.agentResolve,agentApprove:policy.agentApprove,agentPublish:policy.agentPublish};this.touch(review);
      // The local current snapshot stays tied to the local Git capture; remote history never retargets it.
      binding.revision=remote.revision;this.db.query('UPDATE sync_bindings SET data=? WHERE review_id=?').run(JSON.stringify(binding),reviewId);
      const state={revision:remote.revision,conflict,summary:remoteSummary,resolutions,reactions,remoteSummary,updatedAt:now()};this.db.query('INSERT OR REPLACE INTO sync_state(review_id,data) VALUES (?,?)').run(reviewId,JSON.stringify(state));this.event('sync.reconciled',reviewId,{revision:remote.revision,conflict});return {reviewId,revision:remote.revision,conflict,pending:pending.length};
    }).immediate();
  }
  async resolveSyncConflict(reviewId:string,input:{summary?:'local'|'remote'}={}){
    const state=this.getSyncState(reviewId),binding=this.getSync(reviewId);if(!binding?.enabled)throw new PreflightError('Synchronization is not enabled');
    if(state.conflict&&state.remoteSummary!==this.one<Review>('review',reviewId).summary&&!input.summary)throw new PreflightError('Choose local or remote summary to resolve the conflict',409);
    const snapshot=await this.captureSnapshot(reviewId);
    return this.db.transaction(()=>{this.db.query("UPDATE sync_outbox SET state='superseded' WHERE review_id=? AND state='pending'").run(reviewId);if(input.summary==='remote'){const review=this.one<Review>('review',reviewId);review.summary=state.remoteSummary??review.summary;this.touch(review);}state.conflict=false;this.db.query('INSERT OR REPLACE INTO sync_state(review_id,data) VALUES (?,?)').run(reviewId,JSON.stringify(state));const outboxId=this.enqueueSync(reviewId,snapshot,binding);this.event('sync.conflict_resolved',reviewId,{outboxId});return {reviewId,snapshotId:snapshot.id,outboxId,requested:true};})();
  }
  async getFeedback(reviewId: string) { const review = this.getReview(reviewId); return { reviewId, snapshotId: review.latestSnapshotId, acknowledgments:this.all<Acknowledgment>('acknowledgment',reviewId), threads: review.threads.filter(t => t.state === 'submitted').map(projectCommentThread), submissions: review.submissions, summary: review.summary, ...(review.summarySnapshotId !== undefined && { summarySnapshotId:review.summarySnapshotId }), notes: review.notes }; }
  async checkReview(reviewId: string) {
    const review=this.one<Review>('review',reviewId);
    if(review.status==='archived') return {ok:false,reviewId,snapshotId:review.latestSnapshotId,reason:'Review is archived',status:'archived'};
    if (review.source) return {ok:false,reviewId,snapshotId:review.latestSnapshotId,reason:'An imported pull request has no local checkout to verify.',status:'no_checkout'};
    const current = await this.captureSnapshot(reviewId); const submissions = this.all<Submission>('submission', reviewId).sort((a,b)=>a.createdAt.localeCompare(b.createdAt)); const latest = submissions.at(-1);
    let reason = 'No review has been submitted'; let status = 'pending';
    if (latest) {
      if (latest.snapshotId !== current.id) { reason = 'Approval is stale because the snapshot changed'; status = 'stale'; }
      else if (latest.verdict !== 'approve') { reason = latest.verdict === 'request_changes' ? 'Changes were requested' : 'Review has comments but no approval'; status = latest.verdict; }
      else if (current.scope !== 'committed') { reason = 'Working-tree approval cannot satisfy the committed push check'; status = 'working_approved'; }
      else if (this.all<Thread>('thread',reviewId).some(t=>t.state === 'submitted' && !t.resolved)) { reason = 'Submitted review threads remain unresolved'; status = 'unresolved'; }
      else { reason = 'The exact committed snapshot is approved'; status = 'approved'; }
    }
    return { ok: status === 'approved', reviewId, snapshotId: current.id, reason, status };
  }
  async exportReview(reviewId: string) {
    const feedback = await this.getFeedback(reviewId); const review = this.one<Review>('review', reviewId);
    const parts = [`# ${review.title}`, `Review: ${reviewId}\nBranch: ${review.branch}\nScope: ${review.scope}\nSnapshot: ${feedback.snapshotId}`, review.summary];
    for (const thread of feedback.threads) { const snapshot = this.one<Snapshot>('snapshot', thread.snapshotId); const file = snapshot.files.find(f => f.key === thread.fileKey); parts.push(`## ${thread.subject==='review'?'Review discussion':thread.subject==='file'?`${file?.path ?? 'File'} (entire file)`:`${file?.path ?? 'Imported anchor'}:${thread.line} (${thread.side})`}${thread.resolved ? ' — resolved' : ''}${thread.outdated ? ' — outdated' : ''}\n\n${thread.authorName}: ${thread.body}\n\n${thread.replies.map(r => `${r.authorName}${r.parentReplyId?` (reply to ${thread.replies.find(parent=>parent.id===r.parentReplyId)?.authorName??r.parentReplyId})`:''}: ${r.body}`).join('\n\n')}`); }
    if (feedback.notes.length) parts.push('## Notes', ...feedback.notes.map(n => n.body)); return parts.filter(Boolean).join('\n\n') + '\n';
  }
  getEvents(after = 0) { if (!Number.isSafeInteger(after) || after < 0) throw new PreflightError('Invalid event cursor'); return (this.db.query("SELECT * FROM events WHERE id>? AND (type='review.deleted' OR NOT EXISTS (SELECT 1 FROM deleted_reviews d WHERE d.review_id=events.review_id)) ORDER BY id LIMIT 500").all(after) as any[]).map(row => ({ id: row.id, type: row.type, reviewId: row.review_id, createdAt: row.created_at, data: JSON.parse(row.data) })); }
  async importJson(input: { path: string; cwd?: string; baseRef?: string }) {
    const source = realpathSync(input.path); const stat = await lstat(source);
    if (stat.isDirectory()) { const registry = JSON.parse(await readFile(join(source, 'reviews.json'), 'utf8')); if (!Array.isArray(registry)) throw new PreflightError('Legacy registry must be an array'); const results = []; for (const meta of registry) { if (typeof meta.id !== 'string' || /[/\\]/.test(meta.id) || meta.id === '..') throw new PreflightError('Invalid legacy review ID'); const dataPath = join(source, `${meta.id}.json`); results.push(await this.importLegacy(dataPath, meta, JSON.parse(await readFile(dataPath, 'utf8')), input)); } return results; }
    const data = JSON.parse(await readFile(source, 'utf8')); return [await this.importLegacy(source, data.meta ?? data, data.data ?? data, input)];
  }
  private async importLegacy(source: string, meta: any, data: any, input: { cwd?: string; baseRef?: string }) {
    const previous = this.db.query('SELECT review_id FROM imports WHERE source=?').get(source) as { review_id: string } | null; if (previous) return { reviewId: previous.review_id, imported: false };
    const cwd = input.cwd ?? meta.repo ?? meta.cwd;
    let review:ReturnType<PreflightCore['getReview']>;
    try {
      if(!cwd) throw new Error('No legacy worktree');
      if(meta.head && (await git(cwd,['symbolic-ref','--quiet','--short','HEAD'])).trim()!==meta.head) throw new Error('Legacy branch is not checked out');
      review = await this.addReview({ cwd, baseRef: input.baseRef ?? meta.base, title: meta.title ?? data.id, scope: 'committed' });
    } catch {
      const archived:Review={id:id('rev'),owner:'Imported',repoPath:cwd ?? '',repoIdentity:`legacy:${source}`,branch:meta.head ?? 'imported',baseRef:input.baseRef ?? meta.base ?? 'unknown',scope:'committed',title:meta.title ?? data.id ?? 'Imported review',status:'archived',latestSnapshotId:null,summary:'',policy:{agentApprove:false,agentResolve:false,agentReply:true,agentPublish:false},createdAt:meta.createdAt ?? now(),updatedAt:now()};
      const snapshot:Snapshot={id:id('snap'),reviewId:archived.id,hash:hash(JSON.stringify(data)),scope:'committed',head:'legacy-unverified',base:'legacy-unverified',createdAt:now(),files:[]};
      archived.latestSnapshotId=snapshot.id;
      this.db.transaction(()=>{this.put('review',archived,true);this.put('snapshot',snapshot,true);})();review=this.getReview(archived.id);
    }
    const snapshot = review.snapshot!;
    this.db.transaction(() => {
      if (data.summary && !review.summary) { const updated = this.one<Review>('review', review.id); updated.summary = String(data.summary); this.touch(updated); }
      for (const legacy of data.threads ?? []) {
        const comments = legacy.comments ?? [{ author: legacy.author ?? 'Unknown', body: legacy.body ?? '' }]; const first = comments[0] ?? { author: 'Unknown', body: '' }; const file = snapshot.files.find(f => f.path === legacy.file);
        const importedAuthor = (comment: any): Reply => ({ id: id('reply'), body: String(comment.body ?? ''), authorName: String(comment.author ?? 'Unknown'), authorKind: /^(claude|codex|agent)$/i.test(comment.author ?? '') ? 'agent' : 'human', createdAt: comment.createdAt ?? now() });
        const thread = { ...importedAuthor(first), id: id('thread'), reviewId: review.id, snapshotId: snapshot.id, fileKey: file?.key ?? `legacy:${legacy.file ?? 'unknown'}`, side: legacy.side ?? 'new', line: legacy.line ?? 0, endLine: legacy.line ?? 0, state: 'submitted', resolved: legacy.status === 'resolved', replies: comments.slice(1).map(importedAuthor), legacy: { ...legacy, source } }; this.put('thread', thread, true);
      }
      for (const legacy of data.notes ?? []) this.put('note', { ...legacy, id: id('note'), reviewId: review.id, legacyId: legacy.id, authorName: legacy.author ?? 'Imported', body: String(legacy.body ?? ''), createdAt: legacy.createdAt ?? now() }, true);
      this.db.query('INSERT INTO imports(source,review_id) VALUES (?,?)').run(source, review.id); this.event('review.imported', review.id, { source, legacyId: meta.id ?? data.id });
    })(); return { reviewId: review.id, imported: true };
  }
}
