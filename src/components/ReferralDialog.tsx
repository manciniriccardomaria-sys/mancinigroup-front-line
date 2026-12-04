import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { CheckCircle2, Search, X } from 'lucide-react';
import { normalizeFiscalCode } from '../negotiationModel';
import {
  DEFAULT_REFERRAL_TRACKING, REFERRAL_CONTACT_LABELS, REFERRAL_OUTCOME_LABELS, REFERRAL_PRODUCTS,
  isReferralFiscalCode, referralName, type ReferralIdentity, type ReferralPerson, type ReferralStore, type ReferralTracking,
} from '../referralModel';

export const EMPTY_REFERRAL_IDENTITY: ReferralIdentity = { fiscalCode: '', firstName: '', lastName: '', phone: '', email: '' };

export type ReferralEditor =
  | { kind: 'referrer'; person?: ReferralPerson }
  | { kind: 'referee'; person: ReferralPerson };

export function ReferralDialog({ title, children, onClose, busy = false, drawer = false, wide = false }: {
  title: string; children: ReactNode; onClose: () => void; busy?: boolean; drawer?: boolean; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return <dialog ref={ref} aria-label={title} className={`referral-dialog ${drawer ? 'referral-drawer' : wide ? 'referral-dialog-wide' : ''}`}
    onCancel={event => { event.preventDefault(); event.stopPropagation(); if (!busy) onClose(); }}>
    <header className="referral-dialog-heading">
      <h2>{title}</h2>
      <button type="button" className="referral-icon-button" aria-label="Chiudi" onClick={onClose} disabled={busy}><X size={20} /></button>
    </header>
    {children}
  </dialog>;
}

export function ReferralFormDialog({ editor, store, onClose, onSaved }: {
  editor: ReferralEditor; store: ReferralStore; onClose: () => void; onSaved: (person: ReferralPerson) => void;
}) {
  const [referrer, setReferrer] = useState<ReferralIdentity>(editor.person ?? EMPTY_REFERRAL_IDENTITY);
  const [referee, setReferee] = useState(EMPTY_REFERRAL_IDENTITY);
  const [tracking, setTracking] = useState(DEFAULT_REFERRAL_TRACKING);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const includesReferee = editor.kind === 'referee';
  const title = includesReferee ? 'Aggiungi referee' : 'Nuovo referrer';

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      onSaved(await store.save({ referrer, ...(includesReferee && { referee, tracking }) }));
    } catch (reason) {
      setError(reason instanceof Error && !('code' in reason) ? reason.message : 'Salvataggio non riuscito. Riprova.');
      setSaving(false);
    }
  }

  return <ReferralDialog title={title} onClose={onClose} busy={saving}>
    <form className="referral-form" onSubmit={submit}>
      {editor.kind === 'referee' ? <p className="referral-form-context">Segnalato da <strong>{referralName(editor.person)}</strong></p>
        : <ReferralIdentityFields title="Dati del referrer" value={referrer} update={setReferrer} findPerson={store.lookup} locked={Boolean(editor.person)} />}
      {includesReferee && <ReferralIdentityFields title="Cliente segnalato" value={referee} update={setReferee} findPerson={store.lookup} />}
      {includesReferee && <TrackingFields value={tracking} onChange={setTracking} disabled={saving} />}
      {error && <p className="referral-error" role="alert">{error}</p>}
      <div className="referral-form-actions">
        <button type="button" className="referral-button" onClick={onClose} disabled={saving}>Annulla</button>
        <button type="submit" className="referral-button referral-primary" disabled={saving}>{saving ? 'Salvataggio…' : includesReferee ? 'Salva segnalazione' : 'Salva referrer'}</button>
      </div>
    </form>
  </ReferralDialog>;
}

export function ReferralTrackingDialog({ person, store, onClose, onSaved }: {
  person: ReferralPerson; store: ReferralStore; onClose: () => void; onSaved: (tracking: ReferralTracking) => void;
}) {
  const [tracking, setTracking] = useState(person.tracking ?? DEFAULT_REFERRAL_TRACKING);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      const saved = await store.updateTracking(person.fiscalCode, tracking);
      onSaved(saved);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error && !('code' in reason) ? reason.message : 'Salvataggio non riuscito. Riprova.');
      setSaving(false);
    }
  }

  return <ReferralDialog title={`Trattativa · ${referralName(person)}`} onClose={onClose} busy={saving}>
    <form className="referral-form" onSubmit={submit}>
      <TrackingFields value={tracking} onChange={setTracking} disabled={saving} />
      {error && <p className="referral-error" role="alert">{error}</p>}
      <div className="referral-form-actions">
        <button type="button" className="referral-button" onClick={onClose} disabled={saving}>Annulla</button>
        <button type="submit" className="referral-button referral-primary" disabled={saving}>{saving ? 'Salvataggio…' : 'Salva trattativa'}</button>
      </div>
    </form>
  </ReferralDialog>;
}

