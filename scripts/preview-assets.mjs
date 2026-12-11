// Renders an in-engine contact sheet of catalog models (vehicles, buildings…)
// to build/preview/<group>.png. Usage: node scripts/preview-assets.mjs vehicle
import * as esbuild from 'esbuild';
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'build/preview');
mkdirSync(out, { recursive: true });
await esbuild.build({ entryPoints: [join(root, 'tools/preview.js')], bundle: true, format: 'esm', outfile: join(out, 'preview.js'), logLevel: 'warning' });
writeFileSync(join(out, 'preview.html'), '<!doctype html><body style="margin:0"><script type="module" src="preview.js"></script>');
const group = process.argv[2] || 'vehicle';
const browser = await chromium.launch({ executablePath: '/usr/bin/chromium', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
page.on('console', (m) => { if (m.type() !== 'log') console.log('[page]', m.text()); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
const ORIGIN = 'https://appassets.androidplatform.net';
await page.route(ORIGIN + '/**', (route) => {
  const p = decodeURIComponent(new URL(route.request().url()).pathname);
  let file = p.startsWith('/assets/basis/') ? join(root, 'node_modules/three/examples/jsm/libs/basis', p.slice(14))
    : p.startsWith('/assets/') ? join(root, 'assets/build', p.slice(8)) : join(out, p.slice(1));
  if (!existsSync(file)) return route.fulfill({ status: 404, body: '' });
  const type = file.endsWith('.js') ? 'text/javascript' : file.endsWith('.wasm') ? 'application/wasm' : file.endsWith('.html') ? 'text/html' : 'application/octet-stream';
  return route.fulfill({ status: 200, body: readFileSync(file), headers: { 'content-type': type } });
});
await page.goto(`${ORIGIN}/preview.html?group=${group}`);
await page.waitForFunction(() => window.__done, null, { timeout: 180000 });
console.log(JSON.stringify(await page.evaluate(() => ({ done: window.__done, prep: window.__prep })), null, 0));
await page.screenshot({ path: join(out, `${group}.png`) });
await browser.close();
