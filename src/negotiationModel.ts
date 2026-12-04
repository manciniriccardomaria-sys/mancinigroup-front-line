import { differenceInCalendarDays, isValid, parseISO } from 'date-fns';
import { getAuthorizedEmployee } from './constants';

export const NEGOTIATIONS_COLLECTION = 'negotiation_test_deals';
export const NEGOTIATION_NOTES_MAX_LENGTH = 1000;
export const NEGOTIATION_CUSTOMERS_COLLECTION = 'negotiation_test_customers';
export const VITARIV_DELIVERIES_COLLECTION = 'negotiation_test_deliveries';
export const MOTOR_PROPOSAL_CATEGORY_ID = 'prevMotorSe';

export function hasNegotiationsAccess(email: string | null | undefined): boolean {
  return getAuthorizedEmployee(email)?.negotiationsEnabled === true;
}

// Deliveries are customer activities stored separately from proposals.
export const PROPOSAL_CATEGORY_IDS = [
  MOTOR_PROPOSAL_CATEGORY_ID, 'prevRetailSe', 'prevUltraSalute', 'prevUltraCasa', 'prevUltraImpresa',
  'smeg', 'longevityCare',
  'contattiFondoPensione', 'contattiProtection', 'contattiEnergia', 'contattiNoleggio',
] as const;

export function isProposalCategory(categoryId: string): boolean {
  return (PROPOSAL_CATEGORY_IDS as readonly string[]).includes(categoryId);
}

export function isCustomerActivityCategory(categoryId: string): boolean {
  return isProposalCategory(categoryId) || categoryId === 'vitarivConsegna';
}

export type NegotiationStatus = 'open' | 'ko' | 'ok';
export type NegotiationContacts = { phone?: string; email?: string };
export type PersonalCustomer = NegotiationContacts & {
  identifierKind?: 'person';
  fiscalCode: string;
  firstName: string;
  lastName: string;
  birthDate: string;
};
export type CompanyCustomer = {
  identifierKind: 'company';
  vatNumber: string;
  companyName: string;
};
export type CustomerDetails = PersonalCustomer | CompanyCustomer;
export type CustomerMatch = PersonalCustomer & {
  needsNameReview: boolean;
  originalName: string;
  notice?: string;
};
export type MotorQuoteDetails = {
  vehiclePlate?: string;
  coverageStartDate?: string;
};
export type Negotiation = CustomerDetails & MotorQuoteDetails & {
  id: string;
  ownerUid: string;
  ownerName: string;
  sourceCode: string;
  sourceName: string;
  categoryId: string;
  proposalLabel: string;
  proposalDate: string;
  status: NegotiationStatus;
  notes?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
};

export function normalizeFiscalCode(value: string): string {
  return value.replace(/\s+/g, '').toUpperCase();
}

export function normalizeVehiclePlate(value: string): string {
  return value.replace(/[\s-]+/g, '').toUpperCase();
}

export function isValidFiscalCode(value: string): boolean {
  // Includes the omocodia characters used in place of digits.
  return /^[A-Z]{6}[0-9LMNPQRSTUV]{2}[ABCDEHLMPRST][0-9LMNPQRSTUV]{2}[A-Z][0-9LMNPQRSTUV]{3}[A-Z]$/.test(value);
}

export function isValidVatNumber(value: string): boolean {
  return /^\d{11}$/.test(value);
}

export function isCalendarDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && isValid(parseISO(value));
}

function isValidPhone(value: string): boolean {
  return value.length <= 40 && /^[+\d(). /-]+$/.test(value) && /\d/.test(value);
}