function TrackingFields({ value, onChange, disabled }: {
  value: ReferralTracking; onChange: (value: ReferralTracking) => void; disabled: boolean;
}) {
  return <fieldset className="referral-fields" disabled={disabled}>
    <legend>Trattativa del cliente segnalato</legend>
    <div className="referral-tracking-grid">
      <label className="referral-field"><span>Prodotto</span>
        <select value={value.productId} onChange={event => onChange({ ...value, productId: event.target.value })}>
          <option value="">Da definire</option>
          {REFERRAL_PRODUCTS.map(product => <option key={product.id} value={product.id}>{product.label}</option>)}
        </select>
      </label>
      <label className="referral-field"><span>Stato del contatto</span>
        <select value={value.contactStatus} onChange={event => {
          const contactStatus = event.target.value as ReferralTracking['contactStatus'];
          onChange({ ...value, contactStatus, outcome: contactStatus === 'da_contattare' ? 'open' : value.outcome });
        }}>
          {Object.entries(REFERRAL_CONTACT_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <label className="referral-field"><span>Esito della trattativa</span>
        <select value={value.outcome} disabled={value.contactStatus === 'da_contattare'}
          onChange={event => onChange({ ...value, outcome: event.target.value as ReferralTracking['outcome'] })}>
          {Object.entries(REFERRAL_OUTCOME_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </label>
    </div>
  </fieldset>;
}

export function ReferralIdentityFields({ title, value, update, findPerson, locked = false, compact = false }: {
  title: string; value: ReferralIdentity; update: (value: ReferralIdentity) => void;
  findPerson: ReferralStore['lookup']; locked?: boolean; compact?: boolean;
}) {
  const [message, setMessage] = useState('');
  const [match, setMatch] = useState(locked);
  const [searching, setSearching] = useState(false);
  const currentCode = useRef(value.fiscalCode);
  const lookupVersion = useRef(0);
  const filledFromLookup = useRef(false);
  const codeId = useId();

  useEffect(() => () => { lookupVersion.current += 1; }, []);

  async function lookup() {
    const code = currentCode.current;
    if (!isReferralFiscalCode(code) || searching || match) return;
    const version = ++lookupVersion.current;
    setSearching(true);
    setMessage('');
    try {
      const person = await findPerson(code);
      if (lookupVersion.current !== version || currentCode.current !== code) return;
      if (person) {
        filledFromLookup.current = true;
        update({ fiscalCode: code, firstName: person.firstName, lastName: person.lastName, phone: person.phone ?? value.phone, email: person.email ?? value.email });
        setMatch(Boolean(person.existing));
        setMessage(person.notice ?? (compact && person.isReferrer
          ? `Referrer trovato · ${person.firstName} ${person.lastName}`
          : compact ? `Profilo referrer da creare al salvataggio${person.existing ? ` · ${person.firstName} ${person.lastName}` : '.'}`
          : person.existing ? 'Profilo già presente nella rete.' : 'Anagrafica trovata. Controlla i dati.'));
      } else {
        setMessage(compact ? 'Referrer non trovato. Inserisci nome e cognome per crearlo al salvataggio.' : 'CF assente in anagrafica. Inserisci i dati della persona.');
      }
    } catch {
      if (lookupVersion.current === version && currentCode.current === code) setMessage('Ricerca anagrafica non disponibile. Puoi compilare i dati a mano.');
    } finally {
      if (lookupVersion.current === version) setSearching(false);
    }
  }

  return <fieldset className="referral-fields">
    <legend>{title}</legend>
    <div className="referral-field">
      <label htmlFor={codeId}>Codice fiscale</label>
      <span className="referral-code-field">
        <input id={codeId} value={value.fiscalCode} required placeholder="16 caratteri" autoCapitalize="characters" spellCheck={false} readOnly={locked}
          onChange={event => {
            const fiscalCode = normalizeFiscalCode(event.target.value).slice(0, 16);
            lookupVersion.current += 1;
            currentCode.current = fiscalCode;
            setSearching(false);
            setMatch(false);
            setMessage('');
            update({ ...(filledFromLookup.current ? EMPTY_REFERRAL_IDENTITY : value), fiscalCode });
            filledFromLookup.current = false;
          }} />
        {!locked && <button type="button" className="referral-button" disabled={searching || !isReferralFiscalCode(value.fiscalCode) || match} onClick={() => void lookup()}><Search size={16} />{searching ? 'Ricerca…' : 'Cerca CF'}</button>}
      </span>
    </div>
    {message && <p className="referral-field-note" role="status">{match && <CheckCircle2 size={15} />}{message}</p>}
    {(!compact || (!match && isReferralFiscalCode(value.fiscalCode))) && <div className="referral-field-grid">
      <label className="referral-field"><span>Nome</span><input value={value.firstName} onChange={event => update({ ...value, firstName: event.target.value })} maxLength={99} required readOnly={match || searching} /></label>
      <label className="referral-field"><span>Cognome</span><input value={value.lastName} onChange={event => update({ ...value, lastName: event.target.value })} maxLength={99} required readOnly={match || searching} /></label>
      {!compact && <>
        <label className="referral-field"><span>Telefono <small>facoltativo</small></span><input type="tel" value={value.phone} onChange={event => update({ ...value, phone: event.target.value })} maxLength={40} readOnly={match || searching} /></label>
        <label className="referral-field"><span>Email <small>facoltativa</small></span><input type="email" value={value.email} onChange={event => update({ ...value, email: event.target.value })} maxLength={150} readOnly={match || searching} /></label>
      </>}
    </div>}
  </fieldset>;
}
