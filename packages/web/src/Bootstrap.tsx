import { useEffect, useState } from "react";
import { GitBranch, LoaderCircle, LockKeyhole, RefreshCw } from "lucide-react";
import { BrandMark } from "./BrandMark";
import { PublicationView } from "./PublicationPanel";
import { App } from "./App";
import { request, localDataSource, type DataSource } from "./data-source";
import { createHostedDataSource } from "./hosted-data-source";
import type { WorkspaceContext } from "./types";
export function Bootstrap() {
  const [context, setContext] = useState<WorkspaceContext | null>(null),
    [source, setSource] = useState<DataSource | null>(null),
    [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const apply = () => {
      let theme = "system";
      try {
        theme = JSON.parse(
          localStorage.getItem("preflight.theme") || '"system"',
        );
      } catch {}
      document.documentElement.dataset.theme =
        theme === "system"
          ? matchMedia("(prefers-color-scheme: dark)").matches
            ? "dark"
            : "light"
          : theme;
    };
    apply();
    const media = matchMedia("(prefers-color-scheme: dark)");
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, []);
  const load = () => {
    setError(null);
    request<WorkspaceContext>("/context")
      .then((value) => {
        setContext(value);
        setSource(
          value.mode === "hosted"
            ? createHostedDataSource(localStorage, value.user?.id)
            : localDataSource,
        );
      })
      .catch((e) => setError(e.message));
  };
  useEffect(load, []);
  if (error)
    return (
      <main className="sign-in-page">
        <BrandMark />
        <h1>Workspace unavailable</h1>
        <p>{error}</p>
        <button className="button" onClick={load}>
          <RefreshCw size={15} />
          Try again
        </button>
      </main>
    );
  if (!context || !source)
    return (
      <main className="sign-in-page">
        <BrandMark />
        <p className="loading-label">
          <LoaderCircle size={16} className="spin" />
          Opening Preflight…
        </p>
      </main>
    );
  if (!context.authenticated)
    return (
      <main className="sign-in-page">
        <BrandMark />
        <h1>Sign in to Preflight</h1>
        <p>
          {context.mode === "hosted"
            ? context.providers?.length
              ? "Sign in to open your saved code reviews."
              : "Ask your workspace administrator to configure GitHub or Bitbucket sign-in."
            : "Open this workspace using the secure link from the Preflight CLI."}
        </p>
        <div className="sign-in-buttons">
          {context.providers?.map((provider) => (
            <a
              key={provider}
              className="button primary"
              href={`/auth/${provider}/start?returnTo=${encodeURIComponent(location.pathname + location.search + (location.pathname === "/settings" && location.hash === "#connections" ? location.hash : ""))}`}
            >
              <GitBranch size={16} />
              Continue with {provider === "github" ? "GitHub" : "Bitbucket"}
            </a>
          ))}
        </div>
        {context.mode === "hosted" ? (
          <span className="sign-in-privacy">
            <LockKeyhole size={13} />
            Access follows your repository permissions.
          </span>
        ) : (
          <code>preflight open</code>
        )}
      </main>
    );
  if (location.pathname.startsWith("/publications/"))
    return (
      <PublicationView
        id={decodeURIComponent(location.pathname.split("/")[2] || "")}
      />
    );
  return <App source={source} context={context} />;
}
