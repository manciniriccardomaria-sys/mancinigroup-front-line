import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronDown, ChevronRight, GitBranch, GitFork, Network, Pencil, Plus, Search, UserRound, UsersRound } from 'lucide-react';
import { normalizeFiscalCode } from '../negotiationModel';
import {
  DEFAULT_REFEREE_SLOTS, DEFAULT_REFERRAL_TRACKING, REFERRAL_CONTACT_LABELS, REFERRAL_OUTCOME_LABELS, REFERRAL_PRODUCTS,
  mergeReferralTracking, referralName, referralProductLabel, type ReferralPerson, type ReferralStore, type ReferralTracking,
} from '../referralModel';
import { ReferralDialog, ReferralFormDialog, ReferralTrackingDialog, type ReferralEditor } from './ReferralDialog';
import ReferrerProducts from './ReferrerProducts';
import ReferralDiagram from './ReferralDiagram';
import './referral.css';

type ReferralIndex = Map<string, ReferralPerson[]>;
type UpdatePerson = (code: string, changes: Partial<Pick<ReferralPerson, 'isReferrer' | 'tracking'>>) => void;

export default function ReferralPanel({ store, initialSelection = '', showHeading = true }: {
  store: ReferralStore; initialSelection?: string; showHeading?: boolean;
}) {
  const [people, setPeople] = useState<ReferralPerson[] | null>(null);
  const [search, setSearch] = useState('');
  const [selectedCode, setSelectedCode] = useState(initialSelection);
  const [editor, setEditor] = useState<ReferralEditor | null>(null);
  const [trackingCode, setTrackingCode] = useState('');
  const [diagramCode, setDiagramCode] = useState('');
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => store.subscribe(setPeople, () => setError(true)), [store, attempt]);

  const { byCode, byReferrer, referrers, refereeCount } = useMemo(() => {
    const sorted = [...(people ?? [])].sort((a, b) => a.lastName.localeCompare(b.lastName, 'it') || a.firstName.localeCompare(b.firstName, 'it'));
    const byCode = new Map(sorted.map(person => [person.fiscalCode, person]));
    const byReferrer: ReferralIndex = new Map();
    let refereeCount = 0;
    for (const person of sorted) {
      if (!person.referrerCode) continue;
      const children = byReferrer.get(person.referrerCode) ?? [];
      children.push(person);
      byReferrer.set(person.referrerCode, children);
      refereeCount += 1;
    }
    return { byCode, byReferrer, referrers: sorted.filter(person => person.isReferrer), refereeCount };
  }, [people]);

  const query = search.trim().toLocaleLowerCase('it');
  const codeQuery = normalizeFiscalCode(search);
  const matches = (person: ReferralPerson) => [
    referralName(person), `${person.lastName} ${person.firstName}`,
  ].some(name => name.toLocaleLowerCase('it').includes(query)) || person.fiscalCode.includes(codeQuery);
  const shown = query ? referrers.filter(person => matches(person) || byReferrer.get(person.fiscalCode)?.some(matches)) : referrers;
  const selected = byCode.get(selectedCode);
  const trackingPerson = byCode.get(trackingCode);
  const diagramPerson = byCode.get(diagramCode);
  const openProfile = (person: ReferralPerson) => setSelectedCode(person.fiscalCode);
  const openTracking = (person: ReferralPerson) => setTrackingCode(person.fiscalCode);
  const updatePerson: UpdatePerson = (code, changes) => {
    setPeople(current => current?.map(person => person.fiscalCode === code ? { ...person, ...changes } : person) ?? null);
  };

  return <section className="referral-panel" aria-label="Rete referral">
    <div className="referral-intro">
      <div>
        {showHeading && <h1>Referral</h1>}
        <p>Gestisci i referrer e le persone che hanno segnalato.</p>
      </div>
      <button className="referral-button referral-primary" type="button" onClick={() => setEditor({ kind: 'referrer' })}><Plus size={19} />Nuovo referrer</button>
    </div>

    {people && <div className="referral-overview">
      <div className="referral-stat"><span className="referral-stat-icon"><Network size={20} /></span><div><strong>{referrers.length}</strong><span>Referrer</span></div></div>
      <div className="referral-stat"><span className="referral-stat-icon"><UsersRound size={20} /></span><div><strong>{refereeCount}</strong><span>Clienti segnalati</span></div></div>
    </div>}

    <div className="referral-toolbar">
      <h2>Profili referrer {query && <span className="referral-result-count">({shown.length})</span>}</h2>
      <label className="referral-search"><Search size={18} /><span className="sr-only">Cerca per nome o codice fiscale</span><input type="search" value={search} onChange={event => setSearch(event.target.value)} placeholder="Cerca per nome o codice fiscale" /></label>
    </div>

    {error ? <div className="referral-empty" role="alert"><p>Non è stato possibile caricare la rete.</p>
      <button className="referral-button" onClick={() => { setError(false); setAttempt(value => value + 1); }}>Riprova</button></div>
      : !people ? <p className="referral-empty" role="status">Caricamento referral…</p>
      : !shown.length ? <div className="referral-empty">
        <p>{query ? 'Nessun profilo corrisponde alla ricerca.' : 'La rete è vuota. Aggiungi il primo referrer per iniziare.'}</p>
        {query && <button className="referral-button" onClick={() => setSearch('')}>Azzera ricerca</button>}
      </div>
      : <div className="referral-grid">
        {shown.map(person => <ReferralCard key={person.fiscalCode} person={person} referees={byReferrer.get(person.fiscalCode) ?? []}
          openProfile={openProfile} add={() => { openProfile(person); setEditor({ kind: 'referee', person }); }}
          openTracking={openTracking} openDiagram={() => setDiagramCode(person.fiscalCode)} />)}
      </div>}

    {editor ? <ReferralFormDialog editor={editor} store={store} onClose={() => setEditor(null)}
      onSaved={person => { setEditor(null); setSelectedCode(person.fiscalCode); }} />
      : selected && <ReferralDialog title={referralName(selected)} onClose={() => setSelectedCode('')} drawer>
        <div className="referral-profile">
          <div className="referral-profile-id"><Avatar person={selected} /><div><span>Codice fiscale</span><strong>{selected.fiscalCode}</strong></div></div>
          {(selected.phone || selected.email) && <dl className="referral-contact">
            {selected.phone && <div><dt>Telefono</dt><dd>{selected.phone}</dd></div>}
            {selected.email && <div><dt>Email</dt><dd>{selected.email}</dd></div>}
          </dl>}
          {byCode.has(selected.referrerCode) && <div className="referral-parent">
            Segnalato da <button type="button" onClick={() => setSelectedCode(selected.referrerCode)}>{referralName(byCode.get(selected.referrerCode)!)}</button>
          </div>}
          <ReferrerProducts key={selected.fiscalCode} person={selected} store={store} />
          <div className="referral-branch-header">
            <h3><GitBranch size={19} /> Albero referral</h3>
            <div className="referral-card-actions">
              <DiagramButton person={selected} open={() => setDiagramCode(selected.fiscalCode)} />
              <button type="button" className="referral-button referral-primary" onClick={() => setEditor({ kind: 'referee', person: selected })}><Plus size={17} />Aggiungi referee</button>
            </div>
          </div>
          {byReferrer.has(selected.fiscalCode)
            ? <ReferralBranch people={byReferrer.get(selected.fiscalCode)!} index={byReferrer}
              path={new Set([selected.fiscalCode])} store={store} updatePerson={updatePerson} />
            : <p className="referral-empty">Questo referrer non ha ancora clienti segnalati.</p>}
        </div>
      </ReferralDialog>}
    {trackingPerson && <ReferralTrackingDialog person={trackingPerson} store={store}
      onSaved={tracking => updatePerson(trackingPerson.fiscalCode, { tracking })} onClose={() => setTrackingCode('')} />}
    {diagramPerson && <ReferralDiagram key={diagramPerson.fiscalCode} root={diagramPerson} index={byReferrer} onClose={() => setDiagramCode('')} />}
  </section>;
}

