import { isValidFiscalCode, normalizeFiscalCode, type NegotiationStatus } from './negotiationModel';
import { PILOT_PROMOTION_CATEGORIES } from './pilotReportCatalog';
import { getAuthorizedEmployee } from './constants';
import type { ReferralSferaProducts } from './referralOwnedProducts';

export const DEFAULT_REFEREE_SLOTS = 3;

export function hasReferralAccess(email: string | null | undefined): boolean {
  return getAuthorizedEmployee(email)?.referralsEnabled === true;
}

export const REFERRAL_PRODUCTS = PILOT_PROMOTION_CATEGORIES
  .filter(category => category.id !== 'recensioni')
  .map(({ id, label }) => ({ id, label }));

export const REFERRAL_CONTACT_LABELS = { da_contattare: 'Da contattare', contattato: 'Contattato' };
export const REFERRAL_OUTCOME_LABELS: Record<NegotiationStatus, string> = { open: 'Da definire', ok: 'OK', ko: 'KO' };

export type ReferralTracking = {
  productId: string;
  contactStatus: keyof typeof REFERRAL_CONTACT_LABELS;
  outcome: NegotiationStatus;
};

export const DEFAULT_REFERRAL_TRACKING: ReferralTracking = { productId: '', contactStatus: 'da_contattare', outcome: 'open' };

export type ReferralIdentity = {
  fiscalCode: string;
  firstName: string;
  lastName: string;
  phone: string;
  email: string;
};

export type ReferralPerson = ReferralIdentity & {
  isReferrer: boolean;
  referrerCode: string;
  tracking?: ReferralTracking;
  manualProductIds?: string[];
};

export type ReferralCommand = {
  referrer: ReferralIdentity;
  referee?: ReferralIdentity;
  tracking?: ReferralTracking;
};

export type ReferralLookup = {
  firstName: string;
  lastName: string;
  phone?: string;
  email?: string;
  existing?: boolean;
  isReferrer?: boolean;
  notice?: string;
};

export type ReferralStore = {
  subscribe: (onData: (people: ReferralPerson[]) => void, onError: () => void) => () => void;
  lookup: (fiscalCode: string) => Promise<ReferralLookup | null>;
  save: (command: ReferralCommand) => Promise<ReferralPerson>;
  updateTracking: (fiscalCode: string, changes: Partial<ReferralTracking>) => Promise<ReferralTracking>;
  readSferaProducts: (fiscalCode: string) => Promise<ReferralSferaProducts>;
  saveManualProducts: (fiscalCode: string, productIds: string[]) => Promise<void>;
};

export function referralProductLabel(productId: string): string {
  return REFERRAL_PRODUCTS.find(product => product.id === productId)?.label ?? 'Prodotto da definire';
}

export function promotionReferralCommand(
  referrer: ReferralIdentity,
  customer: Pick<ReferralIdentity, 'fiscalCode' | 'firstName' | 'lastName'> & Partial<Pick<ReferralIdentity, 'phone' | 'email'>>,
  categoryId: string,
): ReferralCommand {
  const productId = REFERRAL_PRODUCTS.find(product => product.id === categoryId)?.id ?? '';
  return { referrer, referee: { ...customer, email: customer.email?.trim() ?? '', phone: customer.phone?.trim() ?? '' }, tracking: { ...DEFAULT_REFERRAL_TRACKING, productId } };
}

export function validateReferralTracking({ productId, contactStatus, outcome }: ReferralTracking): ReferralTracking {
  if (typeof productId !== 'string' || (productId && !REFERRAL_PRODUCTS.some(product => product.id === productId))) {
    throw new Error('Seleziona un prodotto dall’elenco.');
  }
  if (!Object.hasOwn(REFERRAL_CONTACT_LABELS, contactStatus) || !Object.hasOwn(REFERRAL_OUTCOME_LABELS, outcome) ||
      (contactStatus === 'da_contattare' && outcome !== 'open')) {
    throw new Error('Imposta il cliente come contattato prima di registrare l’esito.');
  }
  return { productId, contactStatus, outcome };
}

export function mergeReferralTracking(current: ReferralTracking | undefined, changes: Partial<ReferralTracking>): ReferralTracking {
  const tracking = { ...(current ?? DEFAULT_REFERRAL_TRACKING), ...changes };
  if (changes.contactStatus === 'da_contattare' && changes.outcome === undefined) tracking.outcome = 'open';
  return validateReferralTracking(tracking);
}

