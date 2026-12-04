import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';

const bundle = await build({ entryPoints: ['src/referralOwnedProducts.ts'], bundle: true, write: false, platform: 'node', format: 'esm' });
const { detectSferaProducts, validateManualReferralProducts } = await import(
  `data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`
);

test('matches Sfera product names exactly, preserves Motor variants and deduplicates repeated coverages', () => {
  const products = detectSferaProducts([
    'ALLIANZ BONUS MALUS - ALLIANZ BONUS MALUS - ALLIANZ ULTRA CASA E PATRIMONIO -',
    'ALLIANZ LITHIUM - INFORTUNI DA CIRCOLAZIONE -',
    'Nuova 4R; R.C. AUTO',
    'Ramo Salute',
  ]);
  assert.deepEqual(new Set(products.productIds), new Set([
    'allianzBonusMalus', 'allianzLithium', 'nuova4r', 'prevMotorSe', 'infortuniCircolazione', 'prevUltraCasa',
  ]));
  assert.deepEqual(products.unrecognized, ['Ramo Salute']);
});

test('manual selections deduplicate catalog products and reject unknown IDs', () => {
  assert.deepEqual(validateManualReferralProducts(['contattiProtection', 'contattiProtection']), ['contattiProtection']);
  assert.deepEqual(validateManualReferralProducts([]), []);
  assert.throws(() => validateManualReferralProducts(['not-a-product']), /prodotti/);
});
