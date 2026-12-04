import { REFERRAL_PRODUCTS } from './referralModel';

export const REFERRER_PRODUCT_OPTIONS = [
  ...REFERRAL_PRODUCTS,
  { id: 'allianzBonusMalus', label: 'Allianz Bonus Malus' },
  { id: 'allianzLithium', label: 'Allianz Lithium' },
  { id: 'nuova4r', label: 'Nuova 4R' },
  { id: 'infortuniCircolazione', label: 'Infortuni da circolazione' },
  { id: 'catastrofiNaturaliImpresa', label: 'Catastrofi naturali impresa' },
].sort((a, b) => a.label.localeCompare(b.label, 'it'));

export type ReferralSferaProducts = {
  productIds: string[];
  unrecognized: string[];
  incomplete: boolean;
};

const normalizeProduct = (value: string) => value.normalize('NFKD').toUpperCase().replace(/[^A-Z0-9]/g, '');
const sferaProducts = new Map(REFERRER_PRODUCT_OPTIONS.map(({ id, label }) => [normalizeProduct(label), id]));
for (const [label, id] of [
  ['BONUS MALUS', 'allianzBonusMalus'],
  ['AUTO', 'prevMotorSe'],
  ['RCA', 'prevMotorSe'],
  ['R.C. AUTO', 'prevMotorSe'],
  ['ALLIANZ ULTRA SALUTE', 'prevUltraSalute'],
  ['ALLIANZ ULTRA CASA E PATRIMONIO', 'prevUltraCasa'],
  ['ULTRA CASA E PATRIMONIO', 'prevUltraCasa'],
  ['ALLIANZ ULTRA IMPRESA', 'prevUltraImpresa'],
]) sferaProducts.set(normalizeProduct(label), id);

export function detectSferaProducts(values: readonly unknown[]): Omit<ReferralSferaProducts, 'incomplete'> {
  const found = new Set<string>();
  const unrecognized = new Map<string, string>();
  for (const value of values) {
    if (typeof value !== 'string') continue;
    for (const part of value.split(/\s+[-–—]\s+|[\r\n;|]+/)) {
      const label = part.trim().replace(/\s+[-–—]$/, '');
      const token = normalizeProduct(label);
      if (!token) continue;
      const id = sferaProducts.get(token);
      if (id) found.add(id);
      else if (!unrecognized.has(token)) unrecognized.set(token, label);
    }
  }
  return {
    productIds: REFERRER_PRODUCT_OPTIONS.filter(product => found.has(product.id)).map(product => product.id),
    unrecognized: [...unrecognized.values()].sort((a, b) => a.localeCompare(b, 'it')),
  };
}

export function validateManualReferralProducts(ids: readonly string[]): string[] {
  if (!Array.isArray(ids) || ids.some(id => !REFERRER_PRODUCT_OPTIONS.some(product => product.id === id))) {
    throw new Error('Seleziona i prodotti dall’elenco.');
  }
  return REFERRER_PRODUCT_OPTIONS.filter(product => ids.includes(product.id)).map(product => product.id);
}
