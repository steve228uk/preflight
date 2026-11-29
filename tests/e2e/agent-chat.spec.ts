import { expect, test } from "@playwright/test";
import { execFileSync, spawn } from "node:child_process";
import { createServer, type ServerResponse } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AddressInfo } from "node:net";

function emitTurn(response: ServerResponse, delta: object, finish: string) {
  response.writeHead(200, {"content-type": "text/event-stream"});
  const chunk = {id:"fixture", created:1, model:"fixture-model", choices:[{index:0, delta, finish_reason:null}]};
  const last = {...chunk, choices:[{index:0, delta:{}, finish_reason:finish}]};
  response.end([JSON.stringify(chunk), JSON.stringify(last), "[DONE]"].map(data => "data: " + data + "\n\n").join(""));
}

test("agent settings, private proposal confirmation, saved chat and prepared Claude session", async ({page}, info) => {
  const home = mkdtempSync(join(tmpdir(), "preflight-chat-browser-"));
  const repo = join(home, "repo");
  execFileSync("git", ["init", "-q", "-b", "main", repo]);
  const git = (...args: string[]) => execFileSync("git", ["-C",repo, ...args]);
  git("config","user.name","Fixture"); git("config","user.email","fixture@example.test");
  writeFileSync(join(repo, "hello.ts"), 'export const hello = "Hello";\n');
  git("add","hello.ts"); git("commit","-qm","base"); git("switch","-qc","feature");
  writeFileSync(join(repo, "hello.ts"), 'export const hello = "Welcome";\n');
  const requests: unknown[] = [];
  const model = createServer(async (request, response) => {
    if (request.method === "GET" && request.url === "/v1/models") {
      expect(request.headers.authorization).toBe("Bearer fake-test-key");
      response.writeHead(200, {"content-type":"application/json"});
      response.end(JSON.stringify({data:[{id:"fixture-model", display_name:"Fixture model"}]}));
      return;
    }
    let bytes = ""; for await (const chunk of request) bytes += chunk;
    const data = JSON.parse(bytes);
    requests.push(data);
    if (data.messages.at(-1).role === "user" && data.messages.at(-1).content.includes("Pause after the first word")) {
      response.writeHead(200, {"content-type":"text/event-stream"});
      response.write("data: " + JSON.stringify({id:"partial", created:1,model:"fixture-model",
        choices:[{index:0,delta:{content:"Thinking…"},finish_reason:null}]}) + "\n\n");
      return;
    }
    if (data.messages.at(-1).role === "tool") {
      return emitTurn(response, {content:"The greeting changes to Welcome."}, "stop");
    }
    const probe = data.tools.some((t: {function: {name:string}}) => t.function.name === "preflight_ping");
    const args = probe ? {} : {kind:"summary", body:"Welcome replaces Hello in the greeting."};
    emitTurn(response, {tool_calls:[{index:0, type:"function", id:"call-fixture", function:{
      name: probe ? "preflight_ping" : "propose_review_action", arguments:JSON.stringify(args),
    }}]}, "tool_calls");
  });
  await new Promise<void>(resolve => model.listen(0, "127.0.0.1", resolve));
  const daemon = spawn("bun", ["tests/e2e/bitbucket-server.fixture.ts",home], {stdio:"inherit"});
  const stopped = new Promise<void>(resolve => daemon.once("exit", () => resolve()));
  const errors: string[] = [];
  page.on("pageerror", error => errors.push(error.message));
  try {
    await expect.poll(() => existsSync(join(home,"port"))).toBe(true);
    const base = "http://127.0.0.1:" + readFileSync(join(home,"port"),"utf8");
    const creds = JSON.parse(readFileSync(join(home, "credentials.json"),"utf8"));
    const created = await page.request.post(base + "/api/v1/reviews", {headers:{Authorization:"Bearer " + creds.agentToken}, data:{cwd:repo,baseRef:"main",scope:"working"}});
    expect(created.ok()).toBe(true);
    const review = await created.json();
    await page.goto(base + "/bootstrap#token=" + creds.bootstrapToken);
    await page.waitForURL(base + "/reviews");
    await page.getByRole("button",{name:"Settings",exact:true}).click();
    const settings = page.locator("#agent-settings");
    await settings.getByRole("button",{name:"Add agent connection"}).click();
    await expect(settings.getByRole("radio",{name:"Subscription",exact:true})).toBeChecked();
    await expect(settings.getByRole("radio",{name:"ChatGPT",exact:true})).toBeChecked();
    await expect(settings.getByLabel("API key")).toHaveCount(0);
    await page.emulateMedia({colorScheme:"dark"});
    await settings.locator(".agent-connection-form").screenshot({path:info.outputPath("agent-subscription-setup.png")});
    const chatgpt = settings.getByRole("radio",{name:"ChatGPT",exact:true});
    await chatgpt.focus();
    await page.keyboard.press("ArrowRight");
    await expect(settings.getByRole("radio",{name:"Claude Code",exact:true})).toBeChecked();
    await expect(settings.getByText("Prepare handoff",{exact:false})).toBeVisible();
    await expect(settings.getByLabel("API key")).toHaveCount(0);
    await settings.getByRole("radio",{name:"API",exact:true}).check();
    await expect(settings.getByRole("radio",{name:"Codex API",exact:true})).toBeChecked();
    await expect(settings.getByLabel("API key")).toBeVisible();
    await settings.getByRole("radio",{name:"OpenAI-compatible",exact:true}).check();
    const desktopViewport = page.viewportSize()!;
    await page.setViewportSize({width:390,height:844});
    await expect(settings.getByRole("radio",{name:"OpenAI-compatible",exact:true})).toBeChecked();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await settings.locator(".agent-connection-form").screenshot({path:info.outputPath("agent-api-setup-narrow.png")});
    await page.setViewportSize(desktopViewport);
    await settings.getByLabel("Connection name").fill("Local fixture");
    await settings.getByLabel("Base URL").fill("http://127.0.0.1:" + (model.address() as AddressInfo).port + "/v1");
    await settings.getByLabel(/API key/).fill("fake-test-key");
    await settings.getByRole("button",{name:"Load models"}).click();
    await settings.getByRole("combobox",{name:"Available models"}).selectOption("fixture-model");
    await expect(settings.getByLabel("Model",{exact:true})).toHaveValue("fixture-model");
    await settings.getByRole("button",{name:"Save connection"}).click();
    await settings.getByRole("button",{name:"Test connection"}).click();
    await expect(settings.getByText(/Tool calling verified/)).toBeVisible();
    await settings.getByText("Summarize changes",{exact:true}).click();
    await settings.getByLabel("Summarize changes prompt").fill("Explain the greeting change.");
    await settings.getByRole("button",{name:"Save prompt"}).click();
    await expect(settings.getByText("Prompt saved.")).toBeVisible();
    await page.goto(base + "/reviews/" + review.id + "/overview");
    await page.getByRole("button",{name:"Summarize with agent"}).click();
    const panel = page.locator("#review-agent");
    const composer = panel.getByRole("textbox",{name:"Message agent"});
    await expect(composer).toHaveValue("Explain the greeting change.");
    const requestsBefore = requests.length;
    await panel.getByRole("button",{name:"Send",exact:true}).click();
    await expect(panel.getByText("The greeting changes to Welcome.",{exact:true})).toBeVisible();
    await expect(panel.getByText("fixture-model",{exact:true})).toBeVisible();
    const proposal = panel.locator(".agent-proposal");
    await expect(proposal).toContainText("Welcome replaces Hello");
    await expect(page.locator(".review-summary")).toContainText("No summary yet");
    await proposal.getByRole("button",{name:"Save summary"}).click();
    await expect(page.locator(".review-summary")).toContainText("Welcome replaces Hello in the greeting.");
    await expect(page.locator(".review-summary")).toContainText("Agent · fixture-model");
    expect(requests.length).toBe(requestsBefore + 2);
    await page.getByRole("button",{name:/^Changes/}).click();
    await page.screenshot({path:info.outputPath("agent-chat-desktop.png")});
    await panel.getByRole("button",{name:"Close agent chat"}).click();
    await page.reload();
    await page.setViewportSize({width:390,height:844});
    const ask = page.getByRole("button",{name:"Ask agent",exact:true});
    await ask.click();
    await expect(panel.getByText("The greeting changes to Welcome.",{exact:true})).toBeVisible();
    await expect(panel).toHaveJSProperty("open",true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await page.screenshot({path:info.outputPath("agent-chat-mobile.png")});
    await composer.fill("Pause after the first word");
    await panel.getByRole("button",{name:"Send",exact:true}).click();
    await expect(panel.getByText("Thinking…",{exact:true})).toBeVisible();
    await panel.getByRole("button",{name:"Stop",exact:true}).click();
    await expect(panel.getByText("Agent stopped.",{exact:true})).toBeVisible();
    const afterStop = requests.length;
    await panel.getByRole("button",{name:"New agent chat"}).click();
    await panel.getByRole("combobox",{name:"Connection",exact:true}).selectOption("__claude_code__");
    await composer.fill("Explain the saved patch.");
    await panel.getByRole("button",{name:"Prepare handoff"}).click();
    const launch = panel.getByRole("link",{name:"Open in Claude Code"});
    await expect(launch).toBeVisible();
    const prepared = new URL((await launch.getAttribute("href"))!);
    expect(prepared.protocol).toBe("claude:");
    expect(prepared.searchParams.get("q")).toContain("preflight_claude_handoff");
    expect(prepared.searchParams.get("q")).toContain("Explain the saved patch.");
    expect(requests.length).toBe(afterStop);
    await expect(panel.getByRole("button",{name:"Open Claude terminal"})).toHaveCount(0);
    const handoff = /handoffId: ([a-f0-9-]{36})/.exec(prepared.searchParams.get("q")!)![1];
    const attached = await page.request.post(base + "/api/v1/agents/claude/" + handoff, {
      headers:{Authorization:"Bearer " + creds.agentToken}, data:{action:"attach"}
    });
    expect(attached.ok()).toBe(true);
    await expect(panel.getByText("Linked Claude Code session",{exact:true})).toBeVisible();
    const read = await page.request.post(base + "/api/v1/agents/claude/" + handoff, {
      headers:{Authorization:"Bearer " + creds.agentToken}, data:{action:"read_snapshot",arguments:{}}
    });
    expect(read.ok()).toBe(true);
    await expect(panel.getByText("read snapshot",{exact:true})).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(ask).toBeFocused();
    expect(errors).toEqual([]);
  } finally {
    daemon.kill(); await stopped;
    model.closeAllConnections(); await new Promise<void>(resolve => model.close(() => resolve()));
    rmSync(home,{recursive:true,force:true});
  }
});
