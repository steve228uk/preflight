import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { loadWebAssets, encodeWebAssets, decodeWebAssets } from './assets';
import { startServer } from './index';
import { startHostedServer } from '../../hosted/src/server';
import type { HostedAuth } from '../../hosted/src/auth';
import type { HostedStore } from '../../hosted/src/store';

const cleanups: Array<() => void> = [];
afterEach(() => { for (const cleanup of cleanups.splice(0).reverse()) cleanup(); });
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'preflight-assets-'));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'brand'));
  const images = {
    '/brand/mark.png': { type: 'image/png', bytes: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==', 'base64') },
    '/brand/mark.webp': { type: 'image/webp', bytes: Buffer.from([82, 73, 70, 70, 0, 255, 128, 0, 87, 69, 66, 80]) },
    '/brand/mark.ico': { type: 'image/x-icon', bytes: Buffer.from([0, 0, 1, 0, 1, 0, 255, 128, 0, 254]) },
  };
  for (const [path, value] of Object.entries(images)) writeFileSync(join(root, path), value.bytes);
  writeFileSync(join(root, 'index.html'), '<main>Preflight ✓</main>');
  writeFileSync(join(root, 'app.js'), 'const label = "Ready ✓";');
  writeFileSync(join(root, 'brand/mark.svg'), '<svg xmlns="http://www.w3.org/2000/svg"/>');
  return { root, images };
}

test('disk loading preserves raster bytes and existing UTF-8 text assets', () => {
  const { root, images } = fixture(), assets = loadWebAssets(root);
  for (const [path, image] of Object.entries(images)) {
    expect(assets[path]!.body).toBeInstanceOf(Uint8Array);
    expect(Buffer.from(assets[path]!.body)).toEqual(image.bytes);
    expect(assets[path]!.type).toBe(image.type);
  }
  expect(assets['/index.html']!.body).toBe('<main>Preflight ✓</main>');
  expect(assets['/app.js']!.type).toBe('text/javascript');
  expect(typeof assets['/brand/mark.svg']!.body).toBe('string');
  expect(assets['/brand/mark.svg']!.type).toBe('image/svg+xml');
});

test('compiled asset JSON round-trips binary files through base64', () => {
  const { root, images } = fixture();
  const embedded = JSON.parse(JSON.stringify(encodeWebAssets(loadWebAssets(root))));
  const decoded = decodeWebAssets(embedded);
  for (const [path, image] of Object.entries(images)) {
    expect(embedded[path].encoding).toBe('base64');
    expect(Buffer.from(decoded[path]!.body)).toEqual(image.bytes);
    expect(decoded[path]!.type).toBe(image.type);
  }
  expect(embedded['/index.html'].encoding).toBeUndefined();
  expect(decoded['/index.html']!.body).toBe('<main>Preflight ✓</main>');
});

test('local and hosted responses keep raster MIME, bytes, and existing no-store caching', async () => {
  const { root, images } = fixture(), assets = loadWebAssets(root);
  const local = startServer({ home: join(root, 'state'), port: 0, assets: decodeWebAssets(encodeWebAssets(assets)) });
  cleanups.push(() => local.stop());
  const hosted = startHostedServer({
    store: {} as HostedStore, auth: { getSession: async () => null } as unknown as HostedAuth,
    publicUrl: 'http://assets.test', secret: 'test-secret-with-at-least-thirty-two-characters',
    hostname: '127.0.0.1', port: 0, assets,
  });
  cleanups.push(() => hosted.stop(true));
  for (const target of [{ port: local.port, headers: new Headers() }, { port: hosted.port, headers: new Headers({ Host: 'assets.test' }) }]) {
    for (const path of ['/settings', '/settings/', '/reviews', '/reviews/abc.1', '/reviews/abc.1/overview', '/publications/saved']) {
      const response = await fetch(`http://127.0.0.1:${target.port}${path}`, { headers: target.headers });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toContain('text/html');
      expect(await response.text()).toBe('<main>Preflight ✓</main>');
    }
    for (const path of ['/api', '/api/v1/missing', '/assets/missing.js']) {
      const response = await fetch(`http://127.0.0.1:${target.port}${path}`, { headers: target.headers });
      expect(response.status).toBeGreaterThanOrEqual(400);
      expect(response.headers.get('content-type')).not.toContain('text/html');
    }
    for (const [path, image] of Object.entries(images)) {
      const response = await fetch(`http://127.0.0.1:${target.port}${path}`, { headers: target.headers });
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe(image.type);
      expect(response.headers.get('cache-control')).toBe('no-store');
      expect(Buffer.from(await response.arrayBuffer())).toEqual(image.bytes);
    }
  }
});
