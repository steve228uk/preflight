import {test,expect} from '@playwright/test';
import {mkdtempSync,mkdirSync,readFileSync,realpathSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {spawn,execFileSync,type ChildProcess} from 'node:child_process';
import {createRequire} from 'node:module';
let server:ChildProcess, dir:string,base:string,token:string,agentToken:string,review:any;
test.beforeAll(async()=>{
 dir=mkdtempSync(join(tmpdir(),'preflight-e2e-'));const repo=join(dir,'repo');
 execFileSync('git',['init','-b','main',repo]);const git=(...args:string[])=>execFileSync('git',['-C',repo,...args]);
 git('config','user.name','Review Tester');git('config','user.email','review@example.test');
 writeFileSync(join(repo,'greeting.ts'),'export const greeting = "Hello";\n');git('add','.');git('commit','-m','base');git('checkout','-b','feature/greeting');
 writeFileSync(join(repo,'greeting.ts'),'export const greeting = "Hello, Preflight";\n');git('commit','-am','update greeting');
 base='http://127.0.0.1:4859';server=spawn(resolve('dist/preflight'),['serve'],{env:{...process.env,PREFLIGHT_HOME:join(dir,'home'),PREFLIGHT_PORT:'4859'},stdio:'pipe'});
 for(let i=0;i<100;i++){try{if((await fetch(base+'/health')).ok)break;}catch{}await new Promise(r=>setTimeout(r,100));}
 const creds=JSON.parse(readFileSync(join(dir,'home','credentials.json'),'utf8'));token=creds.bootstrapToken;agentToken=creds.agentToken;
 const response=await fetch(base+'/api/v1/reviews',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+creds.agentToken},body:JSON.stringify({cwd:repo,baseRef:'main'})});if(!response.ok)throw Error(await response.text());review=await response.json();
});
test.afterAll(()=>{server?.kill();if(dir)rmSync(dir,{recursive:true,force:true});});
test('the desktop inbox scrolls to the window edge and restores its position when returning from a review', async ({page}, info) => {
 const reviews = Array.from({length: 42}, (_, index) => index === 28 ? review : {
   ...review, id: 'scroll-fixture-' + index, title: 'Scroll fixture ' + index, branch: 'fixture/' + index,
 });
 await page.route(base + '/api/v1/reviews', route => route.fulfill({json: reviews}));
 await page.addInitScript(() => Object.defineProperty(window, '__PREFLIGHT_DESKTOP__', {value: true}));
 await page.emulateMedia({colorScheme: 'dark'});
 await page.setViewportSize({width: 1280, height: 840});
 await page.goto(base+'/bootstrap#token='+token);
 const list = page.locator('.review-list');
 const bottomGap = () => list.evaluate(element => Math.abs(innerHeight - element.getBoundingClientRect().bottom));
 await expect(list.locator('.review-row')).toHaveCount(reviews.length);
 await page.screenshot({path:info.outputPath('desktop-inbox.png')});
 expect(await bottomGap()).toBeLessThanOrEqual(1);
 const last = list.locator('.review-row').last();
 await last.focus();
 await expect(last).toBeInViewport({ratio:1});
 await list.evaluate(element => { element.scrollTop = 0; });
 const row = list.locator('.review-row').nth(28);
 await row.scrollIntoViewIfNeeded();
 const before = await list.evaluate(element => element.scrollTop);
 expect(before).toBeGreaterThan(600);
 expect(await page.evaluate(() => {
   const workspace = document.querySelector<HTMLElement>('.workspace')!;
   window.scrollTo(0, 300);
   workspace.scrollTop = 300;
   return [window.scrollY, workspace.scrollTop, document.documentElement.scrollHeight - innerHeight];
 })).toEqual([0, 0, 0]);
 await row.click();
 await expect(page).toHaveURL(new RegExp('/reviews/' + review.id + '/overview$'));
 await page.getByRole('button', {name: 'Back', exact: true}).click();
 await expect(page).toHaveURL(base + '/reviews');
 await expect.poll(() => list.evaluate(element => element.scrollTop)).toBeCloseTo(before, 0);
 await page.setViewportSize({width: 640, height: 420});
 await expect.poll(bottomGap).toBeLessThanOrEqual(1);
 await last.focus();
 await expect(last).toBeInViewport({ratio:1});
});
test('switching reviews keeps expanded projects above the sidebar scroll position', async ({page}) => {
 const otherProject = join(dir, 'other-project');
 const other = {...review, id: 'scroll-other-review', title: 'Another review', repoIdentity: otherProject, repoPath: otherProject};
 const reviews = [
   review,
   ...Array.from({length:44}, (_, index) => ({...review, id:'sidebar-fixture-'+index, title:'Sidebar fixture '+index})),
   other,
 ];
 const fixtureHeaders = {Authorization:'Bearer '+agentToken};
 const [check, snapshots] = await Promise.all(['check', 'snapshots'].map(async endpoint => {
   const result = await page.request.get(base + '/api/v1/reviews/' + review.id + '/' + endpoint, {headers:fixtureHeaders});
   expect(result.ok()).toBe(true);
   return result.json();
 }));
 await page.route(base + '/api/v1/reviews', route => route.fulfill({json: reviews}));
 await page.route(base + '/api/v1/reviews/' + other.id, route => route.fulfill({json:other}));
 await page.route(base + '/api/v1/reviews/' + other.id + '/check', route => route.fulfill({json:check}));
 await page.route(base + '/api/v1/reviews/' + other.id + '/snapshots', route => route.fulfill({json:snapshots}));
 await page.goto(base+'/bootstrap#token='+token);
 await page.locator('.review-row').first().click();
 await expect(page).toHaveURL(new RegExp('/reviews/' + review.id + '/overview$'));
 const rail = page.locator('#review-navigation .desk-library-scroll');
 const firstProject = rail.getByRole('button', {name:'Collapse reviews for repo', exact:true});
 await expect(firstProject).toBeVisible();
 const secondProject = rail.getByRole('button', {name:'Expand reviews for other-project', exact:true});
 await secondProject.click();
 const row = rail.locator('.desk-project-reviews').getByRole('button', {name:/Another review/});
 await row.scrollIntoViewIfNeeded();
 const before = await rail.evaluate(element => element.scrollTop);
 expect(before).toBeGreaterThan(300);
 await row.click();
 await expect(page.getByRole('heading', {name:'Another review'})).toBeVisible();
 await expect(firstProject).toHaveAttribute('aria-expanded', 'true');
 await expect.poll(() => rail.evaluate(element => element.scrollTop)).toBeCloseTo(before, 0);
});
test('sorts sidebar projects, customises and reorders pins, and collapses the review queue', async ({page}) => {
 const projects = [
   {...review, lastActivity:'2026-01-02T12:00:00Z'},
   {...review, id:'sidebar-alpha', title:'Alpha review', repoIdentity:'/fixture/alpha', lastActivity:'2026-01-01T12:00:00Z'},
   {...review, id:'sidebar-zulu', title:'Zulu review', repoIdentity:'/fixture/zulu', lastActivity:'2026-01-03T12:00:00Z'},
 ];
 await page.route(base + '/api/v1/reviews', route => route.fulfill({json: projects}));
 await page.addInitScript(() => Object.defineProperty(window, '__PREFLIGHT_DESKTOP__', {value: true}));
 await page.goto(base+'/bootstrap#token='+token);
 await page.locator('.review-row').first().click();
 await expect(page).toHaveURL(new RegExp('/reviews/' + review.id + '/overview$'));
 const sidebar = page.getByRole('navigation', {name:'Review workspace'});
 const links = sidebar.locator('.desk-project-title');
 await expect(links).toHaveText(['zulu','repo','alpha']);
 const sort = sidebar.getByRole('combobox', {name:'Sort projects', exact:true});
 await sort.selectOption('name');
 await expect(links).toHaveText(['alpha','repo','zulu']);
 const pin = sidebar.getByRole('button', {name:'Pin project zulu', exact:true});
 await pin.click();
 await expect(pin).toHaveAttribute('aria-pressed', 'true');
 await expect(links).toHaveText(['zulu','alpha','repo']);
 await sidebar.getByRole('button', {name:'Pin project alpha', exact:true}).click();
 await expect(links).toHaveText(['zulu','alpha','repo']);
 const alpha = sidebar.getByRole('button', {name:'alpha', exact:true});
 const zulu = sidebar.getByRole('button', {name:'zulu', exact:true});
 await alpha.press('Alt+ArrowUp');
 await expect(links).toHaveText(['alpha','zulu','repo']);
 await zulu.dragTo(alpha, {targetPosition:{x:12, y:6}});
 await expect(links).toHaveText(['zulu','alpha','repo']);
 await sidebar.getByRole('button', {name:'Change icon for alpha', exact:true}).click();
 await page.getByRole('button', {name:'Rocket emoji', exact:true}).click();
 await expect(alpha).toContainText('🚀');
 const queue = sidebar.getByRole('region', {name:'Needs my review'});
 await queue.getByRole('button', {name:'Collapse needs my review', exact:true}).click();
 await expect(queue.getByRole('button', {name:'Expand needs my review', exact:true})).toHaveAttribute('aria-expanded', 'false');
 await expect(queue.getByRole('button', {name:/Zulu review/})).toHaveCount(0);
 await page.reload();
 await expect(sort).toHaveValue('name');
 await expect(pin).toHaveAttribute('aria-pressed', 'true');
 await expect(links).toHaveText(['zulu','alpha','repo']);
 await expect(alpha).toContainText('🚀');
 await queue.getByRole('button', {name:'Expand needs my review', exact:true}).click();
 await expect(queue.getByRole('button', {name:/Zulu review/})).toBeVisible();
});
test('groups linked worktrees and edits a Markdown review summary', async ({ page }, info) => {
 const worktree = join(dir, 'agent-worktree');
 execFileSync('git', ['-C', join(dir, 'repo'), 'worktree', 'add', '-b', 'feature/second-review', worktree, 'feature/greeting']);
 const added = await page.request.post(base + '/api/v1/reviews', {
   headers: { Authorization: 'Bearer ' + agentToken },
   data: { cwd: worktree, baseRef: 'main' },
 });
 expect(added.ok()).toBe(true);
 const second = await added.json();
 expect(second.repoPath).toBe(realpathSync(worktree));
 expect(second.repoIdentity).toBe(review.repoIdentity);

 await page.emulateMedia({ colorScheme: 'dark' });
 await page.goto(base + '/bootstrap#token=' + token);
 const projects = page.getByRole('combobox', { name: 'Project', exact: true });
 await expect(projects.getByRole('option')).toHaveText(['All reviews', 'repo']);
 await projects.selectOption({ label: 'repo' });
 const inbox = page.getByRole('main');
 await expect(inbox.getByRole('button', { name: /feature\/greeting/ })).toBeVisible();
 await inbox.getByRole('button', { name: /feature\/second-review/ }).click();
 await expect(page).toHaveURL(base + '/reviews/' + second.id + '/overview');
 await expect(page.getByRole('button', { name: /^Overview/ })).toHaveAttribute('aria-pressed', 'true');

 await page.getByRole('button', { name: 'Write summary', exact: true }).click();
 const editor = page.getByRole('textbox', { name: 'Review summary', exact: true });
 await expect(editor).toBeFocused();
 await editor.fill('Changes');
 await editor.press('ControlOrMeta+a');
 await page.locator('.review-summary').getByRole('button', { name: 'Bold', exact: true }).click();
 await expect(editor).toHaveValue('**Changes**');
 await expect(editor).toBeFocused();
 await expect.poll(() => editor.evaluate((field: HTMLTextAreaElement) =>
   [field.selectionStart, field.selectionEnd])).toEqual([2, 9]);
 const markdown = [
   '## Changes', '', '**Important** update to `greeting.ts`.', '',
   '- First change', '  - Nested detail', '', '| Check | Status |', '| --- | --- |', '| Tests | Passed |', '',
   '[Reference](https://example.com/) and [invalid](javascript:invalid).',
   '', '```ts', 'const ready = true;', '```',
 ].join('\n');
 await editor.fill(markdown);
 const previewButton = page.locator('.review-summary').getByRole('button', { name: 'Preview', exact: true });
 await previewButton.focus();
 await previewButton.press('Enter');
 const preview = page.getByRole('region', { name: 'Summary preview', exact: true });
 await expect(preview.getByRole('heading', { name: 'Changes' })).toBeVisible();
 await expect(preview.locator('strong')).toHaveText('Important');
 await expect(preview.locator('li li')).toHaveText('Nested detail');
 await expect(preview.getByRole('cell', { name: 'Passed' })).toBeVisible();
 await expect(preview.getByRole('link', { name: 'Reference' })).toHaveAttribute('href', 'https://example.com/');
 await expect(preview.getByRole('link', { name: 'invalid' })).toHaveCount(0);
 await expect(preview.locator('pre code')).toHaveText('const ready = true;');
 await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
 await page.screenshot({ path: info.outputPath('summary-preview-dark.png') });
 await page.locator('.review-summary').getByRole('button', { name: 'Write', exact: true }).click();
 await expect(editor).toHaveValue(markdown);
 await page.screenshot({ path: info.outputPath('summary-editor-desktop.png') });
 await page.getByRole('button', { name: 'Save summary', exact: true }).click();
 const edit = page.getByRole('button', { name: 'Edit summary', exact: true });
 await expect(edit).toBeFocused();
 await page.reload();
 const rendered = page.locator('.review-summary .summary-body');
 await expect(rendered.getByRole('heading', { name: 'Changes' })).toBeVisible();
 await page.setViewportSize({ width: 390, height: 844 });
 await expect(rendered.getByRole('table')).toBeVisible();
 await page.screenshot({ path: info.outputPath('summary-rendered-mobile.png') });
 await edit.click();
 await expect(editor).toHaveValue(markdown);
 await editor.fill('Discard this edit');
 await previewButton.click();
 await page.getByRole('button', { name: 'Cancel', exact: true }).click();
 await expect(edit).toBeFocused();
 await expect(rendered.getByRole('heading', { name: 'Changes' })).toBeVisible();

 await edit.click();
 await editor.fill(markdown + '\n\n**Review order:** 1 feature/greeting → 2 feature/second-review');
 await page.getByRole('button', { name: 'Save summary', exact: true }).click();
 const sequence = page.getByRole('navigation', { name: 'Suggested review order' });
 const previous = sequence.getByRole('button', { name: 'Previous review', exact: true });
 const next = sequence.getByRole('button', { name: 'Next review', exact: true });
 await expect(sequence).toContainText('Review 2 of 2');
 await expect(next).toBeDisabled();
 await previous.click();
 await expect(page).toHaveURL(base + '/reviews/' + review.id + '/overview');
 await expect(sequence).toContainText('Review 1 of 2');
 await expect(previous).toBeDisabled();
 await page.getByRole('button', { name: /^Changes/ }).click();
 await next.click();
 await expect(page).toHaveURL(base + '/reviews/' + second.id + '/overview');
 await expect(sequence).toContainText('Review 2 of 2');
 await sequence.screenshot({ path: info.outputPath('review-sequence-mobile.png') });

 const tabs = page.getByRole('navigation', { name: 'Review sections' });
 await expect(tabs.getByRole('button')).toHaveText([/^Overview/, /^Changes/, 'Discussion']);
 const advance = page.getByRole('button', { name: 'Submit and go to next review', exact: true });
 await expect(advance).toHaveCount(0);
 await edit.click();
 await editor.fill(markdown + '\n\n**Review order:** 1 feature/second-review → 2 feature/greeting');
 await page.getByRole('button', { name: 'Save summary', exact: true }).click();
 await expect(sequence).toContainText('Review 1 of 2');
 await page.getByRole('textbox', { name: 'Review comment', exact: true }).fill('Please verify the greeting.');
 await page.getByRole('button', { name: 'Add comment', exact: true }).click();
 await page.getByLabel('Review verdict').selectOption('request_changes');
 await expect(advance).toBeEnabled();
 await page.locator('.submit-bar').screenshot({ path: info.outputPath('submit-and-next-mobile.png') });
 await page.route('**/api/v1/reviews/' + second.id + '/submit',
   route => route.fulfill({ status: 409, json: { error: 'Fixture submission rejected' } }), { times: 1 });
 await advance.click();
 await expect(page.getByRole('alert')).toContainText('Fixture submission rejected');
 await expect(page).toHaveURL(base + '/reviews/' + second.id + '/overview');
 await advance.click();
 await expect(page).toHaveURL(base + '/reviews/' + review.id + '/overview');
 await expect(sequence).toContainText('Review 2 of 2');
 await expect(advance).toHaveCount(0);
 const saved = await page.request.get(base + '/api/v1/reviews/' + second.id, {
   headers: { Authorization: 'Bearer ' + agentToken },
 }).then(response => response.json());
 expect(saved.submissions).toHaveLength(1);
 expect(saved.submissions[0].verdict).toBe('request_changes');
 expect(saved.threads).toEqual([expect.objectContaining({ body: 'Please verify the greeting.', state: 'submitted' })]);

 await page.getByRole('navigation', {name:'Review workspace'}).getByRole('button', {name:'Settings', exact:true}).click();
 const order = page.getByRole('combobox', {name:'Review navigation order'});
 await expect(order).toHaveValue('saved-first');
 await order.selectOption('inbox');
 await page.reload();
 await expect(order).toHaveValue('inbox');
 await page.goto(base + '/reviews/' + review.id + '/overview');
 const inboxOrder = page.getByRole('navigation', {name:'Inbox review order'});
 await expect(inboxOrder.getByRole('button', {name:'Next review', exact:true})).toHaveAttribute('title', second.branch);
 await expect(sequence).toHaveCount(0);
});

