// The whole game must bundle cleanly (catches syntax/import errors in modules
// that unit tests don't import, e.g. rendering-only code).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as esbuild from 'esbuild';

test('game bundles without errors', async () => {
  const r = await esbuild.build({
    entryPoints: ['src/main.js'],
    bundle: true,
    write: false,
    format: 'iife',
    target: ['chrome80'],
    define: { __VERSION__: '"test"', __DEV__: 'false' },
    logLevel: 'silent',
  });
  assert.equal(r.errors.length, 0);
  assert.ok(r.outputFiles[0].text.length > 100000);
});