function Avatar({ person }: { person: ReferralPerson }) {
  return <span aria-hidden="true" className="referral-avatar">{person.firstName[0]}{person.lastName[0]}</span>;
}

function DiagramButton({ person, open }: { person: ReferralPerson; open: () => void }) {
  return <button type="button" className="referral-icon-button referral-diagram-button" title="Visualizza ramificazioni"
    aria-label={`Visualizza ramificazioni di ${referralName(person)}`} onClick={open}><GitFork size={16} aria-hidden="true" /></button>;
}

function ReferralCard({ person, referees, openProfile, add, openTracking, openDiagram }: {
  person: ReferralPerson; referees: ReferralPerson[]; openProfile: (person: ReferralPerson) => void; add: () => void;
  openTracking: (person: ReferralPerson) => void; openDiagram: () => void;
}) {
  const extra = Math.max(0, referees.length - DEFAULT_REFEREE_SLOTS);
  const slots = Array.from({ length: DEFAULT_REFEREE_SLOTS }, (_, index) => referees[index]);
  return <article className="referral-card">
    <div className="referral-card-head">
      <Avatar person={person} />
      <div className="referral-card-identity">
        <h3><button type="button" className="referral-card-name" aria-haspopup="dialog" onClick={() => openProfile(person)}>{referralName(person)}</button></h3>
        <span>CF · ••••{person.fiscalCode.slice(-4)}</span>
      </div>
    </div>
    <div className="referral-card-section">
      <div className="referral-card-count"><span>Referee diretti</span><strong>{referees.length}</strong></div>
      <ul className="referral-slots">
        {slots.map((referee, index) => <li key={index}>
          {referee ? <div className="referral-slot referral-slot-person">
            <span className="referral-slot-icon" aria-hidden="true"><UserRound size={14} /></span>
            <span className="referral-person-lines"><span className="referral-slot-name">{referralName(referee)}</span>
              <ReferralTrackingSummary person={referee} />
            </span>
            <div className="referral-slot-actions">
              <button type="button" className="referral-icon-button" title="Modifica trattativa"
                aria-label={`Modifica trattativa di ${referralName(referee)}`} aria-haspopup="dialog" onClick={() => openTracking(referee)}>
                <Pencil size={15} aria-hidden="true" />
              </button>
              {referee.isReferrer && <button type="button" className="referral-icon-button referral-slot-profile" title="Profilo referrer"
                aria-label={`Apri profilo di ${referralName(referee)}`} aria-haspopup="dialog" onClick={() => openProfile(referee)}>
                <GitBranch size={16} aria-hidden="true" />
              </button>}
            </div>
          </div> : <button type="button" className="referral-slot referral-slot-empty"
            aria-label={`Aggiungi referee ${index + 1} a ${referralName(person)}`} onClick={add}>
            <span className="referral-slot-icon"><Plus size={14} /></span>Aggiungi referee
          </button>}
        </li>)}
      </ul>
    </div>
    <div className="referral-card-footer">
      {extra > 0 && <span className="referral-extra">+{extra} {extra === 1 ? 'altro' : 'altri'}</span>}
      <div className="referral-card-actions">
        <DiagramButton person={person} open={openDiagram} />
        {referees.length >= DEFAULT_REFEREE_SLOTS && <button type="button" className="referral-icon-button referral-extend" title="Aggiungi un altro referee" aria-label={`Aggiungi un altro referee a ${referralName(person)}`} onClick={add}><Plus size={18} /></button>}
      </div>
    </div>
  </article>;
}

