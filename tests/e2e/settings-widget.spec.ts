import {test, expect} from '@playwright/test';
import {createRequire} from 'node:module';
import {spawn} from 'node:child_process';
import {existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {delimiter, join, resolve} from 'node:path';

// Resolve the SDK from the workspace that owns the runtime dependency.
const cliRequire = createRequire(resolve('packages/cli/package.json'));
const {Client} = cliRequire('@modelcontextprotocol/sdk/client/index.js');
const {StdioClientTransport} = cliRequire('@modelcontextprotocol/sdk/client/stdio.js');

test('inbox, settings and review widgets call Preflight through a simulated MCP Apps host', async ({page}, info) => {
  const home = mkdtempSync(join(tmpdir(),'preflight-widget-e2e-'));
  const server = spawn('bun',['tests/e2e/bitbucket-server.fixture.ts', home], {stdio:'inherit'});
  const stopped = new Promise<void>(done => server.once('exit', () => done()));
  const client = new Client({name:'widget-browser-host',version:'1'});
  const calls: string[] = [];
  const messages: string[] = [];
  const messageOptions: unknown[] = [];
  const displayRequests: string[] = [];
  const opened: Record<string,unknown>[] = [];
  try {
    await expect.poll(() => existsSync(join(home,'port'))).toBe(true);
    const port = readFileSync(join(home,'port'),'utf8');
    const bin = join(home,'bin');
    mkdirSync(bin);
    if (process.platform !== 'win32') {
      // Verify the browser destination locally, discarding the credential immediately.
      writeFileSync(join(bin, process.platform === 'darwin' ? 'open' : 'xdg-open'),
        '#!/bin/sh\ncase "$1" in http://127.0.0.1:"$PREFLIGHT_PORT"/bootstrap#token=*\\&page=connections) exit 0;; *) exit 1;; esac\n', {mode:0o700});
    }
    const binary = process.env.PREFLIGHT_WIDGET_TEST_BINARY;
    await client.connect(new StdioClientTransport({command:binary || 'bun',args:binary ? ['mcp'] : ['packages/cli/src/index.ts','mcp'],env:{
      PREFLIGHT_PORT:port,PREFLIGHT_HOME:home,PATH:bin + delimiter + process.env.PATH,
    }}));
    await page.exposeFunction('callPreflight', (params: {name:string; arguments:Record<string,unknown>}) => {
      calls.push(params.name);
      if (params.name === 'show_review') opened.push(params.arguments);
      return client.callTool(params);
    });
    await page.exposeFunction('sendReview', (prompt: string, options?: unknown) => { messages.push(prompt); messageOptions.push(options); });
    await page.exposeFunction('setWidgetDisplay', (mode: string) => { displayRequests.push(mode); });
    const show = async (name:string, uri:string, args:Record<string,unknown>, fullscreen = false, messageMode?: 'draft' | 'denied') => {
      const result = await client.callTool({name, arguments:args});
      expect(result.isError).not.toBe(true);
      const resource = (await client.readResource({uri})).contents[0];
      await page.goto('about:blank');
      await page.evaluate(({html, result, fullscreen, messageMode}) => {
        const frame = document.createElement('iframe');
        frame.title = 'Preflight widget';
        frame.sandbox.add('allow-scripts');
        frame.style.cssText = fullscreen
          ? 'display:block;width:min(100%,960px);height:520px;border:0'
          : 'display:block;width:min(100%,580px);height:320px;border:0';
        window.addEventListener('message', async event => {
          if (event.source !== frame.contentWindow) return;
          const {method,id,params} = event.data;
          const send = (data:object) => frame.contentWindow!.postMessage({jsonrpc:'2.0', ...data}, '*');
          if (method === 'ui/initialize') send({id,result:{protocolVersion:'2026-01-26',
            ...(messageMode && {hostCapabilities:{experimental:{'openai/message':{}},message:{text:{}}}}),
            hostContext:{theme:'dark',displayMode:fullscreen ? 'fullscreen' : 'inline',availableDisplayModes:['inline','fullscreen']}}});
          if (method === 'ui/notifications/initialized') send({method:'ui/notifications/tool-result',params:result});
          if (method === 'ui/request-display-mode') {
            await (window as any).setWidgetDisplay(params.mode);
            frame.style.height = params.mode === 'fullscreen' ? '520px' : '320px';
            send({id,result:{mode:params.mode}});
            send({method:'ui/notifications/host-context-changed',params:{displayMode:params.mode}});
          }
          if (method === 'tools/call') {
            const result = await (window as any).callPreflight(params);
            send({id,result});
            if (params.name === 'list_line_discussions') send({method:'ui/notifications/tool-result',params:result});
          }
          if (method === 'ui/message') {
            if (messageMode === 'denied') send({id,error:{code:-32000,message:'Message sending denied'}});
            else {
              await (window as any).sendReview(params.content[0].text, params._meta?.['openai/message']);
              send({id,result:{}});
            }
          }
        });
        frame.srcdoc = html;
        document.body.append(frame);
      },{html:resource.text,result,fullscreen,messageMode});
      return page.frameLocator('iframe');
    };
    const inboxUri = 'ui://preflight/inbox.html';
    const empty = await show('show_inbox', inboxUri, {}, true);
    await expect(empty.getByRole('heading',{name:'Inbox',exact:true})).toBeVisible();
    await expect(empty.getByText('No saved reviews.')).toBeVisible();
    await expect(empty.getByRole('main')).toHaveCSS('height','520px');
    await empty.getByRole('button',{name:'Refresh'}).click();
    await expect.poll(() => calls.filter(name => name === 'show_inbox').length).toBe(1);
    await expect(empty.getByText('No saved reviews.')).toBeVisible();
    expect(opened).toEqual([]);
    expect(messages).toEqual([]);
    const settings = await show('show_settings','ui://preflight/settings.html',{});
    await expect(settings.getByText('Disconnected', {exact:true})).toBeVisible();
    await settings.getByLabel('Review focus').selectOption('correctness');
    await expect(settings.getByRole('status')).toHaveText('Review focus saved.');
    if (process.platform !== 'win32') {
      await settings.getByRole('button',{name:'Open connection settings'}).click();
      await expect(settings.getByRole('status')).toContainText('Finish in the browser');
      expect(calls).toContain('open_connection_settings');
    }
    const tokens = JSON.parse(readFileSync(join(home,'credentials.json'),'utf8'));
    const connection = await page.request.put('http://127.0.0.1:' + port + '/api/v1/connections/bitbucket', {
      headers:{cookie:'preflight_session=' + tokens.sessionToken},data:{email:'owner@example.test',token:'widget-fixture'},
    });
    expect(connection.ok()).toBe(true);
    await settings.getByRole('button',{name:'Refresh status'}).click();
    await expect(settings.getByText('Connected on this device', {exact:true})).toBeVisible();
    await expect(settings.getByLabel('Review focus')).toHaveValue('correctness');
    await settings.getByRole('main').screenshot({path:info.outputPath('settings-widget.png')});
    const review = await show('import_bitbucket_pr','ui://preflight/review.html',{url:'https://bitbucket.org/studio/desk/pull-requests/17'});
    await expect(review.getByRole('heading',{name:'Improve navigation'})).toBeVisible();
    const {reviews} = (await client.callTool({name:'show_inbox', arguments:{}})).structuredContent;
    expect(reviews).toHaveLength(1);
    const reviewUrl = 'http://127.0.0.1:' + port + '/api/v1/reviews/' + reviews[0].id;
    const ownerHeaders = {cookie:'preflight_session=' + tokens.sessionToken};
    const {snapshot} = await (await page.request.get(reviewUrl,{headers:ownerHeaders})).json();
    const anchor = {snapshotId:snapshot.id, fileKey:snapshot.files[0].key, subject:'line', side:'new', line:1};
    const privateDraft = 'Unsubmitted owner draft on this line';
    expect((await page.request.post(reviewUrl + '/comments',{
      headers:ownerHeaders,data:{...anchor, body:privateDraft},
    })).status()).toBe(201);
    await review.getByRole('button',{name:/Changes/}).click();
    await review.getByRole('button',{name:'app.ts', exact:true}).click();
    await expect(review.getByRole('region',{name:'Diff for app.ts'})).toContainText('+new');
    const question = 'Can we cover the new shortcut in a test?';
    const body = '**' + question + '**';
    const reply = 'verifyKeyboardNavigation()';
    const replyMarkdown = '    ' + reply;
    const followup = 'Thanks, that covers my concern.';
    await review.getByRole('region',{name:'Diff for app.ts'}).getByText('+new',{exact:true}).click();
    const inline = review.getByRole('region',{name:'Discussion on new line 1',exact:true});
    await expect(inline.getByText(privateDraft)).toHaveCount(0);
    const input = inline.getByRole('textbox',{name:'Line comment'});
    await input.fill(question);
    await input.evaluate(field => (field as HTMLTextAreaElement).select());
    await inline.getByRole('button',{name:'Bold',exact:true}).click();
    await expect(input).toHaveValue(body);
    await inline.getByRole('button',{name:'Preview',exact:true}).click();
    await expect(inline.locator('.pf-comment-preview strong')).toHaveText(question);
    await inline.getByRole('button',{name:'Post comment'}).click();
    await expect(inline.locator('.pf-message-body strong').filter({hasText:question})).toBeVisible();
    await expect(review.getByRole('heading',{name:'Improve navigation',exact:true})).toBeVisible();
    await review.getByRole('button',{name:'Overview'}).click();
    await review.getByRole('button',{name:/^(Add|Edit) summary$/}).click();
    const longSummary = '## Navigation update\n\n' + 'Review the toolbar. '.repeat(210) + '\n\n**Attention:** verify the shortcut.';
    await review.getByRole('textbox',{name:'Review summary'}).fill(longSummary);
    await review.getByRole('button',{name:'Preview'}).click();
    await expect(review.getByRole('heading',{name:'Navigation update'})).toBeVisible();
    await review.getByRole('button',{name:'Save summary'}).click();
    await expect(review.getByText('Summary saved.')).toBeVisible();
    await review.getByRole('button',{name:'Review this'}).click();
    await expect.poll(() => messages.length).toBe(1);
    expect(messages[0]).toContain('Prioritize behavioral regressions');
    expect(messages[0]).toContain('get_snapshot');
    expect(messages[0]).not.toContain('widget-fixture');
    expect(calls).toContain('set_review_focus');
    const inbox = await show('show_inbox', inboxUri, {}, true);
    const row = inbox.getByRole('button',{name:/Improve navigation.*studio\/desk.*Waiting on agent/});
    await expect(row).toBeVisible();
    expect(opened).toEqual([]);
    await inbox.getByRole('button',{name:'Collapse reviews for studio/desk'}).click();
    await expect(row).toBeHidden();
    await inbox.getByRole('button',{name:'Expand reviews for studio/desk'}).click();
    await row.click();
    await expect(inbox.getByRole('heading',{name:'Improve navigation'})).toBeFocused();
    expect(opened).toEqual([{reviewId:reviews[0].id}]);
    await expect(inbox.getByRole('heading',{name:'Navigation update'})).toBeVisible();
    await expect(inbox.locator('#summary-reader strong')).toHaveText('Attention:');
    await inbox.getByRole('button',{name:'Edit summary'}).click();
    await expect(inbox.getByRole('textbox',{name:'Review summary'})).toHaveValue(longSummary);
    await inbox.getByRole('button',{name:'Cancel'}).click();
    await inbox.getByRole('button',{name:/Changes/}).click();
    const filter = inbox.getByRole('searchbox',{name:'Filter changed files'});
    await filter.fill('missing');
    await expect(inbox.getByRole('button',{name:'app.ts',exact:true})).toHaveCount(0);
    await filter.fill('app');
    await inbox.getByRole('button',{name:'app.ts',exact:true}).click();
    await expect(inbox.getByRole('region',{name:'Diff for app.ts'})).toContainText('-old');
    await expect(inbox.getByRole('button',{name:'Review this'})).toBeVisible();
    await inbox.getByRole('main').screenshot({path:info.outputPath('sidebar-inbox.png')});
    await inbox.getByRole('button',{name:/^Discuss old line 1\b/}).click();
    const removedLine = inbox.getByRole('region',{name:'Discussion on old line 1',exact:true});
    await expect(removedLine.getByRole('textbox',{name:'Line comment'})).toBeVisible();
    await expect(removedLine.getByText(question)).toHaveCount(0);
    await inbox.getByRole('button',{name:/^Discuss new line 1.*1 thread/}).press('Enter');
    const discussion = inbox.getByRole('region',{name:'Discussion on new line 1',exact:true});
    await expect(discussion.locator('.pf-message-body strong').filter({hasText:question})).toBeVisible();
    await discussion.getByRole('button',{name:'Reply to Preflight app',exact:true}).click();
    await discussion.getByRole('textbox',{name:'Reply',exact:true}).fill(replyMarkdown);
    await discussion.getByRole('button',{name:'Preview',exact:true}).click();
    await expect(discussion.locator('.pf-comment-preview pre code')).toHaveText(reply);
    await discussion.getByRole('button',{name:'Post reply'}).click();
    const firstReply = discussion.locator('.pf-reply').filter({hasText:reply});
    await expect(firstReply.locator('pre code')).toHaveText(reply);
    await firstReply.getByRole('button',{name:'Reply to Preflight app',exact:true}).click();
    await discussion.getByRole('textbox',{name:'Reply',exact:true}).fill(followup);
    await discussion.getByRole('button',{name:'Post reply'}).click();
    await expect(discussion.getByText(followup,{exact:true})).toBeVisible();
    await expect(discussion.getByText(privateDraft)).toHaveCount(0);
    await discussion.screenshot({path:info.outputPath('inline-discussion.png')});
    const persisted = await (await page.request.get(reviewUrl,{headers:ownerHeaders})).json();
    expect(persisted.threads).toHaveLength(2);
    expect(persisted.threads).toContainEqual(expect.objectContaining({body:privateDraft,state:'draft',authorKind:'human'}));
    const thread = persisted.threads.find((item:{body:string}) => item.body === body);
    const actor = {authorKind:'agent',authorName:'Preflight app'};
    expect(thread).toMatchObject({...anchor,...actor,state:'submitted'});
    expect(thread.replies).toHaveLength(2);
    expect(thread.replies[0]).toMatchObject({...actor,body:replyMarkdown});
    expect(thread.replies[1]).toMatchObject({...actor,body:followup,parentReplyId:thread.replies[0].id});
    expect(persisted.submissions).toEqual([expect.objectContaining({verdict:'comment',commentIds:[thread.id]})]);
    expect(existsSync(join(home,'unexpected-provider-write'))).toBe(false);
    expect(messages).toHaveLength(1);
    await page.locator('iframe').evaluate(frame => {frame.style.width = '360px';});
    await expect(row).toBeHidden();
    await inbox.getByRole('button',{name:'Back to inbox'}).click();
    await expect(row).toBeFocused();
    await expect(inbox.getByRole('heading',{name:'Improve navigation'})).toBeHidden();
    expect(messages).toHaveLength(1);
    await row.click();
    await inbox.getByRole('button',{name:'Review this'}).click();
    await expect.poll(() => messages.length).toBe(2);
    expect(messages[1]).toBe(messages[0]);

    const oversized = await client.callTool({name:'post_line_comment', arguments:{
      reviewId:reviews[0].id, snapshotId:snapshot.id, fileKey:anchor.fileKey, side:'new', line:1,
      body:'Oversized finding '.repeat(450), operationId:'aaaa1111-1111-4111-8111-111111111111',
    }});
    expect(oversized.isError).not.toBe(true);
    const reviewUri = 'ui://preflight/review.html';
    const selected = {reviewId:reviews[0].id};
    const completed = await show('show_review', reviewUri, selected, false, 'draft');
    await expect(completed.getByRole('heading',{name:'Improve navigation'})).toBeVisible();
    await completed.getByRole('button',{name:'Expand',exact:true}).click();
    await expect(completed.getByRole('button',{name:'Exit full screen'})).toBeVisible();
    await expect(completed.getByRole('main')).toHaveCSS('height','520px');
    await completed.getByRole('button',{name:'Exit full screen'}).click();
    await completed.getByRole('button',{name:'Expand',exact:true}).click();
    await completed.getByRole('button',{name:'Done with review'}).click();
    await expect(completed.getByText('Findings added to your chat draft.')).toBeVisible();
    await expect(completed.getByRole('button',{name:'Expand',exact:true})).toBeVisible();
    expect(displayRequests).toEqual(['fullscreen','inline','fullscreen','inline']);
    expect(messages).toHaveLength(3);
    expect(messageOptions[2]).toEqual({target:'active',send:false});
    expect(messages[2]).toContain(snapshot.id);
    expect(messages[2]).toContain(body);
    expect(messages[2]).toContain(reply);
    expect(messages[2]).toContain(followup);
    expect(messages[2]).toContain('Reply 2 to reply 1');
    expect(messages[2]).not.toContain(privateDraft);
    expect(messages[2]).toContain('1 more submitted finding');
    expect(messages[2]).not.toContain('Oversized finding');
    expect(messages[2].length).toBeLessThanOrEqual(6200);
    const wrongSnapshot = await client.callTool({name:'get_review_completion', arguments:{...selected, snapshotId:'snap_missing'}});
    expect(wrongSnapshot.isError).toBe(true);

    const fallback = await show('show_review', reviewUri, selected, false, 'denied');
    await fallback.getByRole('button',{name:'Done with review'}).click();
    await expect(fallback.getByRole('textbox',{name:'Submitted findings'})).toHaveValue(messages[2]);
    await expect(fallback.getByRole('button',{name:'Copy findings'})).toBeVisible();
    await fallback.getByRole('button',{name:'Copy findings'}).click();
    await expect(fallback.getByText(/Findings (copied|selected)/)).toBeVisible();
    expect(messages).toHaveLength(3);
  } finally {
    await client.close();
    server.kill();
    await stopped;
    rmSync(home,{recursive:true,force:true});
  }
});
