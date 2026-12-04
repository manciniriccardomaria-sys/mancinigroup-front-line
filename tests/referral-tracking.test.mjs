import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['src/referralModel.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
const { mergeReferralTracking } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
);

test('a product change preserves the current contact and outcome', () => {
  const current = { productId: 'smeg', contactStatus: 'contattato', outcome: 'ok' };
  assert.deepEqual(mergeReferralTracking(current, { productId: 'prevUltraCasa' }), { ...current, productId: 'prevUltraCasa' });
  assert.deepEqual(mergeReferralTracking(undefined, { productId: 'smeg' }), {
    productId: 'smeg', contactStatus: 'da_contattare', outcome: 'open',
  });
});

test('returning to Da contattare clears the previous outcome and prevents setting a new one', () => {
  const current = { productId: 'smeg', contactStatus: 'contattato', outcome: 'ko' };
  const updated = mergeReferralTracking(current, { contactStatus: 'da_contattare' });
  assert.deepEqual(updated, { ...current, contactStatus: 'da_contattare', outcome: 'open' });
  assert.throws(() => mergeReferralTracking(updated, { outcome: 'ok' }), /contattato/);
});
