import { collection, doc, getDoc, getDocs, onSnapshot, query, runTransaction, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import { auth, db } from './firebase';
import { getAuthorizedEmployee } from './constants';
import { isValidFiscalCode, normalizeFiscalCode } from './negotiationModel';
import { findNegotiationCustomer } from './negotiations';
import { hasReferralAccess, mergeReferralTracking, type ReferralStore } from './referralModel';
import { REFERRAL_COLLECTION, planReferralTransaction, readReferralPerson, referralDocument, writeReferralPeople } from './referralPersistence';
import { detectSferaProducts, validateManualReferralProducts } from './referralOwnedProducts';

const SFERA_PRODUCT_FIELDS = [
  ['new_clients', 'coverages'],
  ['expiration_records', 'policyType'],
] as const;

export const referralStore: ReferralStore = {
  subscribe(onData, onError) {
    return onSnapshot(collection(db, REFERRAL_COLLECTION), snapshot => {
      onData(snapshot.docs.map(item => readReferralPerson(item.data(), item.id)));
    }, onError);
  },

  async lookup(fiscalCode) {
    if (!isValidFiscalCode(fiscalCode)) return null;
    const snapshot = await getDoc(referralDocument(fiscalCode));
    if (snapshot.exists()) return { ...readReferralPerson(snapshot.data(), snapshot.id), existing: true };
    return findNegotiationCustomer(fiscalCode);
  },

  save(command) {
    return runTransaction(db, async transaction => {
      const { referrer, writes } = await planReferralTransaction(transaction, command);
      writeReferralPeople(transaction, writes);
      return referrer;
    });
  },

  async updateTracking(fiscalCode, changes) {
    const ref = referralDocument(fiscalCode);
    return runTransaction(db, async transaction => {
      const data = (await transaction.get(ref)).data();
      if (!data?.referrerCode) throw new Error('Cliente segnalato non trovato.');
      const person = readReferralPerson(data, fiscalCode);
      const tracking = mergeReferralTracking(person.tracking, changes);
      transaction.update(ref, { tracking, updatedAt: serverTimestamp() });
      return tracking;
    });
  },

  async readSferaProducts(fiscalCode) {
    const code = normalizeFiscalCode(fiscalCode);
    if (!isValidFiscalCode(code)) throw new Error('Codice fiscale del referrer non valido.');
    const email = auth.currentUser?.email;
    const employee = getAuthorizedEmployee(email);
    if (!hasReferralAccess(email) || !employee?.sourceCodes.length) throw new Error('Accesso alle estrazioni non autorizzato.');
    const filters = [where('fiscalCode', '==', code), where('sourceCode', 'in', employee.sourceCodes)];
    const results = await Promise.allSettled(SFERA_PRODUCT_FIELDS.map(async ([name, field]) => {
      const snapshot = await getDocs(query(collection(db, name), ...filters));
      return snapshot.docs.map(record => record.data()[field]);
    }));
    if (results.every(result => result.status === 'rejected')) throw new Error('Lettura delle estrazioni non disponibile.');
    const values = results.flatMap(result => result.status === 'fulfilled' ? result.value : []);
    return { ...detectSferaProducts(values), incomplete: results.some(result => result.status === 'rejected') };
  },

  async saveManualProducts(fiscalCode, productIds) {
    await updateDoc(referralDocument(fiscalCode), { manualProductIds: validateManualReferralProducts(productIds), updatedAt: serverTimestamp() });
  },
};