test('navigates the inbox when the saved order is invalid and defaults to Request changes', async ({page}, info) => {
 const repo = join(dir, 'inbox-order');
 execFileSync('git', ['init', '-q', '-b', 'main', repo]);
 execFileSync('git', ['-C', repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '--allow-empty', '-qm', 'base']);
 const headers = { Authorization: 'Bearer ' + agentToken };
 const registered = [];
 for (const label of ['one', 'two', 'three']) {
   const path = join(dir, 'inbox-' + label);
   const branch = 'queue/' + label;
   execFileSync('git', ['-C', repo, 'worktree', 'add', '-qb', branch, path, 'main']);
   writeFileSync(join(path, 'change.ts'), `export const value = '${label}';\n`);
   const response = await page.request.post(base + '/api/v1/reviews', {headers, data:{cwd:path, baseRef:'main', scope:'working'}});
   expect(response.ok()).toBe(true);
   registered.push(await response.json());
 }
 const invalid = await page.request.put(base + '/api/v1/reviews/' + registered[0].id + '/summary', {
   headers, data:{body:'**Review order:** 0 queue/one → 1 queue/two'},
 });
 expect(invalid.ok()).toBe(true);

 await page.goto(base + '/bootstrap#token=' + token);
 const workspace = page.getByRole('navigation', {name:'Review workspace'});
 await workspace.getByRole('button', {name:'Settings', exact:true}).click();
 const defaultVerdict = page.getByRole('combobox', {name:'Default review verdict'});
 await expect(defaultVerdict).toHaveValue('comment');
 await defaultVerdict.selectOption('request_changes');
 await page.reload();
 await expect(defaultVerdict).toHaveValue('request_changes');
 await page.setViewportSize({width:390,height:844});
 await page.getByRole('region', {name:'Review preferences'}).screenshot({path:info.outputPath('review-preferences-mobile.png')});
 await page.setViewportSize({width:1440,height:1000});
 await workspace.getByRole('button', {name:'Inbox', exact:true}).click();
 await page.getByRole('combobox', {name:'Project', exact:true}).selectOption({label:'inbox-order'});
 await page.getByRole('group', {name:'Inbox filter'}).getByRole('button', {name:/Needs my review/}).click();
 const rows = page.locator('main .review-row');
 await expect(rows).toHaveCount(3);
 const [first, second, third] = (await rows.locator('strong').allTextContents()).map(title =>
   registered.find(entry => entry.title === title)!);
 await rows.first().click();
 const sequence = page.getByRole('navigation', {name:'Inbox review order'});
 const next = sequence.getByRole('button', {name:'Next review', exact:true});
 const previous = sequence.getByRole('button', {name:'Previous review', exact:true});
 const submitNext = page.getByRole('button', {name:'Submit and go to next review', exact:true});
 const verdict = page.getByLabel('Review verdict');
 await expect(verdict).toHaveValue('request_changes');
 await expect(next).toHaveAttribute('title', second.branch);
 await next.click();
 await expect(page).toHaveURL(base + '/reviews/' + second.id + '/overview');
 await previous.click();
 await expect(page).toHaveURL(base + '/reviews/' + first.id + '/overview');
 await expect(verdict).toHaveValue('request_changes');
 await page.setViewportSize({width:390,height:844});
 await expect(submitNext).toBeInViewport();
 await page.locator('.submit-bar').screenshot({path:info.outputPath('inbox-next-mobile.png')});
 await page.reload();
 await expect(next).toHaveAttribute('title', second.branch);
 await page.getByRole('button', {name:'Submit review', exact:true}).click();
 await expect(page.getByRole('status').filter({hasText:'Changes requested'})).toBeVisible();
 await expect(next).toHaveAttribute('title', second.branch);
 await next.click();
 await expect(page).toHaveURL(base + '/reviews/' + second.id + '/overview');
 await expect(verdict).toHaveValue('request_changes');
 await verdict.selectOption('comment');
 await submitNext.click();
 await expect(page).toHaveURL(base + '/reviews/' + third.id + '/overview');
 await expect(verdict).toHaveValue('request_changes');
 await expect(next).toBeDisabled();
 await expect(submitNext).toHaveCount(0);

 for (const [review, expected] of [[first, 'request_changes'], [second, 'comment']] as const) {
   const submitted = await page.request.get(base + '/api/v1/reviews/' + review.id, {headers}).then(result => result.json());
   expect(submitted.submissions.map(submission => submission.verdict)).toEqual([expected]);
 }
});

