import {
  collection, doc, getDoc, getDocs, limit, onSnapshot, query,
  runTransaction, serverTimestamp, updateDoc, where,
} from 'firebase/firestore';
import { auth, db } from './firebase';
import { DAILY_REPORTS_COLLECTION, getAuthorizedEmployee, getReportCategoryValue, type DailyReport } from './constants';
import { getItalyDate } from './lib/utils';
import { SOURCE_DIRECTORY } from './sourceDirectory';
import { CUSTOMER_REGISTRY_COLLECTION } from './customerRegistryModel';
import { PILOT_PROMOTION_CATEGORIES, PILOT_REPORT_CATEGORIES } from './pilotReportCatalog';
import { hasReferralAccess, promotionReferralCommand, type ReferralIdentity } from './referralModel';
import { planReferralTransaction, writeReferralPeople } from './referralPersistence';
import {
  customerMatchFromRecord, hasNegotiationsAccess, isCalendarDate, isCustomerActivityCategory, isProposalCategory, isValidFiscalCode, isValidVatNumber,
  MOTOR_PROPOSAL_CATEGORY_ID, NEGOTIATIONS_COLLECTION, NEGOTIATION_CUSTOMERS_COLLECTION, normalizeFiscalCode, normalizeVehiclePlate,
  VITARIV_DELIVERIES_COLLECTION, validateCustomer,
  type CustomerDetails, type CustomerMatch, type MotorQuoteDetails, type Negotiation, type NegotiationStatus,
} from './negotiationModel';

function requireNegotiationsUser() {
  const user = auth.currentUser;
  const employee = getAuthorizedEmployee(user?.email);
  if (!user || !employee || !hasNegotiationsAccess(user.email)) throw new Error('Funzione riservata ai profili abilitati.');
  return { user, employee };
}

export function createNegotiationId(): string {
  const { user } = requireNegotiationsUser();
  return `${user.uid}_${doc(collection(db, NEGOTIATIONS_COLLECTION)).id}`;
}

async function findCustomerRecord(uid: string, identifier: string) {
  const saved = await getDoc(doc(db, NEGOTIATION_CUSTOMERS_COLLECTION, `${uid}_${identifier}`));
  if (saved.exists()) return saved.data();
  const registry = await getDoc(doc(db, CUSTOMER_REGISTRY_COLLECTION, identifier));
  return registry.data();
}

export async function findNegotiationCompany(vatNumber: string) {
  const { user } = requireNegotiationsUser();
  if (!isValidVatNumber(vatNumber)) return null;
  const record = await findCustomerRecord(user.uid, vatNumber);
  if (!record || record.identifierKind !== 'company') return null;
  if (record.hasConflicts === true) return {
    companyName: '',
    notice: 'La partita IVA è associata a più anagrafiche. Verifica il cliente e inserisci il nome dell’azienda.',
  };
  const companyName = record.companyName ?? record.clientName;
  return typeof companyName === 'string' && companyName.trim() ? { companyName: companyName.trim(), notice: '' } : null;
}

