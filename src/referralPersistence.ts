import { doc, serverTimestamp, type Transaction } from 'firebase/firestore';
import { db } from './firebase';
import { planReferral, type ReferralCommand, type ReferralPerson } from './referralModel';

export const REFERRAL_COLLECTION = 'referral_people';
export const referralDocument = (code: string) => doc(db, REFERRAL_COLLECTION, code);

export function readReferralPerson(data: Record<string, unknown>, fiscalCode: string): ReferralPerson {
  const { firstName, lastName, email, phone, isReferrer, referrerCode, tracking, manualProductIds } = data as ReferralPerson;
  return {
    fiscalCode, firstName, lastName, email, phone, isReferrer, referrerCode,
    ...(tracking && { tracking }),
    ...(manualProductIds && { manualProductIds }),
  };
}

export async function planReferralTransaction(transaction: Transaction, command: ReferralCommand, keepExistingTracking = false) {
  return planReferral(command, async code => {
    const snapshot = await transaction.get(referralDocument(code));
    return snapshot.exists() ? readReferralPerson(snapshot.data(), code) : undefined;
  }, keepExistingTracking);
}

export function writeReferralPeople(transaction: Transaction, people: ReferralPerson[]) {
  for (const person of people) transaction.set(referralDocument(person.fiscalCode), { ...person, updatedAt: serverTimestamp() });
}