test('review drafts, submit, reply and resolve in both themes',async({page}, info)=>{
 const errors:string[]=[];page.on('pageerror',e=>errors.push(e.message));
 await page.goto(base+'/bootstrap#token='+token);await page.waitForURL(base+'/reviews');
 await page.goto(base+'/?review='+review.id+'&fixture=history');
 const reviewUrl=base+'/reviews/'+review.id;
 await expect(page).toHaveURL(reviewUrl+'/overview?fixture=history');
 await expect(page.getByRole('textbox',{name:'Review comment',exact:true})).toBeVisible();
 await expect(page.getByRole('button',{name:'Back to inbox',exact:true})).toHaveCount(0);
 await page.getByTitle('Change base and scope').click();
 const compare = page.getByRole('dialog', {name:'Compare changes'});
 const scope = compare.getByLabel('Include');
 await expect(scope).toHaveValue('committed');
 await scope.selectOption('working');
 await expect(scope).toHaveValue('working');
 await compare.screenshot({path:info.outputPath('compare-changes.png')});
 await compare.getByRole('button',{name:'Cancel',exact:true}).click();
 await page.getByRole('button',{name:/^Changes/}).click();
 await expect(page).toHaveURL(reviewUrl+'/changes?fixture=history');
 await page.reload();
 await expect(page.getByRole('button',{name:'Unified',exact:true})).toBeVisible();
 await page.goBack();
 await expect(page).toHaveURL(reviewUrl+'/overview?fixture=history');
 await expect(page.getByRole('textbox',{name:'Review comment',exact:true})).toBeVisible();
 await page.goForward();
 await expect(page.getByRole('heading',{name:'feature/greeting'})).toBeVisible();
 const brandImage=page.locator('.brand-mark img');
 await expect(brandImage).toBeVisible();
 await expect.poll(()=>brandImage.evaluate((image:HTMLImageElement)=>image.complete&&image.naturalWidth>0)).toBe(true);
 await expect(brandImage).toHaveAttribute('src','/brand/preflight-icon.svg');
 const brandResponse=await page.request.get(base+'/brand/preflight-icon.svg');
 expect(brandResponse.headers()['content-type']).toContain('image/svg+xml');
 expect(await brandResponse.body()).toEqual(readFileSync(resolve('packages/web/public/brand/preflight-icon.svg')));
 const touchIcon=await page.request.get(base+'/brand/apple-touch-icon.png');
 expect(touchIcon.headers()['content-type']).toBe('image/png');
 expect(await touchIcon.body()).toEqual(readFileSync(resolve('packages/web/public/brand/apple-touch-icon.png')));
 const filesGlyph=page.getByRole('button',{name:'Files',exact:true}).locator('use');
 await expect.poll(()=>filesGlyph.evaluate(el=>(el as unknown as SVGUseElement).getBBox().width)).toBeGreaterThan(0);
 await expect(page.getByText('Hello, Preflight',{exact:false}).first()).toBeVisible();
 await page.getByRole('button',{name:'Unified',exact:true}).click();
 await expect(page.getByRole('group',{name:'Diff layout'}).getByRole('button',{name:'Unified',exact:true})).toHaveAttribute('aria-pressed','true');
 await page.getByRole('group',{name:'Diff layout'}).screenshot({path:info.outputPath('diff-layout.png')});
 const setTheme = async (theme: 'light' | 'dark') => {
   await page.getByRole('navigation', {name:'Review workspace'}).getByRole('button', {name:'Settings', exact:true}).click();
   await page.getByRole('combobox', {name:/^Theme\b/}).selectOption(theme);
   await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
   await page.goBack();
   await expect(page).toHaveURL(reviewUrl+'/changes?fixture=history');
 };
 await setTheme('light');
 await page.screenshot({path:'test-results/review-light.png',fullPage:true,animations:'disabled'});
 await setTheme('dark');
 await page.evaluate(()=>new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
 await expect.poll(()=>page.locator('[data-line-number-content]').last().evaluate(el=>getComputedStyle((el.getRootNode() as ShadowRoot).querySelector('pre')||el).colorScheme)).toBe('dark');
 await expect.poll(() => page.locator('.diff-scroll [data-line]').last().evaluate(row =>
   new Set(Array.from(row.querySelectorAll('span'), token => getComputedStyle(token).color)).size,
 )).toBeGreaterThan(1);
 await page.screenshot({path:'test-results/review-dark.png',fullPage:true,animations:'disabled'});
 await page.locator('[data-line-number-content]').last().click();
 const inline = page.locator('form.comment-composer');
 const input = inline.getByRole('textbox', {name:'Inline comment', exact:true});
 await input.fill('greeting');
 await input.press('ControlOrMeta+a');
 await inline.getByRole('button', {name:'Inline code', exact:true}).click();
 await expect(input).toBeFocused();
 await expect(input).toHaveValue('`greeting`');
 const markdown = '    const next = greeting;\n\nPlease explain the `greeting` change.\n\n[Reference](https://example.com/) [Unsafe](javascript:invalid) ![Image label](https://example.com/image.png)';
 await input.fill(markdown);
 await inline.getByRole('button', {name:'Preview', exact:true}).click();
 const preview = inline.getByRole('region', {name:'Inline comment preview'});
 await expect(input).toBeHidden();
 await expect(preview.locator('pre code')).toHaveText('const next = greeting;');
 await expect(preview.locator('p code')).toHaveText('greeting');
 await expect(preview.getByRole('link', {name:'Reference'})).toHaveAttribute('href', 'https://example.com/');
 await expect(preview.getByRole('link', {name:'Unsafe'})).toHaveCount(0);
 await expect(preview.getByRole('img')).toHaveCount(0);
 await expect(preview.getByRole('link', {name:'Image label'})).toBeVisible();
 await inline.screenshot({path:info.outputPath('inline-comment-preview-dark.png')});
 await inline.getByRole('button', {name:'Preview', exact:true}).press('Escape');
 await expect(inline).toHaveCount(0);
 await expect(page.getByRole('region', {name:'Changed file diffs'})).toBeFocused();
 await page.locator('[data-line-number-content]').last().click();
 await expect(input).toHaveValue(markdown);
 await expect(input).toBeFocused();
 await inline.screenshot({path:info.outputPath('inline-comment-editor-dark.png')});
 await input.focus();
 const addComment = page.getByRole('button',{name:'Add comment',exact:true});
 const submitReview = page.getByRole('button',{name:'Submit review',exact:true});
 await page.keyboard.down('Meta');
 await expect(addComment.locator('kbd')).toBeVisible();
 await expect(submitReview.locator('kbd')).toBeHidden();
 await page.keyboard.press('Enter');
 await page.keyboard.up('Meta');
 await expect(page.getByText('1 draft comment',{exact:true})).toBeVisible();
 await expect(page.locator('.line-annotation .thread-card pre code')).toHaveText('const next = greeting;');
 await expect(page.locator('.line-annotation .thread-card p code')).toHaveText('greeting');
 await page.getByLabel('Review verdict').selectOption('request_changes');await page.getByRole('button',{name:'Submit review',exact:true}).click();
 await expect(page.getByText('Changes requested',{exact:true}).first()).toBeVisible();
 await page.getByRole('button',{name:/Overview/}).click();
 await expect(page.locator('.overview-thread .summary-body p code')).toHaveText('greeting');
 await page.getByRole('button',{name:'Reply',exact:true}).first().click();
 await page.getByRole('textbox',{name:'Reply to comment'}).fill('The new greeting makes the **product** explicit.');
 await page.getByRole('button',{name:'Add reply',exact:true}).click();
 await expect(page.locator('.thread-reply .summary-body strong')).toHaveText('product');
 await page.getByRole('button',{name:'Resolve',exact:true}).first().click();
 await expect(page.getByText('Resolved',{exact:true}).first()).toBeVisible();
 await page.getByRole('button', {name:'Review notes and discussion', exact:true}).click();
 const notes = page.locator('.notes-panel');
 await notes.getByRole('textbox', {name:'New review note'}).fill('**Follow up** on keyboard navigation.');
 await notes.getByRole('button', {name:'Add note', exact:true}).click();
 await expect(notes.locator('.note .summary-body strong')).toHaveText('Follow up');
 expect(errors).toEqual([]);
});
test('highlights dragged line numbers and retains the exact side and range on comments', async ({page}, info) => {
 const repo = join(dir, 'comment-range');
 execFileSync('git', ['init', '-q', '-b', 'main', repo]);
 const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args]);
 git('config', 'user.name', 'Fixture');
 git('config', 'user.email', 'fixture@example.test');
 const write = (mode: string) => writeFileSync(join(repo, 'range.ts'),
   Array.from({length:10}, (_, index) => `export const value${index} = "${mode} ${index}";`).join('\n') + '\n');
 write('before');
 git('add', '.');
 git('commit', '-qm', 'base');
 git('switch', '-qc', 'feature/range');
 write('after');
 const response = await page.request.post(base + '/api/v1/reviews', {
   headers:{Authorization:'Bearer ' + agentToken}, data:{cwd:repo, baseRef:'main', scope:'working'},
 });
 expect(response.ok()).toBe(true);
 const saved = await response.json();
 await page.goto(base + '/bootstrap#token=' + token + '&review=' + saved.id);
 await page.getByRole('button', {name:/^Changes/}).click();
 const diff = page.getByRole('region', {name:'Changed file diffs'});
 const gutter = (side: string, line: number) => diff.locator(`[data-${side}] [data-column-number="${line}"] [data-line-number-content]`);
 const selected = (side: string) => diff.locator(`[data-${side}] [data-line][data-selected-line]`);
 const draft = diff.locator('form.comment-composer');
 const dragRange = async (side: string, from: number, to: number) => {
   const start = await gutter(side, from).boundingBox();
   const end = await gutter(side, to).boundingBox();
   if (!start || !end) throw new Error('Missing diff gutter rows');
   await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
   await page.mouse.down();
   await page.mouse.move(end.x + end.width / 2, end.y + end.height / 2, {steps:8});
 };
 await expect(gutter('additions', 7)).toBeVisible();
 await dragRange('additions', 7, 4);
 await expect(selected('additions')).toHaveCount(4);
 await expect(selected('deletions')).toHaveCount(0);
 await expect(diff.locator('[data-additions] [data-column-number="4"][data-selected-line]')).toHaveCSS('box-shadow', /inset/);
 await expect(draft).toHaveCount(0);
 await page.screenshot({path:info.outputPath('line-range-drag.png')});
 await page.mouse.up();
 await expect(draft.getByText('Lines 4–7 · After', {exact:true})).toBeVisible();
 await expect(draft.locator('.comment-line-path')).toHaveText('range.ts');
 await expect(selected('additions')).toHaveCount(4);
 const field = draft.getByRole('textbox', {name:'Inline comment', exact:true});
 await field.fill('Feedback on the new range');
 await field.press('Escape');
 await expect(draft).toHaveCount(0);
 await expect(selected('additions')).toHaveCount(0);
 await gutter('deletions', 7).click();
 await expect(field).toHaveValue('');
 await field.fill('Only on the before side');
 await field.press('Escape');
 await expect(draft).toHaveCount(0);
 await gutter('additions', 7).click();
 await expect(field).toHaveValue('');
 await field.press('Escape');
 await dragRange('additions', 7, 4);
 await page.mouse.up();
 await expect(field).toHaveValue('Feedback on the new range');
 await draft.getByRole('button', {name:'Add comment', exact:true}).click();
 await expect(draft).toHaveCount(0);
 await gutter('deletions', 7).click();
 await expect(field).toHaveValue('Only on the before side');
 await draft.getByRole('button', {name:'Cancel comment', exact:true}).click();
 await gutter('deletions', 7).click();
 await expect(field).toHaveValue('');
 await field.press('Escape');
 await expect(diff.locator('.thread-card').getByText('Lines 4–7 · After', {exact:true})).toBeVisible();

 await page.emulateMedia({colorScheme:'dark'});
 await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
 await dragRange('deletions', 2, 4);
 await expect(selected('deletions')).toHaveCount(3);
 await expect(selected('additions')).toHaveCount(0);
 await page.mouse.up();
 await expect(draft.getByText('Lines 2–4 · Before', {exact:true})).toBeVisible();
 await draft.getByRole('textbox', {name:'Inline comment', exact:true}).fill('Feedback on the original range');
 await draft.getByRole('button', {name:'Add comment', exact:true}).click();
 await expect(diff.locator('.thread-card').getByText('Lines 2–4 · Before', {exact:true})).toBeVisible();
 await diff.locator('[data-additions] [data-line="1"]').click();
 await expect(draft.getByText('Line 1 · After', {exact:true})).toBeVisible();
 await draft.getByRole('button', {name:'Cancel comment', exact:true}).click();
 const detail = await page.request.get(base + '/api/v1/reviews/' + saved.id).then(result => result.json());
 expect(detail.threads).toEqual([
   expect.objectContaining({line:4, endLine:7, side:'new', body:'Feedback on the new range'}),
   expect.objectContaining({line:2, endLine:4, side:'old', body:'Feedback on the original range'}),
 ]);

 const reviewedFile = page.getByLabel('Changed files', {exact:true}).getByTitle('range.ts', {exact:true});
 await expect(reviewedFile.locator('.tree-comment-count')).toHaveText(/2/);
 await expect(reviewedFile).toHaveAccessibleName(/2 comments/);
 await page.getByRole('button', {name:'Jump to discussion', exact:true}).click();
 const added = page.locator('.overview-thread').filter({hasText:'Feedback on the new range'});
 const removed = page.locator('.overview-thread').filter({hasText:'Feedback on the original range'});
 await expect(added.getByRole('region', {name:'Commented lines'}).locator('code')).toHaveText(
   [3, 4, 5, 6].map(index => `export const value${index} = "after ${index}";`));
 await expect(removed.getByRole('region', {name:'Commented lines'}).locator('code')).toHaveText(
   [1, 2, 3].map(index => `export const value${index} = "before ${index}";`));
 await added.screenshot({path:info.outputPath('discussion-context.png')});
 await added.getByRole('button', {name:/Jump to diff/}).click();
 const focused = diff.locator('.thread-card').filter({hasText:'Feedback on the new range'});
 await expect(focused).toBeFocused();
 await expect(focused).toBeInViewport();
 await page.keyboard.press('Control+f');
 const find = page.getByRole('searchbox', {name:'Find in changes', exact:true});
 await find.fill('before 8');
 await expect(diff.locator('[data-deletions] [data-find-match]')).toHaveText('export const value8 = "before 8";');
 await find.press('Escape');
});

