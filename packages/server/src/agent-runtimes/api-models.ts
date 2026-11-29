import { compatibleBaseUrl } from "./compatible";
import type { RuntimeConnection } from "./shared";

export async function apiModels(connection: Pick<RuntimeConnection, "kind" | "apiKey" | "baseUrl">, signal: AbortSignal) {
  const { kind, apiKey, baseUrl } = connection;
  const claude = kind === "claude";
  const endpoint = new URL((claude ? "https://api.anthropic.com/v1" :
    kind === "codex" ? "https://api.openai.com/v1" : compatibleBaseUrl(baseUrl)) + "/models");
  if (claude) endpoint.searchParams.set("limit", "1000");
  const headers = new Headers({ Accept: "application/json" });
  if (apiKey) headers.set(claude ? "x-api-key" : "Authorization", claude ? apiKey : "Bearer " + apiKey);
  if (claude) headers.set("anthropic-version", "2023-06-01");
  let response: Response;
  try { response = await fetch(endpoint, { headers, signal, redirect: "error" }); }
  catch {
    signal.throwIfAborted();
    throw Error("Could not reach the model catalog. You can enter a model ID manually.");
  }
  if (response.status === 401 || response.status === 403) throw Error("The provider declined access to its model catalog. Check the API key.");
  if (!response.ok) throw Error("This endpoint did not return a model catalog. Enter a model ID manually.");
  const catalog = await response.json().catch(() => null) as { data?: { id?: unknown; display_name?: unknown }[] } | null;
  if (!Array.isArray(catalog?.data)) throw Error("This endpoint did not return a model catalog. Enter a model ID manually.");
  const models = new Map<string, { id: string; name: string }>();
  for (const entry of catalog.data.slice(0, 1000)) {
    if (typeof entry?.id !== "string" || !entry.id.trim() || entry.id.length > 150 || /[\x00-\x1f]/.test(entry.id)) continue;
    const id = entry.id;
    models.set(id, { id, name: typeof entry.display_name === "string" ? entry.display_name.slice(0, 100) : id });
  }
  return [...models.values()];
}