function ReferralTrackingSummary({ person }: { person: ReferralPerson }) {
  const { productId, contactStatus, outcome } = person.tracking ?? DEFAULT_REFERRAL_TRACKING;
  return <span className="referral-tracking-summary">
    <span className="referral-product-label">{referralProductLabel(productId)}</span>
    <span className="referral-status" data-status={contactStatus}>{REFERRAL_CONTACT_LABELS[contactStatus]}</span>
    {contactStatus === 'contattato' && <span className="referral-status" data-status={outcome}>{outcome === 'open' ? 'Esito da definire' : REFERRAL_OUTCOME_LABELS[outcome]}</span>}
  </span>;
}

function ReferralBranch({ people, index, path, store, updatePerson }: {
  people: ReferralPerson[]; index: ReferralIndex; path: Set<string>; store: ReferralStore; updatePerson: UpdatePerson;
}) {
  return <ul className="referral-tree">
    {people.filter(person => !path.has(person.fiscalCode)).map(person =>
      <ReferralBranchRow key={person.fiscalCode} person={person} index={index} path={path} store={store} updatePerson={updatePerson} />)}
  </ul>;
}

function ReferralBranchRow({ person, index, path, store, updatePerson }: {
  person: ReferralPerson; index: ReferralIndex; path: Set<string>; store: ReferralStore; updatePerson: UpdatePerson;
}) {
  const [expanded, setExpanded] = useState(false);
  const [pendingTracking, setPendingTracking] = useState<ReferralTracking>();
  const [promoting, setPromoting] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const descendants = index.get(person.fiscalCode) ?? [];
  const name = referralName(person);
  const tracking = pendingTracking ?? person.tracking ?? DEFAULT_REFERRAL_TRACKING;

  async function changeTracking(changes: Partial<ReferralTracking>) {
    if (pendingTracking) return;
    setError('');
    setMessage('');
    try {
      setPendingTracking(mergeReferralTracking(person.tracking, changes));
      const saved = await store.updateTracking(person.fiscalCode, changes);
      updatePerson(person.fiscalCode, { tracking: saved });
      setMessage('Trattativa aggiornata.');
    } catch (reason) {
      setError(reason instanceof Error && !('code' in reason) ? reason.message : 'Aggiornamento della trattativa non riuscito.');
    } finally {
      setPendingTracking(undefined);
    }
  }

  async function promote() {
    if (promoting || person.isReferrer) return;
    setPromoting(true);
    setError('');
    setMessage('');
    try {
      await store.save({ referrer: person });
      updatePerson(person.fiscalCode, { isReferrer: true });
      setMessage(`${name} ora è referrer.`);
    } catch (reason) {
      setError(reason instanceof Error && !('code' in reason) ? reason.message : 'Creazione del profilo referrer non riuscita.');
    } finally {
      setPromoting(false);
    }
  }

  return <li>
    <div className="referral-tree-row">
      <div className="referral-tree-title">
        {descendants.length > 0
          ? <button type="button" className="referral-tree-toggle" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
            <ChevronRight className="referral-chevron" size={16} aria-hidden="true" />
            <span>{name}</span><small>{descendants.length} {descendants.length === 1 ? 'segnalazione' : 'segnalazioni'}</small>
          </button>
          : <strong>{name}</strong>}
        {!person.isReferrer && <button type="button" className="referral-icon-button referral-promote"
          aria-label={`Rendi ${name} referrer`} title="Rendi referrer" disabled={promoting} onClick={() => void promote()}>
          <GitFork size={15} aria-hidden="true" /><Plus size={10} strokeWidth={3} aria-hidden="true" />
        </button>}
        {person.isReferrer && descendants.length === 0 && <span className="referral-tree-role">Referrer</span>}
      </div>
      <div className="referral-tree-chips">
        <TrackingChip label={`Prodotto di ${name}`} value={tracking.productId} disabled={Boolean(pendingTracking)}
          onChange={productId => void changeTracking({ productId })}>
          <option value="">Prodotto da definire</option>
          {REFERRAL_PRODUCTS.map(product => <option key={product.id} value={product.id}>{product.label}</option>)}
        </TrackingChip>
        <TrackingChip label={`Contatto di ${name}`} value={tracking.contactStatus} status={tracking.contactStatus} disabled={Boolean(pendingTracking)}
          onChange={contactStatus => void changeTracking({ contactStatus: contactStatus as ReferralTracking['contactStatus'] })}>
          {Object.entries(REFERRAL_CONTACT_LABELS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </TrackingChip>
        <TrackingChip label={`Esito di ${name}`} value={tracking.outcome} status={tracking.outcome}
          disabled={Boolean(pendingTracking) || tracking.contactStatus === 'da_contattare'}
          title={tracking.contactStatus === 'da_contattare' ? 'Imposta Contattato per modificare l’esito' : undefined}
          onChange={outcome => void changeTracking({ outcome: outcome as ReferralTracking['outcome'] })}>
          {Object.entries(REFERRAL_OUTCOME_LABELS).map(([id, label]) => <option key={id} value={id}>{id === 'open' ? 'Esito da definire' : label}</option>)}
        </TrackingChip>
      </div>
      {error && <p className="referral-tree-error" role="alert">{error}</p>}
      <span className="sr-only" role="status">{pendingTracking || promoting ? 'Salvataggio…' : message}</span>
    </div>
    {expanded && descendants.length > 0 &&
      <ReferralBranch people={descendants} index={index} path={new Set([...path, person.fiscalCode])} store={store} updatePerson={updatePerson} />}
  </li>;
}

function TrackingChip({ label, value, status, title, disabled, children, onChange }: {
  label: string; value: string; status?: string; title?: string; disabled: boolean; children: ReactNode; onChange: (value: string) => void;
}) {
  return <span className="referral-tracking-chip referral-status" data-status={status} title={title}>
    <select aria-label={label} value={value} disabled={disabled} onChange={event => onChange(event.target.value)}>{children}</select>
    <ChevronDown size={12} aria-hidden="true" />
  </span>;
}