test('persists review defaults, jumps to discussion and shows the focused shortcut', async ({page}, info) => {
 const worktree = join(dir, 'preferences-worktree');
 execFileSync('git', ['-C', join(dir, 'repo'), 'worktree', 'add', '-qb', 'feature/preferences', worktree, 'feature/greeting']);
 const response = await page.request.post(base + '/api/v1/reviews', {
   headers:{Authorization:'Bearer ' + agentToken}, data:{cwd:worktree, baseRef:'main'},
 });
 expect(response.ok()).toBe(true);
 const second = await response.json();
 await page.goto(base + '/bootstrap#token=' + token);
 await expect.poll(() => page.workers().some(worker => worker.url().includes('worker-portable'))).toBe(true);
 const workspace = page.getByRole('navigation', {name:'Review workspace'});
 await workspace.getByRole('button', {name:'Settings', exact:true}).click();
 const startSection = page.getByRole('combobox', {name:'Open reviews in'});
 const defaultLayout = page.getByRole('combobox', {name:'Default diff layout'});
 await startSection.selectOption('changes');
 await defaultLayout.selectOption('unified');
 await page.reload();
 await expect(startSection).toHaveValue('changes');
 await expect(defaultLayout).toHaveValue('unified');
 const openFromInbox = async (id: string, title: string) => {
   await workspace.getByRole('button', {name:'Inbox', exact:true}).click();
   await page.locator('.review-row').filter({hasText:title}).click();
   await expect(page).toHaveURL(base + '/reviews/' + id + '/changes');
 };
 const split = page.getByRole('button', {name:'Split', exact:true});
 const unified = page.getByRole('button', {name:'Unified', exact:true});
 await openFromInbox(review.id, review.title);
 await expect(unified).toHaveAttribute('aria-pressed', 'true');
 await split.click();
 await openFromInbox(second.id, second.title);
 await expect(unified).toHaveAttribute('aria-pressed', 'true');
 await openFromInbox(review.id, review.title);
 await expect(split).toHaveAttribute('aria-pressed', 'true');
 await page.reload();
 await expect(split).toHaveAttribute('aria-pressed', 'true');

 const detailPath = '/api/v1/reviews/' + second.id;
 const detailRequest = (url: URL) => url.pathname === detailPath;
 const historyRequest = (url: URL) => url.pathname === detailPath + '/snapshots' && url.searchParams.get('metadata') === '1';
 let releaseDetail!: () => void;
 let releaseHistory!: () => void;
 const delayDetail = new Promise<void>(resolve => { releaseDetail = resolve; });
 const delayHistory = new Promise<void>(resolve => { releaseHistory = resolve; });
 await page.route(detailRequest, async route => { await delayDetail; await route.continue(); });
 await page.route(historyRequest, async route => { await delayHistory; await route.continue(); });
 try {
   await page.goto(base + '/reviews/' + second.id);
   await expect(page.getByText('Loading changed files…', {exact:true})).toBeVisible();
   releaseDetail();
   await expect(page.locator('.diff-scroll [data-line]').first()).toBeVisible();
 } finally {
   releaseDetail();
   releaseHistory();
 }
 await expect(page).toHaveURL(base + '/reviews/' + second.id + '/changes');
 const jump = page.getByRole('button', {name:'Jump to discussion'});
 const discussion = page.getByRole('heading', {name:'Discussion', exact:true});
 await jump.click();
 await expect(page).toHaveURL(base + '/reviews/' + second.id + '/overview');
 await expect(discussion).toBeFocused();
 await page.locator('.review-summary summary').click();
 await expect(page.locator('.review-summary')).not.toHaveAttribute('open', '');
 await jump.click();
 await expect(discussion).toBeFocused();

 const settings = page.getByRole('button', {name:'Review settings', exact:true});
 await expect(page.getByRole('heading', {name:'Agent permissions'})).toHaveCount(0);
 await settings.click();
 const dialog = page.getByRole('dialog', {name:'Review settings'});
 const approve = dialog.getByRole('checkbox', {name:'Approve this review'});
 await expect(approve).not.toBeChecked();
 await approve.click();
 await expect(approve).toBeChecked();
 await expect(approve).toBeEnabled();
 await page.keyboard.press('Escape');
 await expect(settings).toBeFocused();
 await settings.click();
 await expect(approve).toBeChecked();
 await dialog.getByRole('button', {name:'Close review settings'}).click();

 const composer = page.getByRole('textbox', {name:'Review comment'});
 const add = page.getByRole('button', {name:'Add comment', exact:true});
 const submit = page.getByRole('button', {name:'Submit review', exact:true});
 await composer.fill('Feedback from the keyboard');
 await page.keyboard.down('Meta');
 await expect(add.locator('kbd')).toBeVisible();
 await expect(add.locator('kbd')).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
 await expect(submit.locator('kbd')).toBeHidden();
 await page.screenshot({path:info.outputPath('discussion-shortcut.png')});
 await page.keyboard.up('Meta');
 await expect(add.locator('kbd')).toBeHidden();
 await composer.press('Meta+Enter');
 await expect(page.getByText('Feedback from the keyboard', {exact:true})).toBeVisible();
 await discussion.focus();
 await page.keyboard.down('Control');
 await expect(submit.locator('kbd')).toBeVisible();
 await expect(add.locator('kbd')).toBeHidden();
 await page.keyboard.press('Enter');
 await page.keyboard.up('Control');
 await expect(page.locator('.activity-row').getByText('Review submitted', {exact:true})).toBeVisible();
});
test('edits and deletes private discussion and summaries with confirmation and history', async ({page}, info) => {
 const worktree = join(dir, 'comment-worktree');
 execFileSync('git', ['-C', join(dir, 'repo'), 'worktree', 'add', '-qb', 'feature/comment-actions', worktree, 'feature/greeting']);
 const response = await page.request.post(base + '/api/v1/reviews', {
   headers:{Authorization:'Bearer ' + agentToken}, data:{cwd:worktree, baseRef:'main'},
 });
 expect(response.ok()).toBe(true);
 const saved = await response.json();
 await page.goto(base + '/bootstrap#token=' + token + '&review=' + saved.id);
 await page.getByRole('button', {name:'Write summary', exact:true}).click();
 await page.getByRole('textbox', {name:'Review summary', exact:true}).fill('Summary to remove');
 await page.getByRole('button', {name:'Save summary', exact:true}).click();
 await page.getByRole('button', {name:'Delete summary', exact:true}).click();
 const summaryDialog = page.getByRole('dialog', {name:'Delete summary?'});
 await summaryDialog.getByRole('button', {name:'Cancel', exact:true}).click();
 await expect(page.getByText('Summary to remove', {exact:true})).toBeVisible();
 await page.getByRole('button', {name:'Delete summary', exact:true}).click();
 await summaryDialog.getByRole('button', {name:'Delete summary', exact:true}).click();
 await expect(page.getByText('No summary yet.', {exact:true})).toBeVisible();

 const composer = page.getByRole('textbox', {name:'Review comment', exact:true});
 const addComment = page.getByRole('button', {name:'Add comment', exact:true});
 const card = page.locator('.overview-thread .thread-card').first();
 await composer.fill('Draft that will be deleted');
 await addComment.click();
 await card.getByRole('button', {name:'Delete comment', exact:true}).click();
 await page.getByRole('dialog', {name:'Delete comment?'}).getByRole('button', {name:'Delete comment', exact:true}).click();
 await expect(card).toHaveCount(0);
 await composer.fill('Initial draft');
 await addComment.click();
 await card.getByRole('button', {name:'Edit comment', exact:true}).click();
 await card.getByRole('textbox', {name:'Edit comment', exact:true}).fill('**Original submitted text**');
 await card.getByRole('button', {name:'Save changes', exact:true}).click();
 await expect(card.getByText('Original submitted text', {exact:true})).toBeVisible();
 await page.getByRole('button', {name:'Submit review', exact:true}).click();
 await card.getByRole('button', {name:'Edit comment', exact:true}).click();
 await card.getByRole('textbox', {name:'Edit comment', exact:true}).fill('`Updated submitted text`');
 await card.getByRole('button', {name:'Save changes', exact:true}).click();
 await expect(card.locator(':scope > .summary-body code')).toHaveText('Updated submitted text');
 await expect(card.getByText('Original submitted text', {exact:true})).toBeHidden();
 await card.getByText('Edit history', {exact:true}).click();
 await expect(card.locator('.comment-revisions .summary-body strong')).toHaveText('Original submitted text');
 await page.screenshot({path:info.outputPath('comment-history.png')});
 await card.getByRole('button', {name:'Reply', exact:true}).click();
 await card.getByRole('textbox', {name:'Reply to comment', exact:true}).fill('A submitted reply');
 await card.getByRole('button', {name:'Add reply', exact:true}).click();
 await card.getByRole('button', {name:'Edit reply', exact:true}).click();
 await card.getByRole('textbox', {name:'Edit reply', exact:true}).fill('Updated reply');
 await card.getByRole('button', {name:'Save changes', exact:true}).click();
 await expect(card.getByText('Updated reply', {exact:true}).first()).toBeVisible();
 await card.getByRole('button', {name:'Resolve', exact:true}).click();
 await expect(card.getByRole('button', {name:'Reopen', exact:true})).toBeVisible();
 await card.getByRole('button', {name:'Delete reply', exact:true}).click();
 await page.getByRole('dialog', {name:'Delete reply?'}).getByRole('button', {name:'Delete reply', exact:true}).click();
 await expect(card.getByText('Reply deleted.', {exact:true})).toBeVisible();
 await card.getByRole('button', {name:'Delete comment', exact:true}).click();
 await page.getByRole('dialog', {name:'Delete comment?'}).getByRole('button', {name:'Delete comment', exact:true}).click();
 await expect(card.getByText('Comment deleted.', {exact:true})).toBeVisible();
 await expect(card.getByText('Original submitted text', {exact:true})).toBeVisible();

 const observer = await page.context().newPage();
 await observer.goto(base + '/reviews/' + saved.id + '/overview');
 await expect(observer.getByRole('heading', {name:'feature/comment-actions', exact:true})).toBeVisible();
 await page.getByRole('button', {name:'Review settings', exact:true}).click();
 await page.getByRole('dialog', {name:'Review settings'}).getByRole('button', {name:'Delete review', exact:true}).click();
 const deleteDialog = page.getByRole('dialog', {name:'Delete review?'});
 await expect(deleteDialog.getByRole('button', {name:'Cancel', exact:true})).toBeFocused();
 await deleteDialog.getByRole('button', {name:'Delete review', exact:true}).click();
 await expect(page).toHaveURL(base + '/reviews');
 await expect(observer).toHaveURL(base + '/reviews');
 expect((await page.request.get(base + '/api/v1/reviews/' + saved.id)).status()).toBe(404);
 await observer.close();
});
test('groups tests in collapsed sections and lets file navigation reveal them', async ({page}, info) => {
 const repo = join(dir, 'grouped-test-files');
 execFileSync('git', ['init', '-q', '-b', 'main', repo]);
 execFileSync('git', ['-C', repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '--allow-empty', '-qm', 'base']);
 mkdirSync(join(repo, 'tests'));
 writeFileSync(join(repo, 'src.ts'), 'export const source = 1;\n');
 writeFileSync(join(repo, 'app.test.ts'), 'export const spec = 2;\n');
 writeFileSync(join(repo, 'tests', 'helper.ts'), 'export const helper = 3;\n');
 const response = await page.request.post(base + '/api/v1/reviews', {
   headers:{Authorization:'Bearer ' + agentToken}, data:{cwd:repo, baseRef:'main', scope:'working'},
 });
 expect(response.ok()).toBe(true);
 const saved = await response.json();
 await page.goto(base + '/bootstrap#token=' + token);
 await page.getByRole('navigation', {name:'Review workspace'}).getByRole('button', {name:'Settings', exact:true}).click();
 const preference = page.getByRole('checkbox', {name:'Group test files in a collapsed section'});
 await expect(preference).not.toBeChecked();
 await preference.check();
 await page.reload();
 await expect(preference).toBeChecked();
 await page.goto(base + '/reviews/' + saved.id + '/changes');

 const diff = page.getByRole('region', {name:'Changed file diffs'});
 const tests = diff.getByRole('button', {name:'Tests', exact:true});
 const tree = page.getByLabel('Changed files', {exact:true});
 const sidebarTests = tree.locator('.tree-test-group > summary');
 const spec = diff.locator('[data-diff-file="app.test.ts"]');
 await expect(tests).toHaveAttribute('aria-expanded', 'false');
 await expect(sidebarTests).toHaveAttribute('aria-expanded', 'false');
 await expect(spec).toHaveCount(0);
 await page.screenshot({path:info.outputPath('collapsed-tests.png')});
 await sidebarTests.click();
 await expect(tests).toHaveAttribute('aria-expanded', 'true');
 await expect(spec.locator('[data-line]').first()).toBeVisible();
 await tests.click();
 await expect(sidebarTests).toHaveAttribute('aria-expanded', 'false');
 await page.getByRole('button', {name:'Next file', exact:true}).click();
 await expect(tests).toHaveAttribute('aria-expanded', 'true');
 await expect(diff.locator('[data-diff-file="tests/helper.ts"] [data-line]').first()).toBeInViewport();
 await tests.click();
 const filter = page.getByRole('searchbox', {name:'Filter files'});
 await filter.fill('app.test');
 await expect(spec.locator('[data-line]').first()).toBeVisible();
 await expect(tests).toHaveCount(0);
 await filter.clear();
 await expect(tests).toHaveAttribute('aria-expanded', 'false');
});
test('file and review feedback reaches the agent with nested replies, reactions and explicit acknowledgment',async({page})=>{
 await page.goto(base+'/bootstrap#token='+token+'&review='+review.id);await expect(page).toHaveURL(base+'/reviews/'+review.id+'/overview');
 await page.getByRole('button',{name:/^Changes/}).click();
 await page.getByRole('button',{name:'Comment on file',exact:true}).click();
 await page.getByRole('textbox',{name:'File comment',exact:true}).fill('Consider the entire greeting module.');
 await page.getByRole('button',{name:'Add comment',exact:true}).click();
 await page.getByRole('button',{name:/Overview/}).click();
 await page.getByRole('textbox',{name:'Review comment',exact:true}).fill('Assess the overall change before shipping.');
 await page.getByRole('button',{name:'Add comment',exact:true}).click();
 const agentRequest=async(path:string,body?:unknown)=>{
   const response=await fetch(base+'/api/v1'+path,{method:body===undefined?'GET':'POST',headers:{Authorization:'Bearer '+agentToken,'Content-Type':'application/json','X-Preflight-Agent':'E2E agent','X-Preflight-Session':'e2e-session'},body:body===undefined?undefined:JSON.stringify(body)});
   expect(response.ok).toBe(true);return response.json();
 };
 const before=await agentRequest('/reviews/'+review.id+'/feedback');
 expect(before.threads.some((thread:any)=>thread.body==='Consider the entire greeting module.')).toBe(false);
 await page.getByLabel('Review verdict').selectOption('request_changes');
 await page.getByRole('button',{name:'Submit review',exact:true}).click();
 await expect(page.getByText('Ready for agent',{exact:true}).first()).toBeVisible();
 const fileThread=page.locator('.thread-card').filter({has:page.getByText('Consider the entire greeting module.',{exact:true})});
 await fileThread.getByRole('button',{name:'Reply',exact:true}).click();
 await fileThread.getByRole('textbox',{name:'Reply to comment',exact:true}).fill('The file has one exported greeting.');
 await fileThread.getByRole('button',{name:'Add reply',exact:true}).click();
 await fileThread.locator('.thread-reply').getByRole('button',{name:/Reply to /}).click();
 await fileThread.getByRole('textbox',{name:'Reply to comment',exact:true}).fill('Agreed, keep that export stable.');
 await fileThread.getByRole('button',{name:'Add reply',exact:true}).click();
 const rootReactions=fileThread.locator('.reaction-bar').first();
 await rootReactions.getByRole('button',{name:'Add reaction',exact:true}).click();
 await page.getByRole('dialog',{name:'Choose reaction',exact:true}).getByRole('button',{name:'Add thumbs up reaction',exact:true}).click();
 await expect(rootReactions.getByRole('button',{name:'Remove thumbs up reaction, 1',exact:true})).toBeVisible();
 const feedback=await agentRequest('/reviews/'+review.id+'/feedback');
 const file=feedback.threads.find((thread:any)=>thread.subject==='file');
 expect(file.replies[1].parentReplyId).toBe(file.replies[0].id);
 expect(file.reactions[0].emoji).toBe('👍');
 expect(feedback.threads.some((thread:any)=>thread.subject==='review'&&thread.body==='Assess the overall change before shipping.')).toBe(true);
 const latest=feedback.submissions.at(-1);
 await agentRequest('/reviews/'+review.id+'/ack',{submissionIds:[latest.id]});
 await page.reload();await page.getByRole('button',{name:/Overview/}).click();
 await expect(page.getByText('Acknowledged by E2E agent',{exact:true}).first()).toBeVisible();
 await expect(page.getByText(/e2e-session/).first()).toBeVisible();
});
test('large review remains usable with many annotations',async({page}, info)=>{
 const repo=join(dir,'large');execFileSync('git',['init','-b','main',repo]);const git=(...args:string[])=>execFileSync('git',['-C',repo,...args]);git('config','user.name','Review Tester');git('config','user.email','review@example.test');
 for(let f=0;f<40;f++)writeFileSync(join(repo,`module-${f}.ts`),Array.from({length:65},(_,i)=>`export const item${i} = ${i};`).join('\n')+'\n');git('add','.');git('commit','-m','base');git('checkout','-b','feature/large');
 for(let f=0;f<40;f++)writeFileSync(join(repo,`module-${f}.ts`),Array.from({length:65},(_,i)=>`export const item${i} = ${i+1};`).join('\n')+'\n');git('commit','-am','large diff');
 await page.goto(base+'/bootstrap#token='+token);await page.waitForURL(base+'/reviews');
 const created=await page.evaluate(async cwd=>{const r=await fetch('/api/v1/reviews',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({cwd,baseRef:'main'})});if(!r.ok)throw Error(await r.text());return r.json();},repo);
 await page.evaluate(async review=>{for(let i=0;i<30;i++){const r=await fetch('/api/v1/reviews/'+review.id+'/comments',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({snapshotId:review.snapshot.id,fileKey:review.snapshot.files[0].key,side:'new',line:i+1,body:'Review annotation '+i})});if(!r.ok)throw Error(await r.text());}},created);
 await page.goto(base+'/reviews/'+created.id+'/changes');await expect(page.getByRole('heading',{name:'feature/large'})).toBeVisible();await expect(page.getByText('30 draft comments',{exact:true})).toBeVisible();await page.getByRole('button',{name:'Unified',exact:true}).click();await page.getByRole('button',{name:'Split',exact:true}).click();await page.getByRole('button',{name:'Next file',exact:true}).click();await expect(page.getByTitle('module-1.ts',{exact:true}).first()).toBeVisible();
 await expect(page.locator('.diff-scroll .diff-file')).toHaveCount(40);
 expect(await page.locator('.diff-scroll diffs-container').count()).toBeLessThan(40);
 const diff = page.locator('.diff-file[data-diff-file="module-1.ts"]');
 const line = (number: number) => diff.locator(`[data-additions] [data-column-number="${number}"] [data-line-number-content]`);
 const code = diff.locator('[data-additions] [data-line="2"]');
 await expect(code.locator('span').first()).toBeVisible();
 const background = await code.evaluate(element => getComputedStyle(element).backgroundColor);
 await expect.poll(async () => {
   await page.mouse.move(0, 0);
   await code.hover();
   return code.getAttribute('data-hovered');
 }).toBe('');
 await expect(diff.locator('[data-additions] [data-column-number="2"]')).toHaveAttribute('data-hovered', '');
 await expect.poll(() => code.evaluate(element => getComputedStyle(element).backgroundColor)).not.toBe(background);
 await diff.screenshot({path:info.outputPath('line-hover.png')});
 await page.getByRole('button', { name: 'Split', exact: true }).hover();
 await expect(code).not.toHaveAttribute('data-hovered', '');
 const composer = page.getByRole('textbox', { name: 'Inline comment', exact: true });
 const addInline = diff.getByRole('button', { name: 'Add inline comment', exact: true });
 await expect(addInline).not.toBeVisible();
 for (const number of [2, 60]) {
   await expect(async () => {
     await page.mouse.move(0, 0);
     await line(number).hover();
     await expect(diff.locator(`[data-additions] [data-column-number="${number}"] [data-gutter-utility-slot]`)).toBeAttached({timeout: 750});
     await addInline.click({timeout: 750});
   }).toPass({timeout: 5000});
   await composer.fill('Draft on line ' + number);
   await page.getByRole('button', { name: 'Add comment', exact: true }).click();
   await expect(diff.getByText('Draft on line ' + number, {exact:true})).toBeVisible();
   await expect(line(number)).toBeInViewport();
 }
 const saved = await page.request.get(base+'/api/v1/reviews/'+created.id).then(response => response.json());
 expect(saved.threads.filter((thread: { body: string }) => thread.body.startsWith('Draft on line '))).toEqual([
   expect.objectContaining({body:'Draft on line 2', line:2, side:'new'}),
   expect.objectContaining({body:'Draft on line 60', line:60, side:'new'}),
 ]);
 await page.getByRole('button', {name:'Collapse all', exact:true}).click();
 await expect(page.locator('.diff-scroll diffs-container')).toHaveCount(0);
 const lastFile = page.getByLabel('Changed files', {exact:true}).getByTitle('module-9.ts', {exact:true});
 await lastFile.click();
 await expect(lastFile).toHaveAttribute('aria-current', 'true');
 await expect(page.locator('.diff-file[data-diff-file="module-9.ts"] [data-line="2"]').first()).toBeInViewport();
 await page.screenshot({path:'test-results/large-review.png',fullPage:true,animations:'disabled'});
 await page.setViewportSize({width:390,height:844});await expect(page.locator('.app-shell')).toHaveCount(1);await page.evaluate(()=>new Promise<void>(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));await page.screenshot({path:'test-results/review-mobile.png',fullPage:true,animations:'disabled'});
 expect(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth)).toBe(true);
});
test('scrolls between changed files, keeps drafts on their source file and follows the file filter', async ({page}, info) => {
 const repo = join(dir, 'continuous-diffs');
 execFileSync('git', ['init', '-q', '-b', 'main', repo]);
 execFileSync('git', ['-C', repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '--allow-empty', '-qm', 'base']);
 for (const name of ['a.ts', 'b.test.ts', 'c.ts']) {
   writeFileSync(join(repo, name), Array.from({length:80}, (_, index) => `// ${name} line ${index + 1}`).join('\n') + '\n');
 }
 const response = await page.request.post(base + '/api/v1/reviews', {
   headers: {Authorization:'Bearer ' + agentToken}, data: {cwd:repo, baseRef:'main', scope:'working'},
 });
 expect(response.ok()).toBe(true);
 const saved = await response.json();
 await page.addInitScript(() => {
   Object.defineProperty(window, '__PREFLIGHT_DESKTOP__', {value:true});
   localStorage.setItem('preflight.mark-viewed-on-open', 'true');
 });
 await page.goto(base + '/bootstrap#token=' + token + '&review=' + saved.id);
 await page.getByRole('button', {name:/^Changes/}).click();
 const diff = page.locator('.diff-scroll');
 const section = (path: string) => diff.locator(`.diff-file[data-diff-file="${path}"]`);
 // The native WebKit view can anchor to a moving gutter even with no script scroll writes.
 await expect(diff).toHaveCSS('overflow-anchor', 'none');
 await page.getByRole('button', {name:'Unified', exact:true}).click();
 await expect(section('a.ts').locator('[data-unified][data-code]')).toHaveCSS('container-type', 'normal');
 await page.getByRole('button', {name:'Split', exact:true}).click();
 await expect(section('a.ts').locator('[data-additions][data-code]')).toHaveCSS('container-type', 'normal');
 const files = page.getByLabel('Changed files', {exact:true});
 const a = files.getByTitle('a.ts', {exact:true});
 const b = files.getByTitle('b.test.ts', {exact:true});
 const c = files.getByTitle('c.ts', {exact:true});
 const viewed = page.getByRole('checkbox', {name:'Viewed', exact:true});
 await expect(viewed).not.toBeChecked();
 await expect(a).toHaveAttribute('aria-current', 'true');
 await section('a.ts').locator('[data-additions] [data-column-number="3"] [data-line-number-content]').click();
 const comment = section('a.ts').getByRole('textbox', {name:'Inline comment'});
 await comment.fill('This belongs to a.ts');

 const distance = await section('b.test.ts').evaluate(element =>
   Math.ceil(element.getBoundingClientRect().top - element.closest('.diff-scroll')!.getBoundingClientRect().top) + 4);
 await diff.evaluate(element => {
   const scrollTop = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop')!;
   Object.defineProperty(element, 'scrollTop', {
     configurable: true,
     get: () => scrollTop.get!.call(element),
     set: (value: number) => {
       element.setAttribute('data-scripted-scroll', value.toString());
       scrollTop.set!.call(element, value);
     },
   });
 });
 await diff.hover();
 await page.mouse.wheel(0, distance);
 await expect(b).toHaveAttribute('aria-current', 'true');
 await expect(page.getByText('1 of 3 viewed', {exact:true})).toBeVisible();
 await expect(viewed).not.toBeChecked();
 await expect(section('b.test.ts').locator('[data-line="3"]').first()).toBeInViewport();
 await expect(comment).toHaveValue('This belongs to a.ts');
 await page.mouse.wheel(0, -140);
 await expect(a).toHaveAttribute('aria-current', 'true');
 await expect(page.getByText('2 of 3 viewed', {exact:true})).toBeVisible();
 expect(await diff.getAttribute('data-scripted-scroll')).toBeNull();
 await expect(section('b.test.ts').getByRole('heading')).toBeInViewport();
 await page.screenshot({path:info.outputPath('continuous-diffs.png')});

 await viewed.uncheck();
 await a.click();
 await expect(comment).toBeInViewport();
 await section('a.ts').getByRole('button', {name:'Add comment', exact:true}).click();
 await expect(section('a.ts').getByText('This belongs to a.ts', {exact:true})).toBeVisible();
 const detail = await page.request.get(base + '/api/v1/reviews/' + saved.id).then(result => result.json());
 expect(detail.threads).toContainEqual(expect.objectContaining({
   body:'This belongs to a.ts', line:3, fileKey:saved.snapshot.files.find((file: {path: string}) => file.path === 'a.ts').key,
 }));

 const filter = page.getByRole('searchbox', {name:'Filter files'});
 await page.getByRole('button', {name:'Use regular expression'}).click();
 await filter.fill('^(?!.*\\.test[^/]*$)');
 await expect(diff.locator('.diff-section-heading')).toHaveText(['a.ts', 'c.ts']);
 await expect(b).toHaveCount(0);
 await page.getByRole('button', {name:'Next file', exact:true}).click();
 await expect(c).toHaveAttribute('aria-current', 'true');
 await expect(page.getByText('1 of 3 viewed', {exact:true})).toBeVisible();
 const cLine = section('c.ts').locator('[data-line="3"]').first();
 await expect(cLine).toBeInViewport();
 await filter.clear();
 await expect(b).toBeVisible();
 await expect(c).toHaveAttribute('aria-current', 'true');
 await expect(cLine).toBeInViewport();
 await b.click();
 await expect(page.getByText('2 of 3 viewed', {exact:true})).toBeVisible();
 await c.click();
 await expect(viewed).toBeChecked();

 await page.getByRole('button', {name:'Comment on file', exact:true}).click();
 const fileComment = section('c.ts').getByRole('textbox', {name:'File comment'});
 await expect(fileComment).toBeFocused();
 await fileComment.fill('A whole-file draft');
 await filter.fill('^a\\.ts$');
 await expect(section('c.ts')).toHaveCount(0);
 await filter.clear();
 await expect(c).toBeVisible();
 await expect(filter).toBeFocused();
 await c.click();
 await expect(fileComment).toHaveValue('A whole-file draft');

 const cToggle = section('c.ts').locator('.diff-section-heading button');
 await cToggle.focus();
 await cToggle.press('Enter');
 await expect(cToggle).toHaveAttribute('aria-expanded', 'false');
 await expect(cToggle).toBeFocused();
 await expect(fileComment).toBeHidden();
 await expect(section('b.test.ts').getByRole('button', {name:'Collapse b.test.ts'})).toBeVisible();
 await cToggle.press('Space');
 await expect(cToggle).toHaveAttribute('aria-expanded', 'true');
 await expect(fileComment).toHaveValue('A whole-file draft');

 await filter.fill('^a\\.ts$');
 await expect(diff.locator('.diff-file')).toHaveCount(1);
 await page.getByRole('button', {name:'Collapse all', exact:true}).click();
 await filter.clear();
 await expect(diff.getByRole('button', {expanded:false})).toHaveCount(3);
 await expect(diff.locator('diffs-container')).toHaveCount(0);
 await page.screenshot({path:info.outputPath('collapsed-diffs.png')});
 await page.setViewportSize({width:390,height:844});
 const expandAll = page.getByRole('button', {name:'Expand all', exact:true});
 await expect(expandAll).toBeInViewport();
 await page.screenshot({path:info.outputPath('collapsed-diffs-mobile.png')});
 await expandAll.click();
 for (const path of ['a.ts', 'b.test.ts', 'c.ts']) {
   await expect(section(path).getByRole('button', {name:`Collapse ${path}`})).toHaveAttribute('aria-expanded', 'true');
 }
 await expect(fileComment).toHaveValue('A whole-file draft');

 await page.setViewportSize({width:1440,height:1000});
 await page.getByRole('button', {name:'Unified', exact:true}).click();
 await page.keyboard.press('Meta+f');
 const find = page.getByRole('searchbox', {name:'Find in changes', exact:true});
 await expect(find).toBeFocused();
 await find.fill('LINE 79');
 const match = diff.locator('[data-find-match]');
 await expect(match).toHaveText('// a.ts line 79');
 await expect(match).toBeInViewport();
 await expect(page.getByRole('search', {name:'Search changes'}).getByRole('status')).toHaveText('1 of 3');
 await find.press('Enter');
 await expect(match).toHaveText('// b.test.ts line 79');
 await expect(match).toBeInViewport();
 await page.screenshot({path:info.outputPath('find-in-changes.png')});
 await find.press('Enter');
 await expect(match).toHaveText('// c.ts line 79');
 await find.press('Shift+Enter');
 await expect(match).toHaveText('// b.test.ts line 79');
 await find.fill('absent content');
 await expect(match).toHaveCount(0);
 await expect(page.getByRole('search', {name:'Search changes'}).getByRole('status')).toHaveText('No matches');
 await find.press('Escape');
 await expect(find).toHaveCount(0);
 await expect(diff).toBeFocused();
 await page.evaluate(() => window.dispatchEvent(new Event('preflight:native-find')));
 await expect(find).toBeFocused();
});