export async function findNegotiationCustomer(fiscalCode: string): Promise<CustomerMatch | null> {
  const { user } = requireNegotiationsUser();
  const normalized = normalizeFiscalCode(fiscalCode);
  if (!isValidFiscalCode(normalized)) return null;
  const record = await findCustomerRecord(user.uid, normalized);
  if (record) return customerMatchFromRecord(record);

  const snapshots = await Promise.allSettled(['new_clients', 'call_tasks', 'expiration_records'].map(name =>
    getDocs(query(collection(db, name), where('fiscalCode', '==', normalized), limit(10)))
  ));
  const matches = snapshots.flatMap(result => result.status === 'fulfilled' ? result.value.docs.map(item => customerMatchFromRecord(item.data())) : []);
  if (matches.length === 0) {
    const failed = snapshots.find(result => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
    return null;
  }
  const preferred = matches.find(match => match.birthDate) || matches[0];
  return {
    ...preferred,
    firstName: preferred.firstName || matches.find(match => match.firstName)?.firstName || '',
    lastName: preferred.lastName || matches.find(match => match.lastName)?.lastName || '',
  };
}

type CustomerActivityInput = {
  id: string;
  customer: CustomerDetails;
  categoryId: string;
  proposalLabel: string;
  proposalDate: string;
  sourceCode: string;
  sourceName: string;
  referrer?: ReferralIdentity;
};

export async function savePromotionActivity(input: CustomerActivityInput & MotorQuoteDetails): Promise<void> {
  if (!PILOT_PROMOTION_CATEGORIES.some(category => category.id === input.categoryId)) {
    throw new Error('Seleziona un’attività di Promozione.');
  }
  if (input.proposalDate !== getItalyDate()) throw new Error('È cambiata la giornata. Riapri la scheda cliente per aggiornare la data.');
  if (input.categoryId === 'vitarivConsegna') return saveVitarivDelivery(input);
  if (isProposalCategory(input.categoryId)) return saveNegotiation(input);
  if (!input.referrer) return adjustDetailedReportCount(input.categoryId, 1);
  await savePromotionReferralCount(input, input.referrer);
}

export async function saveNegotiation(input: CustomerActivityInput & MotorQuoteDetails): Promise<void> {
  if (!isProposalCategory(input.categoryId)) throw new Error('Questa attività non prevede una proposta.');
  const motorDetails: MotorQuoteDetails = {};
  const plate = input.vehiclePlate?.trim();
  const startDate = input.coverageStartDate;
  if ((plate || startDate) && input.categoryId !== MOTOR_PROPOSAL_CATEGORY_ID) {
    throw new Error('Targa e decorrenza si possono inserire solo nei preventivi Motor.');
  }
  if (plate) {
    const normalizedPlate = normalizeVehiclePlate(plate);
    if (!/^[A-Z0-9]{2,12}$/.test(normalizedPlate)) throw new Error('Inserisci una targa da 2 a 12 lettere o numeri.');
    motorDetails.vehiclePlate = normalizedPlate;
  }
  if (startDate) {
    if (!isCalendarDate(startDate)) throw new Error('Inserisci una data di decorrenza valida.');
    motorDetails.coverageStartDate = startDate;
  }
  await saveCustomerActivity(input, false, motorDetails);
}

export async function saveVitarivDelivery(input: CustomerActivityInput): Promise<void> {
  if (input.categoryId !== 'vitarivConsegna') throw new Error('Seleziona la consegna Vitariv.');
  if (input.customer.identifierKind === 'company') throw new Error('Seleziona una persona fisica per la consegna Vitariv.');
  await saveCustomerActivity(input, true);
}

async function saveCustomerActivity(input: CustomerActivityInput, delivery: boolean, motorDetails: MotorQuoteDetails = {}): Promise<void> {
  const { user, employee } = requireNegotiationsUser();
  const today = getItalyDate();
  const details = input.customer;
  const customer: CustomerDetails = details.identifierKind === 'company' ? {
    identifierKind: 'company',
    vatNumber: details.vatNumber.trim(),
    companyName: details.companyName.trim(),
  } : {
    fiscalCode: normalizeFiscalCode(details.fiscalCode),
    firstName: details.firstName.trim(),
    lastName: details.lastName.trim(),
    birthDate: details.birthDate,
  };
  const validation = validateCustomer(customer, today);
  if (validation) throw new Error(validation);
  if (input.proposalDate !== today) throw new Error('È cambiata la giornata. Riapri la scheda cliente per aggiornare la data.');
  if (!employee.sourceCodes.includes(input.sourceCode) || !SOURCE_DIRECTORY.some(source => source.code === input.sourceCode && source.name === input.sourceName)) {
    throw new Error('Seleziona una fonte assegnata al tuo account.');
  }
  if (input.referrer && !hasReferralAccess(user.email)) throw new Error('Accesso a Referral non autorizzato.');
  const referralCommand = input.referrer
    ? promotionReferralCommand(input.referrer, requirePersonalReferralCustomer(customer), input.categoryId)
    : undefined;
  const dealRef = doc(db, delivery ? VITARIV_DELIVERIES_COLLECTION : NEGOTIATIONS_COLLECTION, input.id);
  const reportRef = doc(db, DAILY_REPORTS_COLLECTION, `${user.uid}_${today}`);
  const identifier = customer.identifierKind === 'company' ? customer.vatNumber : customer.fiscalCode;
  const customerRef = doc(db, NEGOTIATION_CUSTOMERS_COLLECTION, `${user.uid}_${identifier}`);

  // A single commit links the activity, customer and counter. A retry uses the same ID.
  await runTransaction(db, async transaction => {
    const existingDeal = await transaction.get(dealRef);
    if (existingDeal.exists()) return;
    const reportSnapshot = await transaction.get(reportRef);
    const report = reportSnapshot.exists() ? reportSnapshot.data() as Partial<DailyReport> : {};
    const referral = referralCommand && await planReferralTransaction(transaction, referralCommand, true);
    if (referral) writeReferralPeople(transaction, referral.writes);
    transaction.set(dealRef, {
      ...customer,
      ...(referral && { referrerCode: referral.referrer.fiscalCode }),
      ownerUid: user.uid,
      ownerName: employee.name,
      sourceCode: input.sourceCode,
      sourceName: input.sourceName,
      categoryId: input.categoryId,
      ...(delivery
        ? { activityLabel: input.proposalLabel, activityDate: today }
        : { proposalLabel: input.proposalLabel, proposalDate: today, status: 'open', ...motorDetails }),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
    transaction.set(customerRef, { ...customer, ownerUid: user.uid, updatedAt: serverTimestamp() });
    transaction.set(reportRef, {
      userId: user.uid,
      userName: employee.name,
      date: today,
      values: {
        ...(report.values || {}),
        [input.categoryId]: getReportCategoryValue(report, input.categoryId) + 1,
      },
    }, { merge: true });
  });
}

function requirePersonalReferralCustomer(customer: CustomerDetails) {
  if (customer.identifierKind === 'company') throw new Error('Per collegare un referral, seleziona un cliente con codice fiscale personale.');
  return customer;
}

async function savePromotionReferralCount(input: CustomerActivityInput, referrer: ReferralIdentity): Promise<void> {
  const { user, employee } = requireNegotiationsUser();
  if (!hasReferralAccess(user.email)) throw new Error('Accesso a Referral non autorizzato.');
  const customer = requirePersonalReferralCustomer(input.customer);
  const today = input.proposalDate;
  const marker = doc(db, 'promotion_referral_counts', input.id);
  const reportRef = doc(db, DAILY_REPORTS_COLLECTION, `${user.uid}_${today}`);
  const fiscalCode = normalizeFiscalCode(customer.fiscalCode);
  await runTransaction(db, async transaction => {
    if ((await transaction.get(marker)).exists()) return;
    const reportSnapshot = await transaction.get(reportRef);
    const report = reportSnapshot.exists() ? reportSnapshot.data() as Partial<DailyReport> : {};
    const referral = await planReferralTransaction(transaction, promotionReferralCommand(referrer, customer, input.categoryId), true);
    writeReferralPeople(transaction, referral.writes);
    transaction.set(marker, {
      ownerUid: user.uid,
      categoryId: input.categoryId,
      activityDate: today,
      fiscalCode,
      referrerCode: referral.referrer.fiscalCode,
      createdAt: serverTimestamp(),
    });
    transaction.set(reportRef, {
      userId: user.uid,
      userName: employee.name,
      date: today,
      values: { ...(report.values || {}), [input.categoryId]: getReportCategoryValue(report, input.categoryId) + 1 },
    }, { merge: true });
  });
}

export function subscribeToNegotiations(onData: (items: Negotiation[]) => void, onError: (error: unknown) => void) {
  const { user } = requireNegotiationsUser();
  return onSnapshot(query(collection(db, NEGOTIATIONS_COLLECTION), where('ownerUid', '==', user.uid)), snapshot => {
    onData(snapshot.docs.map(item => ({ ...item.data(), id: item.id } as Negotiation)));
  }, onError);
}

export async function adjustDetailedReportCount(categoryId: string, delta: number): Promise<void> {
  const { user, employee } = requireNegotiationsUser();
  if (isCustomerActivityCategory(categoryId) || !PILOT_REPORT_CATEGORIES.some(category => category.id === categoryId) || ![1, -1].includes(delta)) {
    throw new Error('Voce non modificabile manualmente. Registra l’attività tramite la scheda cliente.');
  }
  const today = getItalyDate();
  const reportRef = doc(db, DAILY_REPORTS_COLLECTION, `${user.uid}_${today}`);
  await runTransaction(db, async transaction => {
    const snapshot = await transaction.get(reportRef);
    const report = snapshot.exists() ? snapshot.data() as Partial<DailyReport> : {};
    transaction.set(reportRef, {
      userId: user.uid,
      userName: employee.name,
      date: today,
      values: { ...(report.values || {}), [categoryId]: Math.max(0, getReportCategoryValue(report, categoryId) + delta) },
    }, { merge: true });
  });
}

export async function setNegotiationStatus(id: string, status: NegotiationStatus): Promise<void> {
  requireNegotiationsUser();
  await updateDoc(doc(db, NEGOTIATIONS_COLLECTION, id), { status, updatedAt: serverTimestamp() });
}

function errorCode(error: unknown): string {
  return typeof error === 'object' && error && 'code' in error ? String(error.code) : '';
}

export function getNegotiationErrorMessage(error: unknown): string {
  const code = errorCode(error);
  if (code.includes('permission-denied')) return 'Accesso ai dati non consentito per questo profilo.';
  if (code.includes('unavailable')) return 'Database non raggiungibile. Controlla la connessione e riprova.';
  return error instanceof Error ? error.message : 'Operazione non riuscita. Riprova.';
}
