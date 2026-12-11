// Headless visual test: loads dist/ in Chromium (SwiftShader WebGL), runs an
// optional scenario script inside the page, captures screenshots and reports
// console errors + frame timing.
//
// Usage: node scripts/shot.mjs <outDir> [scenario.json]
// Scenario: [{ "eval": "js", "wait": ms, "shot": "name" }, ...]
import { chromium } from 'playwright-core';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = resolve(process.argv[2] || 'build/shots');
const scenario = process.argv[3] ? JSON.parse(readFileSync(process.argv[3], 'utf8')) : [{ wait: 3000, shot: 'default' }];
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  executablePath: process.env.CHROMIUM || '/usr/bin/chromium',
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox', '--disable-dev-shm-usage', '--autoplay-policy=no-user-gesture-required'],
});
const mobile = !!process.env.MOBILE;
const page = await browser.newPage(mobile
  ? { viewport: { width: 800, height: 380 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, userAgent: 'Mozilla/5.0 (Linux; Android 13; Pixel 6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36' }
  : { viewport: { width: Number((process.env.VIEW || '960x540').split('x')[0]), height: Number((process.env.VIEW || '960x540').split('x')[1]) }, deviceScaleFactor: 1 });
const errors = [];
page.on('console', (m) => {
  if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`);
  else if (process.env.VERBOSE) console.log('[page]', m.text());
});
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}\n${e.stack || ''}`));

// Optional settings override, e.g. SETTINGS='{"quality":"low"}'
if (process.env.SETTINGS) {
  await page.addInitScript((settings) => {
    const key = 'solacebay.save.v1';
    let save = {};
    try { save = JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { /* fresh */ }
    save.settings = { ...(save.settings || {}), ...JSON.parse(settings) };
    localStorage.setItem(key, JSON.stringify(save));
  }, process.env.SETTINGS);
}
// Serve dist/ from the same virtual origin the Android shell uses.
const ORIGIN = 'https://appassets.androidplatform.net';
const MIME = { html: 'text/html', js: 'text/javascript', css: 'text/css', json: 'application/json', wasm: 'application/wasm', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml', glb: 'model/gltf-binary', ktx2: 'image/ktx2' };
await page.route(ORIGIN + '/**', async (route) => {
  const rel = decodeURIComponent(new URL(route.request().url()).pathname).replace(/^\/www\//, '');
  const file = join(root, 'dist', rel);
  if (rel.includes('..') || !existsSync(file)) return route.fulfill({ status: 404, body: 'not found' });
  return route.fulfill({ status: 200, body: readFileSync(file), headers: { 'content-type': MIME[file.split('.').pop()] || 'application/octet-stream' } });
});
const url = ORIGIN + '/www/index.html' + (process.env.QUERY || '');
await page.goto(url);
await page.waitForFunction(() => (window.__game && window.__game.state !== 'loading') || window.__bootError, null, { timeout: 120000 }).catch((e) => errors.push('load timeout ' + e.message));
for (const step of scenario) {
  if (step.eval) {
    try {
      const r = await page.evaluate(step.eval);
      if (r !== undefined) console.log('eval:', typeof r === 'string' ? r : JSON.stringify(r));
    } catch (e) {
      errors.push(`[eval] ${e.message}`);
    }
  }
  if (step.wait) await page.waitForTimeout(step.wait);
  if (step.shot) {
    const jpg = step.shot.endsWith('.jpg');
    await page.screenshot({ path: join(outDir, jpg ? step.shot : `${step.shot}.png`), timeout: 400000, ...(jpg ? { type: 'jpeg', quality: 82 } : {}) });
    console.log('shot', step.shot);
  }
}
const info = await page.evaluate(() => {
  const g = window.__game;
  if (!g) return null;
  const r = g.renderer.info;
  return { fps: g.perf.fps, scale: g.perf.scale, calls: r.render.calls, tris: r.render.triangles, geos: r.memory.geometries, tex: r.memory.textures, state: g.state };
}).catch(() => null);
console.log('info', JSON.stringify(info));
if (errors.length) console.log('ERRORS:\n' + errors.slice(0, 20).join('\n'));
else console.log('no console errors');
await browser.close();
