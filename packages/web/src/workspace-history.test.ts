import { expect, test } from "bun:test";
import { WorkspaceHistory } from "./workspace-history";

test("restores inbox filters and forward availability after back, reload and a new branch", () => {
  const entries: unknown[] = [null];
  const storage = new Map<string, string>();
  let position = 0;
  const history = {
    get state() {return entries[position];},
    replaceState(value: unknown) {entries[position] = value;},
    pushState(value: unknown) {entries.splice(++position, entries.length, value);},
  };
  const session = {getItem: (key: string) => storage.get(key) ?? null, setItem: (key: string, value: string) => {storage.set(key,value);}};
  const nav = new WorkspaceHistory(history, session);
  const inbox = new URL("http://localhost/reviews");
  expect(nav.read()).toMatchObject({canGoBack:false, canGoForward:false});
  nav.push(inbox, {project:"Work", attentionOnly:true});
  nav.push(new URL("/settings", inbox), {project:"Work",attentionOnly:true});
  position--;
  const reloaded = new WorkspaceHistory(history, session);
  expect(reloaded.read()).toMatchObject({canGoBack:true, canGoForward:true, project:"Work", attentionOnly:true});
  position--;
  expect(reloaded.read()).toMatchObject({canGoBack:false,canGoForward:true,project:null,attentionOnly:false});
  expect(reloaded.push(inbox, {project:"Other",attentionOnly:false})).toMatchObject({index:1,canGoForward:false});
  expect(entries.length).toBe(2);
});
