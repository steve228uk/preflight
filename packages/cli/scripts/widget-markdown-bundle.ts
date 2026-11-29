import { join } from 'node:path';

// Bun runs this macro when loading TypeScript or compiling the standalone CLI.
// The resulting widget is self-contained, including on Macs without Bun installed.
export function widgetMarkdownBundle(): string {
  const entry = join(import.meta.dir, '../../web/src/widget-markdown.tsx');
  const result = Bun.spawnSync([process.execPath, 'build', entry, '--target=browser', '--format=iife', '--production']);
  if (!result.success) throw new Error('Could not bundle the Markdown renderer: ' + result.stderr.toString());
  return result.stdout.toString().replace(/<\/script/gi, '<\\/script');
}