const evenCharacters = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
// DM 23 dicembre 1976, art. 7. The table applies to odd positions (one-based).
const oddValues = [1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 1, 0, 5, 7, 9, 13, 15, 17, 19, 21, 2, 4, 18, 20, 11, 3, 6, 8, 12, 14, 16, 10, 22, 25, 24, 23];

export function fiscalCodeCheckCharacter(prefix: string): string {
  const total = [...prefix].reduce((sum, character, index) => {
    const position = evenCharacters.indexOf(character);
    const evenValue = position < 10 ? position : position - 10;
    return sum + (index % 2 === 0 ? oddValues[position] : evenValue);
  }, 0);
  return String.fromCharCode(65 + total % 26);
}

export function isReferralFiscalCode(value: string): boolean {
  return isValidFiscalCode(value) && fiscalCodeCheckCharacter(value.slice(0, 15)) === value[15];
}

export function referralName({ firstName, lastName }: ReferralIdentity): string {
  return `${firstName} ${lastName}`;
}

function normalizeIdentity(input: ReferralIdentity): ReferralIdentity {
  const fiscalCode = normalizeFiscalCode(input.fiscalCode);
  const firstName = input.firstName.trim();
  const lastName = input.lastName.trim();
  const phone = input.phone.trim();
  const email = input.email.trim();
  if (!isReferralFiscalCode(fiscalCode)) throw new Error('Controlla il codice fiscale e il suo carattere finale.');
  if (!firstName || !lastName || firstName.length > 99 || lastName.length > 99) {
    throw new Error('Inserisci nome e cognome, con un massimo di 99 caratteri ciascuno.');
  }
  if (phone.length > 40 || email.length > 150 || (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
    throw new Error('Controlla il telefono e l’indirizzo email.');
  }
  return { fiscalCode, firstName, lastName, phone, email };
}

export function normalizeReferralCommand(command: ReferralCommand): ReferralCommand {
  const referrer = normalizeIdentity(command.referrer);
  const referee = command.referee && normalizeIdentity(command.referee);
  if (referrer.fiscalCode === referee?.fiscalCode) throw new Error('Il referrer e il cliente segnalato devono avere CF diversi.');
  const tracking = referee && command.tracking ? validateReferralTracking(command.tracking) : undefined;
  return { referrer, referee, tracking };
}

export async function planReferral(
  input: ReferralCommand,
  read: (fiscalCode: string) => Promise<ReferralPerson | undefined>,
  keepExistingTracking = false,
): Promise<{ referrer: ReferralPerson; writes: ReferralPerson[] }> {
  const { referrer, referee, tracking } = normalizeReferralCommand(input);
  const [existingReferrer, existingReferee] = await Promise.all([
    read(referrer.fiscalCode),
    referee && read(referee.fiscalCode),
  ]);
  const parent: ReferralPerson = { ...referrer, referrerCode: '', ...existingReferrer, isReferrer: true };
  const writes = existingReferrer?.isReferrer ? [] : [parent];
  if (!referee) return { referrer: parent, writes };

  if (existingReferee?.referrerCode === parent.fiscalCode) {
    if (tracking) {
      const current = existingReferee.tracking;
      if (!current) writes.push({ ...existingReferee, tracking });
      else if (!keepExistingTracking && (current.productId !== tracking.productId || current.contactStatus !== tracking.contactStatus || current.outcome !== tracking.outcome)) {
        throw new Error('Segnalazione già presente. Apri la scheda del cliente in Referral per aggiornare la trattativa.');
      }
    }
    return { referrer: parent, writes };
  }
  if (existingReferee?.referrerCode) throw new Error('Questo cliente risulta già segnalato da un altro referrer.');

  if (existingReferee) {
    // Read each ancestor in the transaction so concurrent changes also recheck the branch.
    const visited = new Set([referee.fiscalCode]);
    let ancestor: ReferralPerson | undefined = parent;
    while (ancestor) {
      if (visited.has(ancestor.fiscalCode)) throw new Error('Il collegamento creerebbe un ciclo nell’albero.');
      visited.add(ancestor.fiscalCode);
      ancestor = ancestor.referrerCode ? await read(ancestor.referrerCode) : undefined;
    }
  }
  writes.push({ ...referee, isReferrer: false, ...existingReferee, referrerCode: parent.fiscalCode, tracking: tracking ?? DEFAULT_REFERRAL_TRACKING });
  return { referrer: parent, writes };
}