test('attention inbox loads signed-in provider requests alongside saved reviews', async ({ page }) => {
  let hosted = false;
  let requests = 0;
  await page.route('**/api/v1/context', route => route.fulfill({ json: hosted
    ? { mode: 'hosted', authenticated: true, user: { id: 'github:fixture', name: 'Reviewer' } }
    : { mode: 'local', authenticated: true } }));
  await page.route('**/api/v1/reviews', route => route.fulfill({ json: [] }));
  await page.route('**/api/v1/events*', route => route.fulfill({ contentType: 'text/event-stream', body: ': heartbeat\n\n' }));
  await page.route('**/api/v1/connections/review-requests', route => {
    requests++;
    return route.fulfill({ json: { requests: [{
      repository: 'team/preflight', number: 42, title: 'Review keyboard shortcuts',
      url: 'https://github.com/team/preflight/pull/42',
    }], partial: false } });
  });
  await page.goto(base + '/reviews');
  const attention = page.getByRole('group', { name: 'Inbox filter' }).getByRole('button', { name: /Needs my review/ });
  await attention.click();
  await expect(page.getByRole('heading', { name: 'Nothing needs your review' })).toBeVisible();
  expect(requests).toBe(0);
  hosted = true;
  await page.reload();
  await attention.click();
  const provider = page.getByRole('region', { name: 'Provider review requests' });
  const pull = provider.getByRole('link', { name: /Review keyboard shortcuts/ });
  await expect(pull).toHaveAttribute('href', 'https://github.com/team/preflight/pull/42');
  await expect(page.getByText('No saved reviews need your attention.')).toBeVisible();
  await page.getByRole('textbox', { name: 'Find a review' }).fill('something else');
  await expect(provider.getByText('No matching review requests.')).toBeVisible();
  await expect(pull).toHaveCount(0);
  expect(requests).toBeGreaterThan(0);
});

