import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { version } from '../package.json';
import mark from '../../web/public/brand/preflight-mark.svg' with { type: 'text' };
import inboxHtml from './inbox-widget.html.txt';
import { api } from './daemon';
import {registerLineDiscussionTools} from './discussion-tools';
import { reviewInbox, reviewCard, importBitbucketPr, readSnapshotPage } from './snapshot-tools';
import widgetHtml from './review-widget.html.txt';
import settingsHtml from './settings-widget.html.txt';
import bridge from './widget-bridge.js.txt';
import reviewBody from './widget-review-body.html.txt';
import reviewContent from './widget-review-content.js.txt';
import reviewStyles from './widget-review.css.txt';
import diffViewer from './widget-diff.js.txt';
import lineDiscussion from './widget-discussion.js.txt';
import diffStyles from './widget-diff.css.txt';
import markdownStyles from '../../web/src/summary-markdown.css' with {type:'text'};
import {widgetMarkdownBundle} from '../scripts/widget-markdown-bundle' with {type:'macro'};
import {reviewFocusOptions} from '../../core/src/review-focus';
import {reviewSettings, openConnectionSettings} from './settings-tools';

export async function runMcp() {
  const icons = [{src:'data:image/svg+xml;base64,' + Buffer.from(mark).toString('base64'), mimeType:'image/svg+xml', sizes:['any']}];
  const server=new McpServer({name:'preflight',version,icons});
  const register = (name:string, description:string, schema:any, fn:(args:any)=>Promise<any>, widgetAccess?:{readOnlyHint:boolean}) =>
    server.registerTool(name, {
      description, inputSchema:z.object(schema),
      ...(widgetAccess && {_meta:{ui:{visibility:['model','app']}}, annotations:widgetAccess}),
    }, async (args:any) => {
      try { return {content:[{type:'text' as const,text:JSON.stringify(await fn(args))}]}; }
      catch (error:any) { return {isError:true,content:[{type:'text' as const,text:error.message}]}; }
    });
  register('preflight_claude_handoff','Link a handoff prepared by the Preflight owner. Pass the exact handoff ID from the prompt.',{handoffId:z.string().uuid()},
    ({handoffId}) => api('/agents/claude/' + handoffId,{method:'POST',data:{action:'attach'},agentName:'Claude Code'}));
  register('preflight_claude_action','Use the linked snapshot tools. Actions: get_review_context (offset), read_snapshot (offset and optional fileKey), read_checkout_file (path and optional offset, Address feedback only), and propose_review_action (kind summary, finding, reply, reaction, patch, or command). Changes await owner confirmation. Put action parameters in arguments.',{
    handoffId:z.string().uuid(), action:z.enum(['get_review_context','read_snapshot','read_checkout_file','propose_review_action']),
    arguments:z.record(z.string(),z.unknown()).optional(),
  }, ({handoffId,action,arguments:args}) => api('/agents/claude/' + handoffId,{method:'POST',data:{action,arguments:args},agentName:'Claude Code'}));
  if (process.env.PREFLIGHT_CLAUDE_HANDOFF_ONLY === '1') {
    await server.connect(new StdioServerTransport());
    return;
  }
  registerLineDiscussionTools(server);
  const review={reviewId:z.string()};
  const widgetUri = 'ui://preflight/review.html';
  const mimeType = 'text/html;profile=mcp-app';
  const widgetMeta = {ui: {resourceUri: widgetUri}};
  const resourceMeta = {ui: {prefersBorder: true, csp: {connectDomains: [], resourceDomains: []}}};
  const settingsUri = 'ui://preflight/settings.html';
  const inboxUri = 'ui://preflight/inbox.html';
  const fragments: Record<string,string> = {
    '/* REVIEW_BODY */': reviewBody,
    '/* REVIEW_CONTENT */': reviewContent,
    '/* REVIEW_STYLES */': reviewStyles,
    '/* REVIEW_MARKDOWN */': widgetMarkdownBundle(),
    '/* MARKDOWN_STYLES */': markdownStyles,
    '/* LINE_DISCUSSION */': lineDiscussion,
    '/* DIFF_VIEWER */': diffViewer,
    '/* DIFF_STYLES */': diffStyles,
    '/* HOST_BRIDGE */': bridge,
    '/* FOCUS_OPTIONS */ {}': JSON.stringify(reviewFocusOptions),
  };
  for (const [name, uri, template] of [['preflight-review', widgetUri, widgetHtml], ['preflight-settings', settingsUri, settingsHtml], ['preflight-inbox', inboxUri, inboxHtml]] as const) {
    const text = template.replace(/\/\* [A-Z_]+ \*\/(?: \{\})?/g, marker => fragments[marker] ?? marker);
    const meta = uri !== settingsUri ? {...resourceMeta, 'openai/ui': {
      preferredDisplayMode:'fullscreen', availableDisplayModes:['inline','fullscreen'],
    }} : resourceMeta;
    server.registerResource(name, uri, {mimeType, _meta:meta}, async () => ({
      contents:[{uri, mimeType, text, _meta:meta}],
    }));
  }
  const cardResult = async <T extends Record<string, unknown>>(load: () => Promise<T>) => {
    try {
      const card = await load();
      if (card.summaryTruncated && typeof card.summary === 'string') {
        const preview = {...card, summary:card.summary.slice(0, 4000)};
        return {_meta:{'preflight/fullSummary':card.summary}, structuredContent:preview, content:[{type:'text' as const, text:JSON.stringify(preview)}]};
      }
      return {structuredContent:card, content:[{type:'text' as const, text:JSON.stringify(card)}]};
    } catch (error) {
      return {isError:true, content:[{type:'text' as const, text:error instanceof Error ? error.message : 'Preflight is unavailable.'}]};
    }
  };
  server.registerTool('show_inbox', {
    title:'Preflight', description:'Open the saved review inbox on this device.',
    inputSchema:z.object({offset:z.number().int().nonnegative().optional()}),
    _meta:{ui:{resourceUri:inboxUri, visibility:['model','app']}, 'openai/ui':{entrypoints:[{type:'global'}]}},
    annotations:{readOnlyHint:true, openWorldHint:false},
  }, ({offset}) => cardResult(() => reviewInbox(offset ?? 0)));
  const focusSchema = z.enum(['balanced','correctness','testing']);
  const settingsSchema = z.object({reviewFocus:focusSchema, reviewInstruction:z.string(), bitbucketConnected:z.boolean()});
  server.registerTool('show_settings', {
    title:'Preflight settings', description:'Show review focus and local Bitbucket connection status. To connect on a device without widgets, run preflight open and choose Settings → Connections.',
    inputSchema:z.object({}), outputSchema:settingsSchema, _meta:{ui:{resourceUri:settingsUri, visibility:["model","app"]}}, annotations:{readOnlyHint:true},
  }, () => cardResult(() => reviewSettings()));
  server.registerTool('set_review_focus', {
    title:'Change review focus', description:'Save the requested emphasis for future Preflight reviews on this device.',
    inputSchema:z.object({reviewFocus:focusSchema}), outputSchema:settingsSchema, _meta:{ui:{visibility:["model","app"]}}, annotations:{destructiveHint:false, idempotentHint:true, openWorldHint:false},
  }, ({reviewFocus}) => cardResult(() => reviewSettings(reviewFocus)));
  server.registerTool('open_connection_settings', {
    title:'Open local Bitbucket settings', description:'Open the owner’s connection settings in the system browser on the device running this local MCP server.',
    inputSchema:z.object({}), outputSchema:z.object({opened:z.boolean()}), _meta:{ui:{visibility:['app']}}, annotations:{readOnlyHint:false, destructiveHint:false, openWorldHint:false},
  }, () => cardResult(openConnectionSettings));
  const importSchema = {url: z.string().url(), sourceCommit: z.string().min(1).optional(), destinationCommit: z.string().min(1).optional()};
  server.registerTool('import_bitbucket_pr', {
    description: 'Save the explicitly supplied Bitbucket Cloud PR as a private local review using the account connected in Preflight. No checkout required. Apply the returned reviewInstruction when reviewing. Inspect the returned reviewId and snapshotId with get_snapshot.',
    inputSchema: z.object(importSchema),
    _meta: widgetMeta,
  }, ({url, sourceCommit, destinationCommit}) => cardResult(() => importBitbucketPr(url, sourceCommit, destinationCommit)));
  server.registerTool('show_review', {
    description: 'Open the saved review with changes and private discussion when the user asks to see a review. In MCP Apps hosts the panel can open full screen and return submitted findings through Done with review. Tools-only clients should apply the returned reviewInstruction and use the returned IDs with get_snapshot.',
    inputSchema: z.object(review), _meta: widgetMeta, annotations: {readOnlyHint: true},
  }, ({reviewId}) => cardResult(async () => reviewCard(await api('/reviews/' + encodeURIComponent(reviewId)))));
  register('get_snapshot', 'Read one page of an exact immutable snapshot. Without fileKey, list files and their keys. With fileKey, read its raw unified diff. Repeat each query with nextOffset until null.', {
    ...review, snapshotId: z.string(), fileKey: z.string().optional(), offset: z.number().int().nonnegative().optional(),
  }, readSnapshotPage, {readOnlyHint:true});
  register('list_reviews','List registered local reviews.',{},()=>api('/reviews'));
  register('add_review','Register the current named branch for local review.',{cwd:z.string(),baseRef:z.string().optional(),scope:z.enum(['committed','working']).optional(),title:z.string().optional()},a=>api('/reviews',{method:'POST',data:a}));
  register('get_review','Read a review and submitted discussion. Human drafts are private.',review,a=>api(`/reviews/${encodeURIComponent(a.reviewId)}`));
  register('capture_snapshot','Refresh the immutable snapshot from the local Git worktree or the saved Bitbucket pull request.',review,a=>api(`/reviews/${encodeURIComponent(a.reviewId)}/capture`,{method:'POST',data:{}}));
  register('get_feedback','Read submitted feedback. Reading does not acknowledge delivery.',review,a=>api(`/reviews/${encodeURIComponent(a.reviewId)}/feedback`));
  register('acknowledge_feedback','Explicitly acknowledge feedback after it has been delivered and considered.',{...review,submissionIds:z.array(z.string()),sessionId:z.string().optional()},a=>api(`/reviews/${encodeURIComponent(a.reviewId)}/ack`,{method:'POST',data:{submissionIds:a.submissionIds},sessionId:a.sessionId}));
  register('reply_to_thread','Reply to a submitted discussion as the authenticated agent.',{threadId:z.string(),body:z.string(),parentReplyId:z.string().optional()},a=>api(`/threads/${encodeURIComponent(a.threadId)}/replies`,{method:'POST',data:{body:a.body,parentReplyId:a.parentReplyId}}));
  register('resolve_thread','Resolve or reopen a thread only when owner policy permits agents.',{threadId:z.string(),resolved:z.boolean()},a=>api(`/threads/${encodeURIComponent(a.threadId)}/resolve`,{method:'POST',data:{resolved:a.resolved}}));
  register('set_reaction','Add or remove your reaction to a submitted thread or reply.',{threadId:z.string(),replyId:z.string().optional(),emoji:z.enum(['👍','👎','❤️','🎉','🚀','👀']),active:z.boolean()},a=>api(`/threads/${encodeURIComponent(a.threadId)}/reactions`,{method:'POST',data:a}));
  register('set_summary','Save a private walkthrough of what changed and where to focus. Pass the snapshotId you inspected to reject stale writes.',{...review,snapshotId:z.string().optional(),body:z.string()},a=>api(`/reviews/${encodeURIComponent(a.reviewId)}/summary`,{method:'PUT',data:{snapshotId:a.snapshotId,body:a.body}}),{readOnlyHint:false});
  register('add_note','Append an agent note to a review.',{...review,body:z.string()},a=>api(`/reviews/${encodeURIComponent(a.reviewId)}/notes`,{method:'POST',data:{body:a.body}}));
  register('request_review','Request human review of the current snapshot.',review,a=>api(`/reviews/${encodeURIComponent(a.reviewId)}/request-review`,{method:'POST',data:{}}));
  register('check_review','Check whether committed content has a current approval.',review,a=>api(`/reviews/${encodeURIComponent(a.reviewId)}/check`));
  register('add_comment','Draft an agent line, file or whole-review discussion on an exact immutable snapshot; line anchors are required only for line comments.',{...review,snapshotId:z.string(),subject:z.enum(['line','file','review']).optional(),fileKey:z.string().optional(),side:z.enum(['old','new']).optional(),line:z.number().int().positive().optional(),endLine:z.number().int().positive().optional(),body:z.string()},a=>api(`/reviews/${encodeURIComponent(a.reviewId)}/comments`,{method:'POST',data:a}));
  register('submit_review','Publish agent comments with a verdict. Approval requires owner permission.',{...review,snapshotId:z.string(),verdict:z.enum(['comment','request_changes','approve']),commentIds:z.array(z.string()).optional()},a=>api(`/reviews/${encodeURIComponent(a.reviewId)}/submit`,{method:'POST',data:a}));
  await server.connect(new StdioServerTransport());
}
