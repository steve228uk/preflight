import { useState, type MouseEvent } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { SummaryMarkdown } from './SummaryMarkdown';

type HostCall = (method: string, params: {url: string}) => Promise<unknown>;

function WidgetMarkdown({source, hostCall}: {source: string; hostCall?: HostCall}) {
  const [linkError, setLinkError] = useState('');
  async function openLink(event: MouseEvent<HTMLDivElement>) {
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    if (!link || !hostCall) return;
    const href = link.getAttribute('href') ?? '';
    if (href.startsWith('#')) return;
    event.preventDefault();
    setLinkError('');
    // A saved summary has no base URL for paths relative to a repository.
    if (!/^https?:\/\//i.test(href) && !/^mailto:/i.test(href)) {
      setLinkError('This link needs an absolute URL to open from Preflight.');
      return;
    }
    try {
      await hostCall('ui/open-link', {url: href});
    } catch {
      setLinkError('The app could not open this link.');
    }
  }
  return <div onClick={openLink}>
    <SummaryMarkdown text={source} />
    {linkError && <p role="status">{linkError}</p>}
  </div>;
}

const roots = new WeakMap<Element, Root>();
function renderMarkdown(element: Element, source: string, hostCall?: HostCall) {
  let root = roots.get(element);
  if (!root) {
    root = createRoot(element);
    roots.set(element, root);
  }
  root.render(<WidgetMarkdown key={source} source={source} hostCall={hostCall} />);
}

Object.assign(globalThis, {renderMarkdown});