test('workspace navigation, connections and local folder selection',async({page})=>{
 await page.goto(base+'/bootstrap#token='+token);
 await page.waitForURL(base+'/reviews');
 const nav=page.getByRole('navigation',{name:'Review workspace'});
 await nav.getByRole('button',{name:'Collapse review sidebar'}).click();
 await page.reload();
 await nav.getByRole('button',{name:'Open review sidebar'}).click();
 await nav.getByRole('button',{name:'Settings',exact:true}).click();
 await expect(page).toHaveURL(base+'/settings');
 await page.getByRole('combobox',{name:'Theme',exact:true}).selectOption('dark');
 await page.reload();
 await expect(page.locator('html')).toHaveAttribute('data-theme','dark');
 await expect(nav.getByRole('button',{name:'Settings',exact:true})).toHaveAttribute('aria-current','page');
 const connections=page.getByRole('region',{name:'Connections'});
 await connections.getByText('Hosted workspace',{exact:true}).click();
 await connections.getByRole('textbox',{name:'Hosted workspace URL'}).fill('https://preflight.example.test');
 await expect(connections.getByRole('link',{name:'Sign in with GitHub'})).toHaveAttribute('href',/^https:\/\/preflight\.example\.test\/auth\/github\/start/);
 await expect(connections.getByRole('link',{name:'Sign in with Bitbucket'})).toHaveAttribute('href',/^https:\/\/preflight\.example\.test\/auth\/bitbucket\/start/);
 await page.goBack();
 await expect(page).toHaveURL(base+'/reviews');
 await page.goto(base+'/?connections=1');
 await expect(page).toHaveURL(base+'/settings#connections');
 await nav.getByRole('button',{name:'Inbox',exact:true}).click();
 await nav.getByRole('button',{name:'New review',exact:true}).click();
 const form=page.getByRole('dialog',{name:'New review'});
 const path=form.getByRole('textbox',{name:'Repository path'});
 await path.fill('/previous');
 let selection:string|null=null;
 await page.route('**/api/v1/folder-picker',route=>route.fulfill({json:{path:selection}}));
 await form.getByRole('button',{name:'Choose folder'}).click();
 await expect(form.getByRole('button',{name:'Choose folder'})).toBeEnabled();
 await expect(path).toHaveValue('/previous');
 selection=join(dir,'repo');
 await form.getByRole('button',{name:'Choose folder'}).click();
 await expect(path).toHaveValue(selection);
 await form.getByRole('button',{name:'Cancel'}).click();
 await page.setViewportSize({width:390,height:844});
 const opener=nav.getByRole('button',{name:'Open review sidebar'});
 await opener.click();
 await expect(page.getByRole('dialog')).toBeVisible();
 await page.keyboard.press('Escape');
 await expect(opener).toBeFocused();
 await expect(page.getByRole('group',{name:'Inbox filter'})).toBeVisible();
});

