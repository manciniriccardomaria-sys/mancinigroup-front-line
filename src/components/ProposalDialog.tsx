import React, { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Loader2, X } from 'lucide-react';
import { getItalyDate } from '../lib/utils';
import { getAuthorizedEmployee } from '../constants';
import { auth } from '../firebase';
import { SOURCE_DIRECTORY } from '../sourceDirectory';
import { getReportCategoryIcon, type ReportCategory } from '../reportCatalog';
import { isCustomerActivityCategory, isValidFiscalCode, isValidVatNumber, MOTOR_PROPOSAL_CATEGORY_ID, normalizeFiscalCode, validateCustomer, type CompanyCustomer, type CustomerDetails, type PersonalCustomer } from '../negotiationModel';
import { createNegotiationId, findNegotiationCompany, findNegotiationCustomer, getNegotiationErrorMessage, saveNegotiation, savePromotionActivity, saveVitarivDelivery } from '../negotiations';

import type { ReferralIdentity } from '../referralModel';
import { referralStore } from '../referrals';
import { EMPTY_REFERRAL_IDENTITY, ReferralIdentityFields } from './ReferralDialog';
import NegotiationContactFields from './NegotiationContactFields';
import './referral.css';

const EMPTY_PERSON: PersonalCustomer = { fiscalCode: '', firstName: '', lastName: '', birthDate: '' };
const EMPTY_COMPANY: CompanyCustomer = { identifierKind: 'company', vatNumber: '', companyName: '' };
const inputClass = 'w-full border border-slate-300 rounded-lg px-3 py-2.5 text-sm bg-white disabled:bg-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600';

