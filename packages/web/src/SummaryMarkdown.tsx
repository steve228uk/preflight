import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";

const markdownComponents: Components = {
  table: ({ children }) => <div className="summary-table" tabIndex={0} role="region" aria-label="Markdown table">
    <table>{children}</table>
  </div>,
  img: ({ src, alt }) => src
    ? <a href={src} target="_blank" rel="noreferrer">{alt || "Open image"}</a>
    : alt,
  a: ({ href, children, title }) => href
    ? <a href={href} title={title} target={href.startsWith("#") ? undefined : "_blank"} rel="noreferrer">{children}</a>
    : <>{children}</>,
};

export function SummaryMarkdown({ text }: { text: string }) {
  return <div className="summary-body">
    <Markdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{text}</Markdown>
  </div>;
}