test('aligns the desktop toolbar and switches workspace destinations without losing sidebar search', async ({page}, info) => {
 await page.addInitScript(() => Object.defineProperty(window, '__PREFLIGHT_DESKTOP__', {value:true}));
 await page.goto(base + '/bootstrap#token=' + token);
 const sidebar = page.getByRole('navigation', {name:'Review workspace'});
 const contentToolbar = page.locator('.desktop-content-toolbar');
 const switcher = contentToolbar.getByRole('button', {name:'Switch project', exact:true});
 const picker = page.getByRole('dialog', {name:'Switch project'});
 const destination = picker.getByRole('searchbox', {name:'Find a destination', exact:true});
 const sidebarSearch = sidebar.getByRole('searchbox', {name:'Search sidebar reviews', exact:true});
 const measure = () => page.evaluate(() => {
   const sidebar = document.querySelector('#review-navigation')!.getBoundingClientRect();
   const toolbar = document.querySelector('.desktop-content-toolbar')!.getBoundingClientRect();
   return {width:sidebar.width, offset:Math.abs(sidebar.right - toolbar.left)};
 });

 for (const name of ['Inbox', 'Needs my review', 'Projects']) {
   await expect(sidebar.getByRole('button', {name, exact:true})).toBeVisible();
 }
 await expect(sidebarSearch).toBeVisible();
 await expect.poll(async () => (await measure()).offset).toBeLessThanOrEqual(1);
 const before = (await measure()).width;
 await sidebar.getByRole('separator', {name:'Review sidebar'}).press('ArrowRight');
 await expect.poll(async () => (await measure()).width).toBeGreaterThan(before);
 await expect.poll(async () => (await measure()).offset).toBeLessThanOrEqual(1);

 await switcher.click();
 await expect(destination).toBeFocused();
 await expect(destination).toHaveCSS('outline-style', 'none');
 await expect(picker.locator('.workspace-switcher-search')).toHaveCSS('outline-width', '2px');
 for (const name of ['Inbox', 'Needs my review', 'Projects', 'Settings']) {
   await expect(picker.getByRole('button', {name, exact:true})).toBeVisible();
 }
 expect(await destination.evaluate(element => element.closest('[data-tauri-drag-region]'))).toBeNull();
 expect(await destination.evaluate(element => element.dispatchEvent(new Event('dragstart', {bubbles:true, cancelable:true})))).toBe(false);
 await destination.fill('repo');
 await expect(destination).toHaveValue('repo');
 await expect(picker.getByRole('button', {name:'Settings', exact:true})).toBeHidden();
 await picker.getByRole('button', {name:/^repo\b/}).click();
 await expect(page.getByRole('main').getByRole('heading', {name:'repo', exact:true})).toBeVisible();

 await page.locator('.review-row').filter({hasText:review.title}).click();
 await expect(page).toHaveURL(base + '/reviews/' + review.id + '/overview');
 await expect(contentToolbar.locator('[aria-current="page"]').filter({hasText:review.title})).toBeVisible();
 await expect(sidebarSearch).toBeVisible();
 await switcher.click();
 await expect(destination).toBeFocused();
 await page.screenshot({path:info.outputPath('desktop-workspace-switcher.png')});
 await destination.press('Escape');
 await expect(picker).toBeHidden();
 await expect(switcher).toBeFocused();

 await switcher.click();
 await picker.getByRole('button', {name:'Projects', exact:true}).click();
 await expect(page).toHaveURL(base + '/projects');
 await expect(sidebarSearch).toBeVisible();
 await page.evaluate(() => window.dispatchEvent(new Event('preflight:native-settings')));
 await expect(page).toHaveURL(base + '/settings');
 await expect(sidebarSearch).toBeVisible();
 await page.getByRole('button', {name:'Collapse review sidebar', exact:true}).click();
 await expect(sidebarSearch).toBeHidden();
 await sidebar.getByRole('button', {name:'Search', exact:true}).click();
 await expect(sidebarSearch).toBeFocused();
});

test('compares a local review against another branch and retains the previous snapshot', async ({page}) => {
 const repo = join(dir, 'comparison-branches');
 execFileSync('git', ['init', '-q', '-b', 'main', repo]);
 const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args]);
 git('config', 'user.name', 'Fixture');
 git('config', 'user.email', 'fixture@example.test');
 const write = (value: string) => writeFileSync(join(repo, 'comparison.ts'), `export const version = "${value}";\n`);
 write('InitialBase');
 git('add', '.');
 git('commit', '-qm', 'Initial base');
 git('switch', '-qc', 'alternate-base');
 write('AlternateBase');
 git('commit', '-qam', 'Alternate base');
 git('switch', '-qc', 'feature/comparison');
 write('FeatureVersion');
 git('commit', '-qam', 'Feature changes');
 const response = await page.request.post(base + '/api/v1/reviews', {
   headers:{Authorization:'Bearer ' + agentToken}, data:{cwd:repo, baseRef:'main', scope:'committed'},
 });
 expect(response.ok()).toBe(true);
 const saved = await response.json();
 await page.goto(base + '/bootstrap#token=' + token + '&review=' + saved.id);
 await page.getByRole('button', {name:/^Changes/}).click();
 const deletedLine = page.locator('.diff-scroll [data-deletions] [data-line]').first();
 await expect(deletedLine).toContainText('InitialBase');
 await page.getByRole('button', {name:'Review settings', exact:true}).click();
 await page.getByRole('dialog', {name:'Review settings'}).getByRole('button', {name:'Compare changes', exact:true}).click();
 const compare = page.getByRole('dialog', {name:'Compare changes'});
 const branch = compare.getByLabel('Base branch');
 await expect(branch).toHaveValue('main');
 await branch.selectOption('');
 const ref = compare.getByRole('textbox', {name:'Git ref'});
 await ref.fill('missing-comparison-branch');
 await compare.getByRole('button', {name:'Update comparison', exact:true}).click();
 await expect(compare.getByRole('alert')).toBeVisible();
 await branch.selectOption('alternate-base');
 await compare.getByRole('button', {name:'Update comparison', exact:true}).click();
 await expect(compare).toHaveCount(0);
 await expect(deletedLine).toContainText('AlternateBase');
 const history = page.getByLabel('Snapshot history');
 await expect(history).not.toHaveValue(saved.snapshot.id);
 await history.selectOption(saved.snapshot.id);
 await expect(deletedLine).toContainText('InitialBase');
});

test('file filtering and optional viewed tracking work across desktop and mobile', async ({ page }) => {
  await page.goto(base + '/bootstrap#token=' + token + '&review=' + review.id);
  await page.getByRole('button',{name:/^Changes/}).click();
  const list = page.locator('#review-files');
  const row = list.getByTitle('greeting.ts', { exact: true });
  const filter = list.getByRole('searchbox', { name: 'Filter files' });
  const viewed = page.getByRole('checkbox', { name: 'Viewed', exact: true });

  await row.click();
  await expect(viewed).not.toBeChecked();
  await page.goto(base + '/settings');
  const preference = page.getByRole('checkbox', { name: 'Mark files as viewed when moving to another file' });
  await preference.check();
  await page.reload();
  await expect(preference).toBeChecked();
  await page.goBack();
  await expect(viewed).not.toBeChecked();

  await filter.fill('GREET');
  await expect(row).toBeVisible();
  await filter.fill('[');
  await expect(list.getByText('No matching files.')).toBeVisible();
  await list.getByRole('button', { name: 'Use regular expression' }).click();
  await expect(list.getByRole('alert')).toHaveText('Invalid regular expression.');
  await expect(viewed).not.toBeChecked();
  await filter.fill('^greet.*\\.ts$');
  await row.click();
  await expect(viewed).not.toBeChecked();
  await viewed.check();
  await expect(viewed).toBeChecked();
  await viewed.uncheck();
  await row.click();
  await expect(viewed).not.toBeChecked();

  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: 'Files', exact: true }).click();
  const drawer = page.getByRole('dialog', { name: 'Files changed' });
  await drawer.getByRole('searchbox', { name: 'Filter files' }).fill('\\.js$');
  await expect(drawer.getByText('No matching files.')).toBeVisible();
  await drawer.getByRole('searchbox', { name: 'Filter files' }).fill('');
  await drawer.getByTitle('greeting.ts', { exact: true }).click();
  await expect(drawer).toHaveCount(0);
  await expect(viewed).not.toBeChecked();
});