export default function ProposalDialog({ category, onClose, referralsEnabled, onSavedReferral }: {
  category: ReportCategory; onClose: () => void; referralsEnabled: boolean; onSavedReferral: (code: string) => void;
}) {
  const isDelivery = category.id === 'vitarivConsegna';
  const isCustomerActivity = isCustomerActivityCategory(category.id);
  const isMotorQuote = category.id === MOTOR_PROPOSAL_CATEGORY_ID;
  const CategoryIcon = getReportCategoryIcon(category.iconKey);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const identifierRef = useRef<HTMLInputElement>(null);
  const savingRef = useRef(false);
  const [id] = useState(createNegotiationId);
  const [proposalDate] = useState(getItalyDate);
  const [vehiclePlate, setVehiclePlate] = useState('');
  const [coverageStartDate, setCoverageStartDate] = useState('');
  const [customer, setCustomer] = useState<CustomerDetails>(EMPTY_PERSON);
  const isCompany = customer.identifierKind === 'company';
  const [fromReferral, setFromReferral] = useState(false);
  const [referrer, setReferrer] = useState<ReferralIdentity>(EMPTY_REFERRAL_IDENTITY);
  const canLinkReferral = referralsEnabled && !isCompany;
  const canRecordContacts = referralsEnabled && isCustomerActivity && !isCompany;
  const requiresCustomer = isCustomerActivity || (canLinkReferral && fromReferral);
  const identifier = isCompany ? customer.vatNumber : customer.fiscalCode;
  const identifierLabel = isCompany ? 'Partita IVA' : 'Codice fiscale';
  const employee = getAuthorizedEmployee(auth.currentUser?.email);
  const sources = SOURCE_DIRECTORY.filter(source => employee?.sourceCodes.includes(source.code));
  const defaultSourceCode = isDelivery ? undefined : employee?.defaultNegotiationSourceCode;
  const defaultSource = sources.length === 1 ? sources[0] : sources.find(source => source.code === defaultSourceCode);
  const [sourceKey, setSourceKey] = useState(defaultSource ? `${defaultSource.code}|${defaultSource.name}` : '');
  const [lookupStatus, setLookupStatus] = useState<'idle' | 'searching' | 'found' | 'missing' | 'error'>('idle');
  const [lookupNote, setLookupNote] = useState('');
  const [lookupAttempt, setLookupAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    const dialog = dialogRef.current;
    dialog?.showModal();
    identifierRef.current?.focus();
    return () => dialog?.close();
  }, []);

  useEffect(() => {
    if (!requiresCustomer || !(isCompany ? isValidVatNumber(identifier) : isValidFiscalCode(identifier))) return;
    let cancelled = false;
    setLookupStatus('searching');
    setLookupNote('');
    const timer = window.setTimeout(async () => {
      try {
        const match = await (isCompany ? findNegotiationCompany(identifier) : findNegotiationCustomer(identifier, canRecordContacts));
        if (cancelled) return;
        if (match) {
          setLookupStatus('found');
          if ('companyName' in match) {
            setCustomer({ identifierKind: 'company', vatNumber: identifier, companyName: match.companyName });
            setLookupNote(match.notice || 'Azienda trovata. Puoi correggere il nome prima di salvare.');
          } else {
            setCustomer({
              fiscalCode: identifier, firstName: match.firstName, lastName: match.lastName, birthDate: match.birthDate,
              ...(canRecordContacts && { phone: match.phone, email: match.email }),
            });
            setLookupNote(match.notice || (match.needsNameReview
              ? `Cliente trovato: ${match.originalName}. Verifica la separazione di nome e cognome${!isCustomerActivity || match.birthDate ? '.' : ' e completa la data di nascita.'}`
              : `Anagrafica trovata e compilata. ${!isCustomerActivity || match.birthDate ? 'Puoi correggere i dati prima di salvare.' : 'Completa la data di nascita mancante.'}`));
          }
        } else {
          setLookupStatus('missing');
          setLookupNote('Cliente non trovato. Compila l’anagrafica del cliente.');
        }
      } catch (lookupError) {
        if (cancelled) return;
        setLookupStatus('error');
        setLookupNote(`Ricerca non riuscita: ${getNegotiationErrorMessage(lookupError)} Puoi riprovare o compilare i dati manualmente.`);
      }
    }, 350);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [canRecordContacts, identifier, isCompany, isCustomerActivity, lookupAttempt, requiresCustomer]);

  const changeIdentifier = (value: string, company: boolean) => {
    const normalized = company ? value.replace(/\s+/g, '') : normalizeFiscalCode(value);
    if (company === isCompany && normalized === identifier) return;
    if (company) setFromReferral(false);
    setCustomer(company ? { ...EMPTY_COMPANY, vatNumber: normalized } : { ...EMPTY_PERSON, fiscalCode: normalized });
    setLookupStatus((company ? isValidVatNumber(normalized) : isValidFiscalCode(normalized)) ? 'searching' : 'idle');
    setLookupNote('');
    setError('');
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (savingRef.current || (requiresCustomer && lookupStatus === 'searching')) return;
    const validation = isCustomerActivity ? validateCustomer(customer, getItalyDate()) : '';
    if (validation) { setError(validation); return; }
    const source = sources.find(item => `${item.code}|${item.name}` === sourceKey);
    if (isCustomerActivity && !source) { setError('Seleziona la fonte dell’attività.'); return; }
    savingRef.current = true;
    setSaving(true);
    setError('');
    try {
      const referral = canLinkReferral && fromReferral ? referrer : undefined;
      const activity = {
        id, customer, categoryId: category.id, proposalLabel: category.label, proposalDate,
        sourceCode: source?.code ?? '', sourceName: source?.name ?? '', referrer: referral,
      };
      if (isDelivery) await saveVitarivDelivery(activity);
      else if (isCustomerActivity) await saveNegotiation({ ...activity, ...(isMotorQuote ? { vehiclePlate, coverageStartDate } : {}) });
      else await savePromotionActivity(activity);
      if (referral) onSavedReferral(referral.fiscalCode);
      onClose();
    } catch (saveError) {
      setError(getNegotiationErrorMessage(saveError));
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  return (
    <dialog ref={dialogRef} aria-labelledby="proposal-dialog-title" onCancel={event => { event.preventDefault(); if (!savingRef.current) onClose(); }}
      className={`${referralsEnabled ? 'proposal-activity-dialog' : ''} m-auto w-[calc(100%_-_2rem)] max-w-xl max-h-[90dvh] overflow-y-auto rounded-2xl p-0 bg-white shadow-2xl backdrop:bg-slate-900/50`}
    >
      <form onSubmit={submit}>
        <div className={`flex justify-between items-start gap-4 px-6 py-5 border-b border-slate-200 ${referralsEnabled ? 'sticky top-0 z-10 bg-white' : ''}`}>
          <div className="flex min-w-0 items-center gap-3">
            <span className="grid size-11 shrink-0 place-items-center rounded-lg bg-blue-50 text-[#003781]">
              <CategoryIcon size={22} aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <p className="text-xs font-semibold text-slate-600">{isDelivery ? 'Nuova consegna' : isMotorQuote ? 'Nuovo preventivo' : isCustomerActivity ? 'Nuova proposta' : 'Nuova attività'}</p>
              <h2 id="proposal-dialog-title" className="employee-dialog-title text-xl font-bold text-slate-900">{category.label}</h2>
            </div>
          </div>
          <button type="button" onClick={onClose} disabled={saving} aria-label="Chiudi scheda cliente" className="p-2 rounded-lg hover:bg-slate-100 disabled:opacity-40"><X size={20} /></button>
        </div>
        <fieldset disabled={saving} className="px-6 py-5 space-y-4">
          <p className="text-sm text-slate-600">
            {isDelivery ? 'Data della consegna' : isCustomerActivity ? 'Data della proposta' : 'Data attività'} <time className="ml-1 font-semibold text-slate-800" dateTime={proposalDate}>{proposalDate.split('-').reverse().join('/')}</time>
          </p>
          {canLinkReferral && <div className="grid gap-3 rounded-xl border border-blue-100 bg-blue-50/60 p-3">
            <fieldset className="proposal-referral-choice">
              <legend className="text-sm font-bold text-slate-800">Cliente da referral</legend>
              <label><input type="radio" name="from-referral" checked={!fromReferral} onChange={() => { setFromReferral(false); setError(''); }} />No</label>
              <label><input type="radio" name="from-referral" checked={fromReferral} onChange={() => { setFromReferral(true); setError(''); }} />Sì</label>
            </fieldset>
            {fromReferral && <ReferralIdentityFields title="Referrer" value={referrer} update={setReferrer} findPerson={referralStore.lookup} compact />}
          </div>}
          {isMotorQuote && (
            <div className="grid gap-3 rounded-lg bg-blue-50/70 p-3 sm:grid-cols-2">
              <label className="text-sm font-semibold text-slate-700">Targa
                <input autoComplete="off" autoCapitalize="characters" spellCheck={false} maxLength={24} value={vehiclePlate} placeholder="AB123CD"
                  onChange={event => setVehiclePlate(event.target.value.toUpperCase())} className={`${inputClass} mt-1`} />
              </label>
              <label className="min-w-0 text-sm font-semibold text-slate-700">Data di decorrenza
                <input type="date" value={coverageStartDate} onChange={event => setCoverageStartDate(event.target.value)} className={`${inputClass} mt-1`} />
              </label>
            </div>
          )}
          {isCustomerActivity && <label className="block text-sm font-semibold text-slate-700">Fonte
            <select required value={sourceKey} onChange={event => setSourceKey(event.target.value)} className={`${inputClass} mt-1`}>
              <option value="">Seleziona fonte</option>
              {sources.map(source => <option key={`${source.code}|${source.name}`} value={`${source.code}|${source.name}`}>{source.code} · {source.name}</option>)}
            </select>
          </label>}
          {isCustomerActivity && !isDelivery && <label className="block text-sm font-semibold text-slate-700">Tipo di cliente
            <select value={isCompany ? 'company' : 'person'} onChange={event => changeIdentifier('', event.target.value === 'company')} className={`${inputClass} mt-1`}>
              <option value="person">Persona fisica</option>
              <option value="company">Persona giuridica</option>
            </select>
          </label>}
          {requiresCustomer && <fieldset className="grid gap-3">
            <legend className="sr-only">Anagrafica del cliente</legend>
            <label className="block text-sm font-semibold text-slate-700">{identifierLabel}{canLinkReferral && ' del cliente'}
              <input ref={identifierRef} autoFocus required autoComplete="off" spellCheck={false} maxLength={isCompany ? undefined : 16}
                inputMode={isCompany ? 'numeric' : undefined} value={identifier} placeholder={isCompany ? '11 cifre' : 'Inserisci il codice fiscale'}
                onChange={event => changeIdentifier(event.target.value, isCompany)} className={`${inputClass} mt-1 uppercase`} />
            </label>
            <div aria-live="polite" className={`text-xs rounded-lg ${lookupStatus === 'found' ? 'text-blue-800 bg-blue-50 p-3' : lookupStatus === 'error' ? 'text-amber-800 bg-amber-50 p-3' : 'text-slate-500'}`}>
              {lookupStatus === 'searching' ? <span className="flex items-center gap-2"><Loader2 size={15} className="animate-spin" />Ricerca cliente nel database...</span> : lookupNote || 'L’anagrafica si compila automaticamente se il cliente è già presente.'}
              {lookupStatus === 'error' && <button type="button" onClick={() => setLookupAttempt(previous => previous + 1)} className="block mt-2 font-bold underline">Riprova ricerca</button>}
            </div>
            {isCompany ? (
              <label className="block text-sm font-semibold text-slate-700">Nome dell’azienda
                <input required maxLength={249} disabled={lookupStatus === 'searching'} value={customer.companyName} onChange={event => setCustomer({ ...customer, companyName: event.target.value })} className={`${inputClass} mt-1`} />
              </label>
            ) : <>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <label className="text-sm font-semibold text-slate-700">Nome
                  <input required maxLength={99} disabled={lookupStatus === 'searching'} value={customer.firstName} onChange={event => setCustomer({ ...customer, firstName: event.target.value })} className={`${inputClass} mt-1`} />
                </label>
                <label className="text-sm font-semibold text-slate-700">Cognome
                  <input required maxLength={99} disabled={lookupStatus === 'searching'} value={customer.lastName} onChange={event => setCustomer({ ...customer, lastName: event.target.value })} className={`${inputClass} mt-1`} />
                </label>
              </div>
              {isCustomerActivity && <label className="block text-sm font-semibold text-slate-700">Data di nascita
                <input required type="date" max={getItalyDate()} disabled={lookupStatus === 'searching'} value={customer.birthDate} onChange={event => setCustomer({ ...customer, birthDate: event.target.value })} className={`${inputClass} mt-1`} />
              </label>}
              {canRecordContacts && <NegotiationContactFields value={customer} disabled={lookupStatus === 'searching'} inputClass={inputClass}
                onChange={change => setCustomer(previous => previous.identifierKind === 'company' ? previous : { ...previous, ...change })} />}
            </>}
          </fieldset>}
          {error && <p role="alert" className="bg-red-50 border border-red-200 rounded-lg p-3 text-sm text-red-700">{error}</p>}
        </fieldset>
        <div className={`flex flex-wrap justify-end gap-3 px-6 py-4 border-t border-slate-200 bg-slate-50 ${referralsEnabled ? 'sticky bottom-0 z-10' : ''}`}>
          <button type="button" onClick={onClose} disabled={saving} className="px-4 py-2.5 border border-slate-300 bg-white rounded-lg text-sm font-bold disabled:opacity-40">Annulla</button>
          <button type="submit" disabled={saving || (requiresCustomer && lookupStatus === 'searching')} className="flex items-center gap-2 px-4 py-2.5 bg-[#003781] text-white rounded-lg text-sm font-bold disabled:opacity-40">
            {saving ? <Loader2 size={17} className="animate-spin" /> : <CheckCircle2 size={17} />}{saving ? 'Salvataggio...' : isDelivery ? 'Salva consegna' : isCustomerActivity ? 'Salva proposta' : 'Salva attività'}
          </button>
        </div>
      </form>
    </dialog>
  );
}
