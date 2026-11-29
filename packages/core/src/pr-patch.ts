import { createHash } from 'node:crypto';
import type { DiffLine, SnapshotFile } from './index';

function invalid(message = 'The pull request contains an incomplete or unsupported Git diff.'): never {
  throw Object.assign(new Error(message), {status:422});
}

// Git quotes path bytes using C escapes, including octal bytes for UTF-8.
function unquote(value: string) {
  if (!value.startsWith('"')) return value;
  if (!value.endsWith('"')) invalid();
  const bytes: number[] = [];
  const escapes: Record<string,number> = {a:7,b:8,t:9,n:10,v:11,f:12,r:13,'"':34,'\\':92};
  for (const part of value.slice(1,-1).match(/\\[0-7]{3}|\\.|[^\\]+|\\/gs) || []) {
    if (!part.startsWith('\\')) {
      for (const byte of Buffer.from(part)) bytes.push(byte);
    } else {
      const byte = part.length === 4 ? parseInt(part.slice(1),8) : escapes[part.slice(1)];
      if (byte === undefined || byte > 255) invalid();
      bytes.push(byte);
    }
  }
  try { return new TextDecoder('utf-8',{fatal:true}).decode(Uint8Array.from(bytes)); } catch { invalid(); }
}

function filePaths(header: string, from?: string, to?: string): [string,string] {
  // Paths containing spaces can be unquoted. Disambiguate the separator with
  // the identical paths of a modification, or the extended rename/copy fields.
  const pair = header.slice('diff --git '.length);
  const separators = pair.matchAll(/ (?=b\/|"b\/)/g);
  for (const separator of separators) {
    const a = pair.slice(0,separator.index), b = pair.slice(separator.index + 1);
    if ((a.startsWith('"') && !a.endsWith('"')) || (b.startsWith('"') && !b.endsWith('"'))) continue;
    const old = unquote(a), next = unquote(b);
    if (!old.startsWith('a/') || !next.startsWith('b/')) continue;
    const oldPath = old.slice(2), path = next.slice(2);
    if (from !== undefined && to !== undefined ? oldPath !== from || path !== to : oldPath !== path) continue;
    if ([oldPath,path].some(p => p.includes('\0') || p.split('/').some(piece => !piece || piece === '..' || piece === '.'))) invalid();
    return [oldPath,path];
  }
  return invalid();
}

export function parseLines(diff: string, strict = false): DiffLine[] {
  const lines: DiffLine[] = [];
  let old = 0, next = 0, oldLeft = 0, newLeft = 0, active = false;
  const rows = diff.split('\n');
  if (rows.at(-1) === '') rows.pop();
  for (const row of rows) {
    const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(row);
    if (hunk) {
      if (strict && active && (oldLeft || newLeft)) invalid();
      const oldStart = Number(hunk[1]), newStart = Number(hunk[3]);
      oldLeft = Number(hunk[2] ?? 1); newLeft = Number(hunk[4] ?? 1);
      if (strict && (!Number.isSafeInteger(oldStart + oldLeft) || !Number.isSafeInteger(newStart + newLeft) ||
          (oldLeft && !oldStart) || (newLeft && !newStart) || (active && (oldStart < old || newStart < next)))) invalid();
      old = oldStart; next = newStart; active = true; continue;
    }
    if (!active) continue;
    if (row.startsWith('+')) { newLeft--; lines.push({ side:'new', line:next++, text:row.slice(1), type:'add' }); }
    else if (row.startsWith('-')) { oldLeft--; lines.push({ side:'old', line:old++, text:row.slice(1), type:'delete' }); }
    else if (row.startsWith(' ')) {
      oldLeft--; newLeft--;
      lines.push({side:'old',line:old++,text:row.slice(1),type:'context'}, {side:'new',line:next++,text:row.slice(1),type:'context'});
    } else if (strict && row !== '\\ No newline at end of file') invalid();
    if (strict && (oldLeft < 0 || newLeft < 0)) invalid();
  }
  if (strict && (oldLeft || newLeft)) invalid();
  return lines;
}

export function parsePullRequestPatch(diff: string): SnapshotFile[] {
  if (typeof diff !== 'string') invalid();
  if (Buffer.byteLength(diff) > 2 * 1024 * 1024) throw Object.assign(new Error('Pull request diff exceeds 2 MiB.'), {status:413});
  if (!diff) return [];
  const patches = diff.split(/(?=^diff --git )/m);
  if (patches.length > 500) throw Object.assign(new Error('Review exceeds the 500-file capture limit.'), {status:413});
  const paths = new Set<string>();
  return patches.map(patch => {
    const [header, ...rest] = patch.split('\n');
    if (!header?.startsWith('diff --git ') || header.length > 32768) invalid();
    const hunk = rest.findIndex(row => row.startsWith('@@'));
    const meta = hunk < 0 ? rest : rest.slice(0,hunk);
    const field = (prefix: string) => {
      const line = meta.find(row => row.startsWith(prefix));
      return line === undefined ? undefined : unquote(line.slice(prefix.length));
    };
    const rename = field('rename from '), copy = field('copy from ');
    const from = rename ?? copy, to = field(rename !== undefined ? 'rename to ' : 'copy to ');
    if ((from === undefined) !== (to === undefined)) invalid();
    const [previous, path] = filePaths(header,from,to);
    if (paths.has(path)) invalid('Duplicate file path in the pull request diff.');
    paths.add(path);
    // When the patch has unified headers, both must agree with the git header.
    // Git may append a tab to disambiguate an unquoted path with spaces.
    const oldHeader = meta.find(line => line.startsWith('--- '))?.slice(4).replace(/\t$/, '');
    const newHeader = meta.find(line => line.startsWith('+++ '))?.slice(4).replace(/\t$/, '');
    if ((oldHeader === undefined) !== (newHeader === undefined)) invalid();
    if (oldHeader !== undefined && oldHeader !== '/dev/null' && unquote(oldHeader) !== 'a/' + previous) invalid();
    if (newHeader !== undefined && newHeader !== '/dev/null' && unquote(newHeader) !== 'b/' + path) invalid();
    if (oldHeader !== undefined && hunk < 0) invalid();
    const binary = meta.some(line => line === 'GIT binary patch' || /^Binary files .+ differ$/.test(line));
    const added = meta.some(line => line.startsWith('new file mode ') || line === '--- /dev/null');
    const deleted = meta.some(line => line.startsWith('deleted file mode ') || line === '+++ /dev/null');
    if (hunk >= 0 && !/^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/.test(rest[hunk]!)) invalid();
    if (hunk < 0 && !binary && !added && !deleted && !from && !meta.some(line => line.startsWith('new mode '))) invalid();
    return {key:createHash('sha256').update(path).digest('hex').slice(0,24),path,oldPath:from === undefined ? null : previous,
      status:rename !== undefined ? 'R' : copy !== undefined ? 'C' : added ? 'A' : deleted ? 'D' : 'M',
      diff:patch, lines:binary ? [] : parseLines(patch,true), binary};
  });
}