test('local Bitbucket inbox opens a requested or pasted PR and renders its unified diff', async ({ page }) => {
  const path = '**/api/v1/connections/bitbucket';
  const url = 'https://bitbucket.org/studio/desk/pull-requests/17';
  const entry = { url, title: 'Improve navigation', repository: 'studio/desk', number: 17 };
  const patch = 'diff --git a/app.ts b/app.ts\n@@ -1 +1 @@\n-old\n+new\n';
  let oversized = false;
  let conflict = false;
  let connected = false;
  await page.route(path, route => {
    const req = route.request();
    if (req.method() === 'PUT') {
      expect(req.postDataJSON()).toEqual({ email: 'reviewer@example.test', token: 'fixture-read-only' });
      connected = true;
    } else if (req.method() === 'DELETE') {
      connected = false;
    }
    return route.fulfill({ json: connected ? { connected, displayName: 'Reviewer' } : { connected } });
  });
  await page.route(path + '/review-requests', route => route.fulfill({ json: { requests: [entry], partial: false } }));
  await page.route(path + '/pull-request?*', route => {
    expect(new URL(route.request().url()).searchParams.get('url')).toBe(url);
    expect(route.request().method()).toBe('GET');
    if (conflict) return route.fulfill({ status: 409, json: { error: 'The pull request changed while loading.' } });
    return route.fulfill({ json: { ...entry, state: 'OPEN', author: 'Riley', reviewers: ['Alex'], description: 'A smaller toolbar.',
      source: { branch: 'fix/toolbar', commit: 'abc1234567', repository: 'studio/desk' },
      destination: { branch: 'main', commit: 'def1234567', repository: 'studio/desk' },
      diff: oversized ? '' : patch, diffUnavailable: oversized ? 'This diff exceeds the 2 MiB preview limit.' : undefined } });
  });
  await page.goto(base + '/bootstrap#token=' + token);
  await page.waitForURL(base + '/reviews');
  await page.getByRole('button', { name: 'Settings', exact: true }).click();
  await page.getByRole('button', { name: 'Connect Bitbucket' }).click();
  await page.getByRole('checkbox', { name: 'Sign in with Atlassian email and token' }).check();
  await page.getByLabel('Atlassian email', {exact: true}).fill('reviewer@example.test');
  await page.getByLabel('API token').fill('fixture-read-only');
  await page.getByRole('button', { name: 'Save connection' }).click();
  await page.getByRole('button', { name: 'View pull requests' }).click();
  const feed = page.getByRole('region', { name: 'Provider review requests' });
  const listed = feed.getByRole('button', { name: /Improve navigation/ });
  await listed.click();
  const dialog = page.getByRole('dialog', { name: 'Bitbucket pull request' });
  await expect(dialog.getByRole('heading', { name: entry.title })).toBeVisible();
  await expect(dialog.getByLabel('Unified diff')).toHaveText(patch);
  await expect(dialog.getByRole('link', { name: 'Open in Bitbucket' })).toHaveAttribute('href', url);
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(listed).toBeFocused();
  await page.setViewportSize({ width: 390, height: 844 });
  oversized = true;
  await feed.getByRole('textbox', { name: 'Bitbucket pull request URL' }).fill(url);
  await feed.getByRole('button', { name: 'Open PR' }).click();
  await expect(dialog.getByRole('status')).toContainText('2 MiB');
  await expect(dialog.getByLabel('Unified diff')).toHaveCount(0);
  conflict = true;
  await dialog.getByRole('button', { name: 'Refresh pull request' }).click();
  await expect(dialog.getByRole('alert')).toContainText('changed');
  conflict = oversized = false;
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await expect(dialog.getByLabel('Unified diff')).toHaveText(patch);
  const bounds = await dialog.boundingBox();
  expect(bounds!.width).toBeLessThanOrEqual(390);
  await page.keyboard.press('Escape');
  await page.goto(base + '/settings#connections');
  await page.getByRole('button', { name: 'Disconnect', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Connect Bitbucket' })).toBeVisible();
});
test('keeps the changed files and current diff in place when drafting and refreshing snapshots', async ({page}) => {
 const repo = join(dir, 'scrolling-changes');
 execFileSync('git', ['init', '-q', '-b', 'main', repo]);
 execFileSync('git', ['-C', repo, '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', 'commit', '--allow-empty', '-qm', 'base']);
 for (const folder of ['a', 'z']) {
   mkdirSync(join(repo, folder));
   for (let index = 0; index < 34; index++) {
     const lines = folder === 'z' && index === 33 ? 240 : 1;
     writeFileSync(join(repo, folder, 'part-' + String(index).padStart(2, '0') + '.ts'),
       Array.from({length:lines}, (_, line) => 'export const value' + line + ' = ' + line + ';').join('\n') + '\n');
   }
 }
 const created = await page.request.post(base + '/api/v1/reviews', {
   headers: {Authorization:'Bearer ' + agentToken}, data: {cwd:repo, baseRef:'main', scope:'working'},
 });
 expect(created.ok()).toBe(true);
 const current = await created.json();
 await page.addInitScript(() => Object.defineProperty(window, '__PREFLIGHT_DESKTOP__', {value:true}));
 await page.goto(base + '/bootstrap#token=' + token);
 await page.waitForURL(base + '/reviews');
 await page.goto(base + '/reviews/' + current.id + '/changes');
 const files = page.getByLabel('Changed files', {exact:true});
 await files.getByTitle('z', {exact:true}).click();
 const target = files.getByTitle('z/part-33.ts', {exact:true});
 await target.scrollIntoViewIfNeeded();
 await target.click();
 await expect(target).toHaveAttribute('aria-current', 'true');
 const diff = page.locator('.diff-scroll');
 const targetDiff = diff.locator('.diff-file[data-diff-file="z/part-33.ts"]');
 await expect(targetDiff.locator('[data-line="150"]').first()).toBeAttached();
 const previousFileTop = await files.evaluate(element => element.scrollTop);
 expect(previousFileTop).toBeGreaterThan(500);
 const diffTop = () => diff.evaluate(element => element.scrollTop);
 const scrollInTarget = (offset: number) => targetDiff.evaluate((element, top) => {
   const scroller = element.closest('.diff-scroll')!;
   scroller.scrollTop += element.getBoundingClientRect().top - scroller.getBoundingClientRect().top + top;
 }, offset);
 await scrollInTarget(2050);
 expect(await diffTop()).toBeGreaterThan(1000);
 const gutter = targetDiff.locator('[data-additions] [data-column-number="100"] [data-line-number-content]');
 await expect(gutter).toBeInViewport();
 await gutter.click();
 const draft = 'Keep the reviewed line and its draft in view';
 await diff.getByRole('textbox', {name:'Inline comment', exact:true}).fill(draft);
 const save = diff.getByRole('button', {name:'Add comment', exact:true});
 await expect(save).toBeInViewport();
 await save.click();
 await expect(diff.getByText(draft, {exact:true})).toBeInViewport();
 await expect(gutter).toBeInViewport();
 const previousDiffTop = await diffTop();
 expect(previousDiffTop).toBeGreaterThan(1000);
 const history = page.getByLabel('Snapshot history');
 await expect(history).toHaveValue(current.snapshot.id);
 const documentStart = await page.evaluate(() => performance.timeOrigin);
 writeFileSync(join(repo, 'a', 'part-01.ts'), 'export const refreshed = true;\n');
 await expect(history).not.toHaveValue(current.snapshot.id, {timeout:20_000});
 const refreshedId = await history.inputValue();
 await expect.poll(() => files.evaluate(element => element.scrollTop)).toBeCloseTo(previousFileTop, 0);
 await expect.poll(diffTop).toBeCloseTo(previousDiffTop, 0);
 await expect(target).toHaveAttribute('aria-current', 'true');
 const targetFile = join(repo, 'z', 'part-33.ts');
 const original = readFileSync(targetFile, 'utf8');
 const appended = targetDiff.locator('[data-additions] [data-line="241"]');
 writeFileSync(targetFile, original + 'export const refreshMarker = 1;\n');
 await expect(history).not.toHaveValue(refreshedId, {timeout:20_000});
 const firstFileRefresh = await history.inputValue();
 await expect(appended).toContainText('refreshMarker = 1;');
 await expect(target).toHaveAttribute('aria-current', 'true');
 await expect.poll(() => files.evaluate(element => element.scrollTop)).toBeCloseTo(previousFileTop, 0);
 await expect.poll(diffTop).toBeCloseTo(previousDiffTop, 0);
 writeFileSync(targetFile, original + 'export const refreshMarker = 2;\n');
 await diff.hover();
 await page.mouse.wheel(0, -330);
 await expect.poll(diffTop).toBeLessThan(previousDiffTop - 200);
 const scrolledTop = await diffTop();
 expect(scrolledTop).toBeGreaterThan(1000);
 await expect(history).not.toHaveValue(firstFileRefresh, {timeout:20_000});
 await expect(appended).toContainText('refreshMarker = 2;');
 await expect(target).toHaveAttribute('aria-current', 'true');
 await expect.poll(() => files.evaluate(element => element.scrollTop)).toBeCloseTo(previousFileTop, 0);
 await expect.poll(diffTop).toBeCloseTo(scrolledTop, 0);

 const latestSnapshot = await history.inputValue();
 await scrollInTarget(0);
 await targetDiff.locator('[data-additions] [data-column-number="7"] [data-line-number-content]').click();
 const pending = diff.getByRole('textbox', {name:'Inline comment', exact:true});
 await pending.fill('An unfinished comment');
 await pending.evaluate(field => (field as HTMLTextAreaElement).setSelectionRange(3, 13));
 await scrollInTarget(3100);
 const readingTop = await diffTop();
 expect(readingTop).toBeGreaterThan(3000);
 const incoming = await page.request.post(base + '/api/v1/reviews/' + current.id + '/comments', {
   data: {snapshotId:latestSnapshot, fileKey:current.snapshot.files.find(file => file.path === 'z/part-33.ts').key,
     side:'new', line:200, body:'A comment from another window'},
 });
 expect(incoming.ok()).toBe(true);
 await expect(diff.getByText('A comment from another window', {exact:true})).toBeAttached();
 await expect(pending).toHaveValue('An unfinished comment');
 await expect(pending).toBeFocused();
 expect(await pending.evaluate(field => {
   const {selectionStart, selectionEnd} = field as HTMLTextAreaElement;
   return [selectionStart, selectionEnd];
 })).toEqual([3, 13]);
 expect(await diffTop()).toBeCloseTo(readingTop, 0);
 expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);

 await page.getByRole('button', {name:'Jump to discussion', exact:true}).click();
 const earlier = page.locator('.overview-thread').filter({hasText:draft});
 await expect(earlier.getByRole('region', {name:'Commented lines'}).locator('code'))
   .toHaveText('export const value99 = 99;');
 await earlier.getByRole('button', {name:/Jump to diff/}).click();
 await expect(history).toHaveValue(current.snapshot.id);
 const oldThread = targetDiff.locator('.thread-card').filter({hasText:draft});
 await expect(oldThread).toBeFocused();
 await expect(oldThread).toBeInViewport();
});
test('registers a project, customises its icon and opens it from the compact sidebar', async ({page}, info) => {
 const repo = join(dir, 'project fixture');
 execFileSync('git', ['init', '-q', '-b', 'main', repo]);
 await page.addInitScript(() => Object.defineProperty(window, '__PREFLIGHT_DESKTOP__', {value:true}));
 await page.goto(base + '/bootstrap#token=' + token);
 const measure = (element: Element) => {
   const style = getComputedStyle(element);
   return {width: element.getBoundingClientRect().width, padding: style.padding};
 };
 const inboxLayout = await page.locator('.inbox-page').evaluate(measure);
 const inboxList = await page.locator('.review-list').evaluate(measure);
 const sidebar = page.getByRole('navigation', {name:'Review workspace'});
 await sidebar.getByRole('button', {name:'Projects', exact:true}).click();
 await expect(page).toHaveURL(base + '/projects');
 const projects = page.getByRole('main', {name:'Projects'});
 expect(await projects.evaluate(measure)).toEqual(inboxLayout);
 const projectList = projects.locator('.review-list');
 expect(await projectList.evaluate(measure)).toEqual(inboxList);
 expect(await projectList.evaluate(element => element.getBoundingClientRect().bottom)).toBeCloseTo(page.viewportSize()!.height, 0);
 const project = projects.getByRole('button', {name:'Open project project fixture', exact:true});
 const writer = await page.context().newPage();
 try {
   await writer.goto(base + '/projects');
   const writerProjects = writer.getByRole('main', {name:'Projects'});
   await writerProjects.getByRole('button', {name:'Add Project', exact:true}).click();
   await writerProjects.getByLabel('Repository path', {exact:true}).fill(repo);
   const documentStart = await page.evaluate(() => performance.timeOrigin);
   await writerProjects.getByRole('button', {name:'Save project', exact:true}).click();
   await expect(writerProjects.getByRole('button', {name:'Open project project fixture', exact:true})).toBeVisible();
   await expect(project).toBeVisible();
   expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
 } finally {
   await writer.close();
 }
 await expect(project).toHaveAttribute('aria-description', '0 reviews');
 await projects.getByRole('button', {name:'Pin project project fixture', exact:true}).click();
 await projects.getByRole('button', {name:/^Pinned/}).click();
 await expect(projects.locator('.project-row')).toHaveCount(1);
 await projects.getByRole('button', {name:'Change icon for project fixture', exact:true}).click();
 await projects.getByRole('button', {name:'Rocket emoji', exact:true}).click();
 await page.reload();
 await expect(project).toBeVisible();
 await projects.screenshot({path:info.outputPath('projects-inbox-layout.png')});
 await page.getByRole('button', {name:'Collapse review sidebar', exact:true}).click();
 const shortcut = sidebar.getByRole('button', {name:'Open project fixture', exact:true});
 await expect(shortcut).toContainText('🚀');
 await shortcut.hover();
 await expect(page.getByRole('tooltip')).toHaveText('project fixture');
 await shortcut.click();
 await expect(page.getByRole('heading', {name:'project fixture', exact:true})).toBeVisible();
 await page.getByRole('button', {name:'New review', exact:true}).click();
 await expect(page.getByLabel('Repository path', {exact:true})).toHaveValue(realpathSync(repo));
});
test('prepares harness-specific MCP setup for the running workspace', async ({page}) => {
 await page.goto(base + '/bootstrap#token=' + token);
 await page.getByRole('button', {name:'Settings', exact:true}).click();
 await expect(page.getByRole('heading', {name:'MCP setup', exact:true})).toBeVisible();
 const client = page.getByRole('combobox', {name:'MCP client', exact:true});
 const command = page.getByRole('textbox', {name:'Setup command', exact:true});
 await client.selectOption('codex');
 await expect(command).toHaveValue(/codex mcp add.*PREFLIGHT_PORT=4859.*dist\/preflight.*mcp/);
 await client.selectOption('claude-code');
 await expect(command).toHaveValue(/claude mcp add.*PREFLIGHT_PORT=4859.*dist\/preflight.*mcp/);
 await client.selectOption('other');
 const config = page.getByRole('textbox', {name:'MCP configuration', exact:true});
 const value = JSON.parse(await config.inputValue());
 expect(value.mcpServers.preflight).toMatchObject({
   command:resolve('dist/preflight'), args:['mcp'], env:{PREFLIGHT_PORT:'4859'},
 });
 expect(realpathSync(value.mcpServers.preflight.env.PREFLIGHT_HOME)).toBe(realpathSync(join(dir,'home')));
});

test('shows updates from a separate MCP client in an open review', async ({page}) => {
 const worktree = join(dir, 'live-mcp');
 execFileSync('git', ['-C', join(dir, 'repo'), 'worktree', 'add', '-qb', 'feature/live-mcp', worktree, 'feature/greeting']);
 const requireFromCli = createRequire(resolve('packages/cli/package.json'));
 const {Client} = requireFromCli('@modelcontextprotocol/sdk/client/index.js');
 const {StdioClientTransport} = requireFromCli('@modelcontextprotocol/sdk/client/stdio.js');
 const client = new Client({name:'live-review-test',version:'1'});
 const call = async (name: string, args: Record<string, unknown>) => {
   const result = await client.callTool({name, arguments:args});
   expect(result.isError, JSON.stringify(result.content)).not.toBe(true);
   return JSON.parse(result.content[0].text);
 };
 try {
   await client.connect(new StdioClientTransport({
     command:resolve('dist/preflight'), args:['mcp'],
     env:{PREFLIGHT_HOME:join(dir,'home'),PREFLIGHT_PORT:new URL(base).port,PREFLIGHT_AGENT_NAME:'Live review agent'},
   }));
   await page.goto(base + '/bootstrap#token=' + token);
   await expect(page.locator('.review-list')).toBeVisible();
   const documentStart = await page.evaluate(() => performance.timeOrigin);
   const created = await call('add_review', {cwd:worktree,baseRef:'main',title:'Live MCP review'});
   await page.getByRole('main').getByRole('button',{name:/Live MCP review/}).click();
   await expect(page.getByRole('heading',{name:'Live MCP review'})).toBeVisible();
   const scope = {reviewId:created.id,snapshotId:created.snapshot.id};
   const summary = 'The agent saved this walkthrough from a separate process.';
   await call('set_summary',{...scope,body:summary});
   await expect(page.locator('.review-summary')).toContainText(summary);

   const body = 'Please check this greeting before release.';
   const thread = await call('add_comment',{...scope,subject:'review',body});
   await call('submit_review',{...scope,commentIds:[thread.id],verdict:'comment'});
   const card = page.locator('.thread-card').filter({hasText:body});
   await expect(card).toContainText('Live review agent');

   const reply = 'The calling screen uses the exported greeting.';
   await call('reply_to_thread',{threadId:thread.id,body:reply});
   await call('set_reaction',{threadId:thread.id,emoji:'👍',active:true});
   await expect(card.getByText(reply,{exact:true})).toBeVisible();
   await expect(card.getByRole('button',{name:'Add thumbs up reaction, 1',exact:true})).toBeVisible();

   execFileSync('git', ['-C', worktree, 'switch', '-qc', 'feature/another-task']);
   const followUp = 'This reply still belongs to the saved review.';
   await call('reply_to_thread',{threadId:thread.id,body:followUp});
   await expect(card.getByText(followUp,{exact:true})).toBeVisible();
   expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
 } finally {
   await client.close();
 }
});
