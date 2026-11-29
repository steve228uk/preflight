export type ReviewSection = "changes" | "overview";
export type WorkspacePage = "reviews" | "settings" | "projects";

export function reviewPath(id: string | null, section: ReviewSection = "overview") {
  if (!id) return "/reviews";
  return `/reviews/${encodeURIComponent(id)}/${section}`;
}

export function readReviewRoute(url: URL, defaultSection: ReviewSection = "overview") {
  if (/^\/settings\/?$/.test(url.pathname) || url.searchParams.get("connections") === "1") {
    return { page: "settings" as const, id: null, section: "overview" as ReviewSection };
  }
  if (/^\/projects\/?$/.test(url.pathname)) {
    return { page: "projects" as const, id: null, section: "overview" as ReviewSection };
  }
  const match = /^\/reviews\/([^/]+)(?:\/(overview|changes))?\/?$/.exec(url.pathname);
  const legacyId = url.searchParams.get("review") || null;
  let id = legacyId;
  if (match?.[1]) {
    try {
      id = decodeURIComponent(match[1]);
    } catch {
      id = match[1];
    }
  }
  const section: ReviewSection = (match?.[2] as ReviewSection | undefined) ?? (id ? defaultSection : "overview");
  return { page: "reviews" as const, id, section };
}

export function reviewUrl(current: URL, id: string | null, section: ReviewSection, page: WorkspacePage) {
  const url = new URL(current);
  url.pathname = page === "reviews" ? reviewPath(id, section) : "/" + page;
  if (page === "settings" && current.searchParams.get("connections") === "1") url.hash = "connections";
  if (page !== "settings" && url.hash === "#connections") url.hash = "";
  url.searchParams.delete("connections");
  url.searchParams.delete("review");
  return url;
}