function isValidEmail(value: string): boolean {
  return value.length <= 150 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

export function readNegotiationContacts(record: Record<string, unknown> | undefined): NegotiationContacts {
  const phone = typeof record?.phone === 'string' ? record.phone.trim() : '';
  const email = typeof record?.email === 'string' ? record.email.trim() : '';
  return {
    ...(isValidPhone(phone) && { phone }),
    ...(isValidEmail(email) && { email }),
  };
}

export function validateNegotiationContacts({ phone, email }: NegotiationContacts): string {
  if (phone?.trim() && !isValidPhone(phone.trim())) return 'Controlla il numero di telefono.';
  if (email?.trim() && !isValidEmail(email.trim())) return 'Controlla l’indirizzo email.';
  return '';
}

export function validateCustomer(customer: CustomerDetails, today: string): string {
  if (customer.identifierKind === 'company') {
    if (!isValidVatNumber(customer.vatNumber)) return 'Inserisci una partita IVA di 11 cifre.';
    if (!customer.companyName.trim() || customer.companyName.trim().length >= 250) return 'Inserisci il nome dell’azienda (fino a 249 caratteri).';
    return '';
  }
  if (!isValidFiscalCode(normalizeFiscalCode(customer.fiscalCode))) return 'Inserisci un codice fiscale di 16 caratteri valido.';
  if (!customer.firstName.trim() || !customer.lastName.trim()) return 'Inserisci nome e cognome del cliente.';
  if (customer.firstName.trim().length > 99 || customer.lastName.trim().length > 99) return 'Nome e cognome devono contenere meno di 100 caratteri.';
  if (!isCalendarDate(customer.birthDate) || customer.birthDate > today) return 'Inserisci una data di nascita valida, non futura.';
  return validateNegotiationContacts(customer);
}

export function daysSinceProposal(proposalDate: string, today: string): number {
  if (!isCalendarDate(proposalDate) || !isCalendarDate(today)) return 0;
  return Math.max(0, differenceInCalendarDays(parseISO(today), parseISO(proposalDate)));
}

export function customerMatchFromRecord(record: Record<string, unknown>): CustomerMatch {
  if (record.hasConflicts === true) return {
    fiscalCode: normalizeFiscalCode(String(record.fiscalCode || '')),
    firstName: '', lastName: '', birthDate: '', needsNameReview: true, originalName: '',
    notice: 'Il CF è presente nell’archivio con anagrafiche discordanti. Verifica il cliente e compila i dati corretti.',
  };
  const originalName = typeof record.clientName === 'string' ? record.clientName.trim() : '';
  const firstName = typeof record.firstName === 'string' ? record.firstName : '';
  const lastName = typeof record.lastName === 'string' ? record.lastName : '';
  // Imported files store "Cognome Nome". Keep the original visible for compound names.
  const parts = originalName.split(/\s+/);
  const hasSeparateNames = Boolean(firstName && lastName);
  return {
    fiscalCode: normalizeFiscalCode(String(record.fiscalCode || '')),
    firstName: hasSeparateNames ? firstName : parts.slice(1).join(' '),
    lastName: hasSeparateNames ? lastName : parts[0] || '',
    birthDate: typeof record.birthDate === 'string' && isCalendarDate(record.birthDate) ? record.birthDate : '',
    needsNameReview: record.needsNameReview === true || !hasSeparateNames,
    originalName,
  };
}

export type NegotiationFilters = {
  search: string;
  source: string;
  categoryId: string;
  status: 'all' | NegotiationStatus;
  dateFrom: string;
  dateTo: string;
  birthDate: string;
  minDays: string;
  maxDays: string;
};

export const EMPTY_NEGOTIATION_FILTERS: NegotiationFilters = {
  search: '', source: '', categoryId: '', status: 'all', dateFrom: '', dateTo: '', birthDate: '', minDays: '', maxDays: '',
};

export function getNegotiationCustomerName(customer: CustomerDetails): string {
  return customer.identifierKind === 'company' ? customer.companyName : `${customer.firstName} ${customer.lastName}`;
}

export function getNegotiationSourceKey(item: Pick<Negotiation, 'sourceCode' | 'sourceName'>): string {
  return `${item.sourceCode}|${item.sourceName}`;
}

export function filterNegotiations(items: Negotiation[], filters: NegotiationFilters, today: string): Negotiation[] {
  const search = filters.search.trim().toLocaleLowerCase('it');
  const plateSearch = normalizeVehiclePlate(search);
  return items.filter(item => {
    const days = daysSinceProposal(item.proposalDate, today);
    const customer = item.identifierKind === 'company'
      ? `${item.companyName} ${item.vatNumber}`
      : `${getNegotiationCustomerName(item)} ${item.lastName} ${item.firstName} ${item.fiscalCode}`;
    return (!search || customer.toLocaleLowerCase('it').includes(search) ||
      (plateSearch && item.vehiclePlate?.includes(plateSearch))) &&
      (!filters.source || getNegotiationSourceKey(item) === filters.source) &&
      (!filters.categoryId || item.categoryId === filters.categoryId) &&
      (filters.status === 'all' || item.status === filters.status) &&
      (!filters.dateFrom || item.proposalDate >= filters.dateFrom) &&
      (!filters.dateTo || item.proposalDate <= filters.dateTo) &&
      (!filters.birthDate || (item.identifierKind !== 'company' && item.birthDate === filters.birthDate)) &&
      (filters.minDays === '' || days >= Number(filters.minDays)) &&
      (filters.maxDays === '' || days <= Number(filters.maxDays));
  }).sort((a, b) => b.proposalDate.localeCompare(a.proposalDate) ||
    (a.identifierKind === 'company' ? a.companyName : a.lastName).localeCompare(b.identifierKind === 'company' ? b.companyName : b.lastName, 'it'));
}
