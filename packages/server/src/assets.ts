import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { extname, join, relative } from 'node:path';

export type WebAsset = { body: string | Uint8Array<ArrayBuffer>; type: string };
export type WebAssets = Record<string, WebAsset>;
export type EmbeddedAssets = Record<string, { body: string; type: string; encoding?: 'base64' }>;

const textTypes: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.svg': 'image/svg+xml', '.json': 'application/json', '.map': 'application/json',
  '.txt': 'text/plain', '.xml': 'application/xml',
};
const binaryTypes: Record<string, string> = {
  '.png': 'image/png', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.avif': 'image/avif',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.wasm': 'application/wasm',
};

export function findWebAsset(assets: WebAssets, pathname: string) {
  const page = pathname === '/' || /^\/settings\/?$/.test(pathname) || /^\/reviews(?:\/[^/]+(?:\/(?:overview|changes))?)?\/?$/.test(pathname)
    || /^\/publications\/[^/]+\/?$/.test(pathname);
  return assets[pathname] ?? (page ? assets['/index.html'] : undefined);
}

export function loadWebAssets(root: string): WebAssets {
  const assets: WebAssets = {};
  if (!existsSync(root)) return assets;
  function walk(directory: string) {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) { walk(path); continue; }
      if (!entry.isFile()) continue;
      const extension = extname(path).toLowerCase();
      assets['/' + relative(root, path).split('\\').join('/')] = {
        body: textTypes[extension] ? readFileSync(path, 'utf8') : new Uint8Array(readFileSync(path)),
        type: textTypes[extension] || binaryTypes[extension] || 'application/octet-stream',
      };
    }
  }
  walk(root);
  return assets;
}

export function encodeWebAssets(assets: WebAssets): EmbeddedAssets {
  return Object.fromEntries(Object.entries(assets).map(([path, asset]) => [path,
    typeof asset.body === 'string' ? { body: asset.body, type: asset.type } : {
      body: Buffer.from(asset.body).toString('base64'), type: asset.type, encoding: 'base64' as const,
    },
  ]));
}

export function decodeWebAssets(assets: EmbeddedAssets): WebAssets {
  return Object.fromEntries(Object.entries(assets).map(([path, asset]) => [path, {
    body: asset.encoding === 'base64' ? new Uint8Array(Buffer.from(asset.body, 'base64')) : asset.body,
    type: asset.type,
  }]));
}
