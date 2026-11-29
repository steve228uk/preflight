// Exercise the packaged launcher and WKWebView through LaunchServices using only local fixtures.
import { execFileSync } from 'node:child_process';
import { cpSync, realpathSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { PreflightCore } from '../packages/core/src';
import { startServer } from '../packages/server/src';
import { loadWebAssets, type WebAssets } from '../packages/server/src/assets';

const toolbar = process.argv.includes('--toolbar');

const temp = realpathSync(mkdtempSync(join(tmpdir(), 'preflight-native-')));
const home = join(temp, 'state');
const core = new PreflightCore({home});
const app = join(temp, 'Preflight.app');
let pid = 0;
let server: ReturnType<typeof startServer> | undefined;
try {
  cpSync(resolve(import.meta.dir, '../dist/desktop/Preflight.app'), app, {recursive:true});
  const repo = join(temp,'repo');
  mkdirSync(repo);
  const git = (...args: string[]) => execFileSync('git',['-C',repo,...args],{stdio:'ignore'});
  git('init','-b','main'); git('-c','user.name=Fixture','-c','user.email=fixture@invalid','commit','--allow-empty','-m','Base');
  git('switch','-c','test');
  writeFileSync(join(repo,'test.txt'),'test');
  const review = await core.addReview({cwd:repo, baseRef:'main', scope:'working'});
  const bin = join(temp,'bin');
  mkdirSync(bin);
  writeFileSync(join(bin,'claude'), `#!/bin/sh
set -eu
test "$#" = 2 && test "$1" = --plugin-dir && test -f "$2/.mcp.json"
test "$PREFLIGHT_CLAUDE_HANDOFF_ONLY" = 1
test "$PWD" = "$PREFLIGHT_HOME/terminal-workspaces/${review.id}"
test "$(command -v preflight)" -ef "${app}/Contents/MacOS/../Helpers/preflight"
read -r input
echo "fixture replied: $input"
`, {mode:0o700});
  const terminalScript = `(async () => {
    const id = ${JSON.stringify(review.id)};
    if (!window.__PREFLIGHT_TERMINAL__ || document.cookie.includes('preflight_session')) return;
    const response = await fetch('/api/v1/reviews');
    if (!response.ok || !(await response.json()).some(r => r.id === id)) return;
    const mark = (reviewFocus) => fetch('/api/v1/review-preferences',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({reviewFocus})});
    await mark('correctness');
    history.replaceState({}, '', '/reviews/' + id + '/overview');
    const terminal = window.__PREFLIGHT_TERMINAL__;
    await terminal.start(id);
    await terminal.resize(id,100,40);
    await terminal.write(id, 'from-webkit\\n');
    let offset = 0, text = '';
    for(let i=0; i<100; i++) {
      const frame = await terminal.read(id,offset);
      text += atob(frame.data); offset = frame.offset;
      if(text.includes('fixture replied: from-webkit')) {
        await terminal.stop(id); await mark('testing'); return;
      }
      if(frame.exited) throw Error('fixture exited: ' + text.slice(-160));
      await new Promise(r => setTimeout(r,50));
    }
  })().catch(error => fetch('/api/v1/reviews/${review.id}/notes', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({body:String(error).slice(0,500)})}))`;
  const toolbarScript = `(async () => {
    const find = (label) => document.querySelector('button[aria-label="' + label + '"]');
    const wait = async (predicate, description) => {
      for (let i=0; i<100; i++) {
        const value = predicate();
        if (value) return value;
        await new Promise(r => setTimeout(r,50));
      }
      throw Error(description);
    };
    const mark = (reviewFocus) => fetch('/api/v1/review-preferences',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({reviewFocus})});
    const back = await wait(() => find('Back'), 'Missing native Back button');
    const forward = find('Forward');
    const bar = back.closest('header');
    if (!forward || !bar?.querySelector('select[aria-label="Project"]') || bar.textContent.includes('Preflight'))
      throw Error('The native toolbar should own the project picker without the app title');
    if (!back.disabled || !forward.disabled || back.getBoundingClientRect().left < 72 || bar.getBoundingClientRect().top > 2)
      throw Error('Navigation starts empty and must leave space for the system window controls');
    await wait(() => document.documentElement.dataset.preflightMaterial === 'sidebar' &&
      /^#[0-9a-f]{6}$/i.test(document.documentElement.style.getPropertyValue('--preflight-system-accent')),
      'AppKit material and the macOS accent should reach the desktop page');
    const root = document.documentElement;
    const shell = document.querySelector('.desktop-shell');
    const rail = document.querySelector('#review-navigation');
    const workspace = document.querySelector('.workspace');
    const sample = document.createElement('canvas').getContext('2d');
    const alpha = (element) => {
      sample.clearRect(0, 0, 1, 1);
      sample.fillStyle = getComputedStyle(element).backgroundColor;
      sample.fillRect(0, 0, 1, 1);
      return sample.getImageData(0, 0, 1, 1).data[3];
    };
    const reduce = 'data-preflight-reduce-transparency';
    const original = root.hasAttribute(reduce);
    try {
      root.removeAttribute(reduce);
      if (alpha(root) !== 0 || alpha(shell) !== 0 || alpha(bar) >= 250 || alpha(rail) >= 250 || alpha(workspace) !== 255)
        throw Error('WebKit must expose the AppKit backing through the toolbar and sidebar only');
      root.setAttribute(reduce, '');
      if ([root, shell, bar, rail, workspace].some(element => alpha(element) !== 255))
        throw Error('Reduce Transparency should make Preflight window surfaces opaque');
    } finally { root.toggleAttribute(reduce, original); }
    await mark('correctness');
    const sidebar = await wait(() => find('Collapse review sidebar') || find('Hide sidebar'), 'Missing native sidebar control');
    sidebar.click();
    const openSidebar = await wait(() => find('Open review sidebar') || find('Show sidebar'), 'Sidebar did not collapse');
    await wait(() => {
      const rail = document.querySelector('#review-navigation.is-compact');
      const width = rail?.getBoundingClientRect().width;
      return width > 30 && width < 70 && rail.querySelector('button[aria-label="All reviews"]')?.getBoundingClientRect().width > 20;
    }, 'Collapsing should keep an interactive compact rail');
    openSidebar.click();
    await wait(() => find('Collapse review sidebar') || find('Hide sidebar'), 'Sidebar did not reopen');
    (await wait(() => find('Settings'), 'Settings action unavailable')).click();
    await wait(() => location.pathname === '/settings' && !back.disabled, 'Settings did not enable Back');
    back.click();
    await wait(() => location.pathname === '/reviews' && !forward.disabled, 'Back did not enable Forward');
    forward.click();
    await wait(() => location.pathname === '/settings' && forward.disabled, 'Forward did not restore Settings');
    const settingsPanel = await wait(() => document.querySelector('.settings-page'), 'Settings panel did not appear');
    settingsPanel.scrollTop = 100;
    await wait(() => settingsPanel.scrollTop > 0, 'The Settings panel should scroll');
    workspace.scrollTop = 100;
    window.scrollTo(0, 100);
    if (window.scrollY || workspace.scrollTop || document.documentElement.scrollHeight > innerHeight)
      throw Error('Only the inner panels should scroll in the desktop window');
    find('New review').click();
    const dialog = await wait(() => document.querySelector('[role="dialog"][aria-labelledby="new-review-title"]'), 'New review did not open');
    const field = dialog.querySelector('#repository-path');
    const menu = dialog.querySelector('select');
    const submit = dialog.querySelector('.button.primary');
    const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    setValue.call(field, '/Users/you/projects/example');
    field.dispatchEvent(new Event('input', { bubbles: true }));
    await wait(() => !submit.disabled, 'A repository path should enable Create review');
    const fill = getComputedStyle(submit);
    if (getComputedStyle(field).backgroundImage !== 'none' || getComputedStyle(menu).backgroundImage.includes('gradient'))
      throw Error('Desktop text fields and selectors should have flat fills');
    if (fill.color !== 'rgb(255, 255, 255)' || !fill.backgroundImage.includes('linear-gradient'))
      throw Error('The accented default button should have white text and a subtle finish');
    sample.clearRect(0, 0, 1, 1);
    sample.fillStyle = fill.backgroundColor;
    sample.fillRect(0, 0, 1, 1);
    sample.fillStyle = '#ffffff08';
    sample.fillRect(0, 0, 1, 1);
    const [red, green, blue] = sample.getImageData(0, 0, 1, 1).data;
    const linear = (channel) => channel / 255 <= 0.04045 ? channel / 255 / 12.92 : ((channel / 255 + 0.055) / 1.055) ** 2.4;
    if (1.05 / (0.05 + 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue)) < 4.5)
      throw Error('White button text should meet 4.5:1 even at the brightest end of the gradient');
    await mark('testing');
  })().catch(error => fetch('/api/v1/reviews/${review.id}/notes', {method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({body:String(error).slice(0,500)})}))`;
  const assets:WebAssets = toolbar ? loadWebAssets(resolve(import.meta.dir,'../packages/web/dist')) : {};
  const html = assets['/index.html']?.body;
  server = startServer({home,core,port:0,assets:{
    ...assets,
    '/index.html':{type:'text/html',body:typeof html === 'string'
      ? html.replace('</body>','<script defer src="/smoke.js"></script></body>')
      : '<!doctype html><title>Preflight smoke</title><script defer src="/smoke.js"></script>'},
    '/smoke.js':{type:'application/javascript',body:toolbar ? toolbarScript : terminalScript},
  }});
  const port = String(server.port);
  execFileSync('/usr/bin/open',['-n','-g','--env','PREFLIGHT_HOME='+home,'--env','PREFLIGHT_PORT='+port,'--env','PATH='+bin+':/usr/bin:/bin','-a',app]);
  const executable = join(app,'Contents/MacOS/Preflight');
  for (let attempt=0; attempt<200; attempt++) {
    if (!pid) {
      const rows = execFileSync('ps',['-axo','pid=,command='],{encoding:'utf8'}).split('\n');
      const row = rows.map(r => r.trim().match(/^(\d+) (.*)$/)).find(m => m && (m[2] === executable || m[2]?.startsWith(executable+" ")));
      if (row) pid = Number(row[1]);
    }
    if (core.reviewFocus() === 'testing') break;
    await Bun.sleep(100);
  }
  if (core.reviewFocus() !== 'testing') throw Error('Desktop smoke stopped at ' + core.reviewFocus() + '. '+ JSON.stringify(core.getReview(review.id).notes.map((n:any)=>n.body)));
  if (!pid) throw Error('Could not identify isolated app process.');
  console.log(toolbar ? 'Native toolbar layout, sidebar toggle, back and forward passed in WebKit.' :
    'LaunchServices, private WebKit session, authenticated review, scoped native IPC, fake Claude PTY and plugin path passed.');
} finally {
  if (pid) { try { process.kill(pid, 'SIGTERM'); } catch {} }
  server?.stop();
  if (!server) core.close();
  rmSync(temp,{recursive:true,force:true});
}
