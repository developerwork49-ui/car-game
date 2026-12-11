// Bundles src/ into dist/ with esbuild (a single native binary, ~50 MB RAM).
// Usage: node scripts/build-web.mjs           -> production build
//        node scripts/build-web.mjs --serve   -> dev server on :8080 with rebuild-on-request
import * as esbuild from 'esbuild';
import { cpSync, existsSync, mkdirSync, rmSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dist = join(root, 'dist');
const serve = process.argv.includes('--serve');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const options = {
  entryPoints: [join(root, 'src/main.js')],
  bundle: true,
  format: 'iife',
  target: ['chrome80', 'safari14'],
  outfile: join(dist, 'game.js'),
  minify: !serve,
  sourcemap: serve ? 'inline' : false,
  legalComments: 'none',
  define: { __VERSION__: JSON.stringify(pkg.version), __DEV__: JSON.stringify(serve) },
  logLevel: 'warning',
};

rmSync(dist, { recursive: true, force: true });
mkdirSync(dist, { recursive: true });
cpSync(join(root, 'web'), dist, { recursive: true });

// Runtime art (built by `npm run assets`) + the Basis transcoder for KTX2.
// Without assets/build the game runs in its procedural fallback mode.
const assetBuild = join(root, 'assets/build');
if (existsSync(join(assetBuild, 'catalog.json'))) {
  // Copy only what the catalog references: stale outputs from older asset
  // builds (e.g. the pre-1.2 wall texture arrays) never reach the APK.
  const catalog = JSON.parse(readFileSync(join(assetBuild, 'catalog.json'), 'utf8'));
  const files = new Set();
  const walk = (o) => {
    if (!o || typeof o !== 'object') return;
    if (typeof o.path === 'string') files.add(o.path);
    for (const v of Object.values(o)) walk(v);
  };
  walk(catalog);
  mkdirSync(join(dist, 'assets'), { recursive: true });
  cpSync(join(assetBuild, 'catalog.json'), join(dist, 'assets/catalog.json'));
  let copied = 0;
  for (const f of files) {
    const src = join(assetBuild, f);
    if (!existsSync(src)) throw new Error(`catalog references missing asset ${f}`);
    mkdirSync(dirname(join(dist, 'assets', f)), { recursive: true });
    cpSync(src, join(dist, 'assets', f));
    copied++;
  }
  console.log(`copied ${copied} catalog assets -> dist/assets`);
  cpSync(join(root, 'node_modules/three/examples/jsm/libs/basis'), join(dist, 'assets/basis'), { recursive: true });
} else console.warn('[build-web] assets/build missing: building without art assets (procedural fallback)');

if (serve) {
  const ctx = await esbuild.context(options);
  const { port } = await ctx.serve({ servedir: dist, port: 8080, host: '127.0.0.1' });
  console.log(`dev server: http://127.0.0.1:${port}/`);
} else {
  await esbuild.build(options);
  const html = readFileSync(join(dist, 'index.html'), 'utf8').replace(/__VERSION__/g, pkg.version);
  writeFileSync(join(dist, 'index.html'), html);
  const kb = (statSync(join(dist, 'game.js')).size / 1024).toFixed(0);
  console.log(`built dist/game.js (${kb} KB)`);
}
