import type { Reply } from "./types";

/** Each reply appears once, including malformed cycles and missing-parent imports. */
export function orderedReplies(replies: Reply[]) {
  const ids = new Set(replies.map((reply) => reply.id));
  const children = new Map<string, Reply[]>();
  for (const reply of replies) {
    const parent =
      reply.parentReplyId &&
      ids.has(reply.parentReplyId) &&
      reply.parentReplyId !== reply.id
        ? reply.parentReplyId
        : "";
    children.set(parent, [...(children.get(parent) ?? []), reply]);
  }
  const result: { reply: Reply; depth: number }[] = [],
    seen = new Set<string>();
  const visit = (root: Reply, depth: number) => {
    const stack = [{ reply: root, depth }];
    while (stack.length) {
      const item = stack.pop()!;
      if (seen.has(item.reply.id)) continue;
      seen.add(item.reply.id);
      result.push(item);
      for (const child of [...(children.get(item.reply.id) ?? [])].reverse())
        stack.push({ reply: child, depth: Math.min(item.depth + 1, 2) });
    }
  };
  for (const root of children.get("") ?? []) visit(root, 0);
  for (const orphan of replies) if (!seen.has(orphan.id)) visit(orphan, 0);
  return result;
}
