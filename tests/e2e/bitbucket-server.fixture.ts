import { existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startServer } from "../../packages/server/src";
import { loadWebAssets } from "../../packages/server/src/assets";

const home = process.argv[2];
const user = { uuid: "{reviewer}", display_name: "Reviewer" };
const repository = { full_name: "studio/desk" };
const persisted = (name: string) => existsSync(join(home, name));
const server = startServer({
  home,
  port: 0,
  assets: loadWebAssets("packages/web/dist"),
  async bitbucketFetch(address, options) {
    if (options.method !== "GET") writeFileSync(join(home, "unexpected-provider-write"), String(options.method));
    if (options.method !== "GET" || new URL(address).origin !== "https://api.bitbucket.org") {
      throw new Error("Unexpected provider operation");
    }
    const path = new URL(address).pathname;
    if (path === "/2.0/user") return Response.json(user);
    if (path === "/2.0/user/workspaces") return Response.json({ values: [{ workspace: { slug: "studio" } }] });
    if (path.includes("/permissions/repositories")) return Response.json({ values: [{ repository }] });
    const pr = {
      id: 17, title: "Improve navigation", state: "OPEN", description: "Add a review shortcut.",
      source: { branch: { name: "fix/toolbar" }, commit: { hash: (persisted("revised") ? "d" : persisted("updated") ? "c" : "a").repeat(40) }, repository },
      destination: { branch: { name: "main" }, commit: { hash: "b".repeat(40) }, repository },
      author: { display_name: "Sam" }, reviewers: [user], participants: [],
    };
    if (path.endsWith("/pullrequests")) return Response.json({ values: [pr] });
    if (path.endsWith("/pullrequests/17")) return Response.json(pr);
    if (path.endsWith("/pullrequests/17/diff")) {
      return new Response("diff --git a/app.ts b/app.ts\n--- a/app.ts\n+++ b/app.ts\n@@ -1 +1 @@\n-old\n+" + (persisted("revised") ? "revised" : persisted("updated") ? "updated" : "new") + "\n");
    }
    throw new Error("Unexpected Bitbucket fixture URL");
  },
});
writeFileSync(join(home, "port"), String(server.port));
process.once("SIGTERM", () => { server.stop(); process.exit(0); });
