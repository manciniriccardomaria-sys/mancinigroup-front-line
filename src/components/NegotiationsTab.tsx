import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Handshake, Loader2, RotateCcw, SlidersHorizontal } from 'lucide-react';
import { getItalyDate } from '../lib/utils';
import { PILOT_REPORT_CATEGORIES, PILOT_RETIRED_CATEGORIES } from '../pilotReportCatalog';
import { DEFAULT_REPORT_CATEGORIES, getReportCategoryIcon } from '../reportCatalog';
import {
  daysSinceProposal, EMPTY_NEGOTIATION_FILTERS, filterNegotiations, getNegotiationCustomerName, getNegotiationSourceKey, NEGOTIATION_NOTES_MAX_LENGTH,
  type Negotiation, type NegotiationFilters, type NegotiationStatus,
} from '../negotiationModel';
import { getNegotiationErrorMessage, setNegotiationNotes, setNegotiationStatus, subscribeToNegotiations } from '../negotiations';

const STATUS_LABELS: Record<NegotiationStatus, string> = { open: 'In corso', ko: 'KO', ok: 'OK' };
const STATUS_STYLES: Record<NegotiationStatus, string> = {
  open: 'border-blue-200 bg-blue-50 text-blue-800',
  ko: 'border-red-200 bg-red-50 text-red-800',
  ok: 'border-emerald-200 bg-emerald-50 text-emerald-800',
};
const categoryIcons = new Map(
  [...DEFAULT_REPORT_CATEGORIES, ...PILOT_RETIRED_CATEGORIES, ...PILOT_REPORT_CATEGORIES]
    .map(category => [category.id, category.iconKey]),
);
const filterClass = 'mt-1 w-full min-w-0 rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-700';
const rowColumnsWithNotes = 'lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1.2fr)_minmax(5rem,0.65fr)_7.5rem_minmax(9rem,1fr)]';
const rowColumnsWithoutNotes = 'lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1.35fr)_minmax(6rem,0.65fr)_7.5rem]';

const displayDate = (value: string) => value.split('-').reverse().join('/');

function NegotiationNotes({ item, disabled }: { item: Negotiation; disabled: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const notes = item.notes ?? '';
  const customerName = getNegotiationCustomerName(item);
  const canSave = !disabled && !saving && draft !== null && draft.trim() !== notes;

  return (
    <form onSubmit={async event => {
      event.preventDefault();
      if (!canSave) return;
      setSaving(true);
      setError('');
      try {
        await setNegotiationNotes(item.id, draft);
        setDraft(null);
      } catch (error) {
        setError(getNegotiationErrorMessage(error));
      } finally {
        setSaving(false);
      }
    }}>
      <p className="text-xs font-semibold text-slate-700 lg:hidden">Note (facoltative)</p>
      <textarea value={draft ?? notes} aria-label={`Note facoltative per ${customerName}`}
        onChange={event => {
          const value = event.target.value;
          setDraft(value === notes ? null : value);
          setError('');
        }}
        rows={2} maxLength={NEGOTIATION_NOTES_MAX_LENGTH} placeholder="Aggiungi una nota…"
        disabled={disabled} readOnly={saving} className={`${filterClass} block resize-y lg:mt-0`} />
      {error && <p role="alert" className="mt-1 text-xs text-red-700">{error}</p>}
      {draft !== null && <div className="mt-2 flex items-center gap-2">
        <button type="submit" disabled={!canSave}
          aria-label={`Salva note per ${customerName}`}
          className="rounded-lg bg-[#003781] px-3 py-2 text-xs font-bold text-white disabled:opacity-40">
          {saving ? 'Salvataggio…' : 'Salva note'}
        </button>
        <button type="button" disabled={saving} onClick={() => { setDraft(null); setError(''); }}
          className="px-2 py-2 text-xs font-bold text-slate-600 hover:underline disabled:opacity-40">Annulla</button>
      </div>}
    </form>
  );
}

export default function NegotiationsTab({ notesEnabled = false }: { notesEnabled?: boolean }) {
  const rowColumns = notesEnabled ? rowColumnsWithNotes : rowColumnsWithoutNotes;
  const [items, setItems] = useState<Negotiation[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [updatingId, setUpdatingId] = useState('');
  const updatingRef = useRef(false);
  const [today, setToday] = useState(getItalyDate);
  const [filters, setFilters] = useState<NegotiationFilters>({ ...EMPTY_NEGOTIATION_FILTERS });
  useEffect(() => subscribeToNegotiations(data => {
    setItems(data); setLoading(false); setLoadError('');
  }, error => { setLoadError(getNegotiationErrorMessage(error)); setLoading(false); }), []);
  useEffect(() => {
    const timer = window.setInterval(() => setToday(getItalyDate()), 60_000);
    return () => window.clearInterval(timer);
  }, []);
  const filtered = useMemo(() => filterNegotiations(items, filters, today), [items, filters, today]);
  const sources = [...new Map(items.map(item => [getNegotiationSourceKey(item), `${item.sourceCode} · ${item.sourceName}`])).entries()]
    .sort((a, b) => a[1].localeCompare(b[1], 'it'));
  const hasMultipleSources = sources.length > 1;
  const groups = new Map<string, Negotiation[]>();
  for (const item of filtered) {
    const key = getNegotiationSourceKey(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  const proposals = [...new Map(items.map(item => [item.categoryId, item.proposalLabel])).entries()];
  const advancedFilterCount = [filters.dateFrom, filters.dateTo, filters.birthDate, filters.minDays, filters.maxDays].filter(Boolean).length;
  const filtersActive = Boolean(advancedFilterCount || filters.search || filters.source || filters.categoryId || filters.status !== 'all');
  const setFilter = (key: keyof NegotiationFilters, value: string) => setFilters(previous => ({ ...previous, [key]: value }));
  const updateStatus = async (id: string, status: NegotiationStatus) => {
    if (updatingRef.current) return;
    updatingRef.current = true;
    setUpdatingId(id);
    setSaveError('');
    try {
      await setNegotiationStatus(id, status);
    } catch (error) {
      setSaveError(getNegotiationErrorMessage(error));
    } finally {
      updatingRef.current = false;
      setUpdatingId('');
    }
  };

  return (
    <section className="space-y-4" aria-labelledby="negotiations-title">
      <div>
        <h2 id="negotiations-title" className="employee-page-title flex items-center gap-2 text-xl font-bold text-slate-900">
          <Handshake size={22} className="text-[#003781]" aria-hidden="true" /> Trattative
        </h2>
        {!loading && !loadError && (
          <p className="mt-1 text-sm text-slate-600" aria-live="polite">
            {filtersActive ? `${filtered.length} di ${items.length} trattative` : `${items.length} ${items.length === 1 ? 'trattativa' : 'trattative'}`}
          </p>
        )}
      </div>
      <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-4">
        <div className={`grid grid-cols-2 gap-3 ${hasMultipleSources ? 'sm:grid-cols-4 lg:grid-cols-[minmax(0,1.5fr)_repeat(3,minmax(0,1fr))]' : 'sm:grid-cols-[minmax(0,1.5fr)_repeat(2,minmax(0,1fr))]'}`}>
          <label className="col-span-2 min-w-0 text-xs font-semibold text-slate-700 sm:col-span-1">Cerca
            <input type="search" value={filters.search} onChange={event => setFilter('search', event.target.value)} placeholder="Cliente, CF, partita IVA o targa" className={filterClass} />
          </label>
          <label className="min-w-0 text-xs font-semibold text-slate-700">Proposta
            <select value={filters.categoryId} onChange={event => setFilter('categoryId', event.target.value)} className={filterClass}>
              <option value="">Tutte le proposte</option>
              {proposals.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </select>
          </label>
          {hasMultipleSources && (
            <label className="min-w-0 text-xs font-semibold text-slate-700">Fonte
              <select value={filters.source} onChange={event => setFilter('source', event.target.value)} className={filterClass}>
                <option value="">Tutte le fonti</option>
                {sources.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
              </select>
            </label>
          )}
          <label className={`min-w-0 text-xs font-semibold text-slate-700 ${hasMultipleSources ? 'col-span-2 sm:col-span-1' : ''}`}>Stato
            <select value={filters.status} onChange={event => setFilter('status', event.target.value)} className={filterClass}>
              <option value="all">Tutti gli stati</option>
              {Object.entries(STATUS_LABELS).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
            </select>
          </label>
        </div>
        <details className="group border-t border-slate-100 pt-2">
          <summary className="flex min-h-8 w-fit cursor-pointer list-none items-center gap-2 rounded text-sm font-semibold text-[#003781] [&::-webkit-details-marker]:hidden">
            <SlidersHorizontal size={15} aria-hidden="true" /> Altri filtri
            {advancedFilterCount > 0 && <span>({advancedFilterCount})</span>}
            <ChevronDown size={15} className="group-open:rotate-180" aria-hidden="true" />
          </summary>
          <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <label className="min-w-0 text-xs font-semibold text-slate-700">Proposta dal
              <input type="date" value={filters.dateFrom} onChange={event => setFilter('dateFrom', event.target.value)} className={filterClass} />
            </label>
            <label className="min-w-0 text-xs font-semibold text-slate-700">Proposta al
              <input type="date" value={filters.dateTo} onChange={event => setFilter('dateTo', event.target.value)} className={filterClass} />
            </label>
            <label className="min-w-0 text-xs font-semibold text-slate-700">Data di nascita
              <input type="date" value={filters.birthDate} onChange={event => setFilter('birthDate', event.target.value)} className={filterClass} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="min-w-0 text-xs font-semibold text-slate-700">Giorni min.
                <input type="number" min="0" step="1" value={filters.minDays} onChange={event => setFilter('minDays', event.target.value)} className={filterClass} />
              </label>
              <label className="min-w-0 text-xs font-semibold text-slate-700">Giorni max.
                <input type="number" min="0" step="1" value={filters.maxDays} onChange={event => setFilter('maxDays', event.target.value)} className={filterClass} />
              </label>
            </div>
          </div>
        </details>
        {filtersActive && (
          <button type="button" onClick={() => setFilters({ ...EMPTY_NEGOTIATION_FILTERS })} className="inline-flex min-h-8 items-center gap-1.5 rounded text-sm font-semibold text-[#003781]">
            <RotateCcw size={14} aria-hidden="true" /> Azzera filtri
          </button>
        )}
      </div>
      {(loadError || saveError) && <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">{loadError || saveError}</p>}
      {loading ? (
        <p role="status" className="flex justify-center gap-2 rounded-xl border border-slate-200 bg-white py-12 text-sm text-slate-600">
          <Loader2 size={18} className="animate-spin" aria-hidden="true" /> Caricamento trattative...
        </p>
      ) : filtered.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white px-4 py-14 text-center">
          <Handshake size={32} className="mx-auto mb-3 text-slate-300" aria-hidden="true" />
          <p className="font-bold text-slate-700">{loadError ? 'Trattative non disponibili' : items.length ? 'Nessuna trattativa corrisponde ai filtri' : 'Nessuna proposta registrata'}</p>
          {!loadError && !items.length && <p className="mt-1 text-sm text-slate-600">Usa il + su una voce di proposta nel report giornaliero.</p>}
        </div>
      ) : sources.map(([key, label]) => {
        const group = groups.get(key);
        if (!group) return null;
        return (
          <section key={key} aria-label={`Fonte ${label}`} className="overflow-hidden rounded-xl border border-slate-200 bg-white">
            <h3 className="employee-section-title flex flex-wrap items-baseline gap-x-2 border-b border-slate-200 px-4 py-3 text-sm font-bold text-slate-900 lg:px-5">
              <span className="text-xs font-semibold text-slate-600">Fonte</span> {label}
            </h3>
            <div aria-hidden="true" className={`hidden gap-x-4 border-b border-slate-200 bg-slate-50 px-5 py-2.5 text-xs font-semibold text-slate-600 lg:grid ${rowColumns}`}>
              <span>Proposta</span><span>Cliente</span><span>Data proposta</span><span>Stato</span>{notesEnabled && <span>Note (facoltative)</span>}
            </div>
            <ul role="list" className="divide-y divide-slate-200">
              {group.map(item => {
                const Icon = getReportCategoryIcon(categoryIcons.get(item.categoryId) ?? 'clipboard-check');
                const customerName = getNegotiationCustomerName(item);
                const days = daysSinceProposal(item.proposalDate, today);
                return (
                  <li key={item.id} className={`grid grid-cols-[minmax(0,1fr)_7.5rem] items-start gap-x-4 gap-y-3 px-4 py-4 text-sm hover:bg-slate-50/70 lg:px-5 ${rowColumns}`}>
                    <div className="flex min-w-0 items-start gap-3">
                      <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-blue-50 text-[#003781]">
                        <Icon size={19} aria-hidden="true" />
                      </span>
                      <div className="min-w-0 break-words">
                        <h4 className="employee-item-title font-bold text-slate-900">{item.proposalLabel}</h4>
                        {item.vehiclePlate && <p className="mt-0.5 text-xs text-slate-600">Targa <span className="font-mono font-semibold text-slate-800">{item.vehiclePlate}</span></p>}
                        {item.coverageStartDate && <p className="mt-0.5 text-xs text-slate-600">Decorrenza <time dateTime={item.coverageStartDate}>{displayDate(item.coverageStartDate)}</time></p>}
                      </div>
                    </div>
                    <div className="min-w-0 break-words">
                      <p className="font-semibold text-slate-900">{customerName}</p>
                      {item.identifierKind === 'company' ? (
                        <p className="mt-0.5 text-xs text-slate-600">P. IVA <span className="font-mono">{item.vatNumber}</span></p>
                      ) : (
                        <>
                          <p className="mt-0.5 text-xs text-slate-600">CF <span className="font-mono">{item.fiscalCode}</span></p>
                          <p className="mt-0.5 text-xs text-slate-600">Data di nascita <time dateTime={item.birthDate}>{displayDate(item.birthDate)}</time></p>
                          {item.phone && <p className="mt-0.5 text-xs text-slate-600">Telefono <a className="text-[#003781] underline" href={'tel:' + item.phone.replace(/[^\d+]/g, '')}>{item.phone}</a></p>}
                          {item.email && <p className="mt-0.5 break-all text-xs text-slate-600">Email <a className="text-[#003781] underline" href={'mailto:' + encodeURIComponent(item.email)}>{item.email}</a></p>}
                        </>
                      )}
                    </div>
                    <div>
                      <p className="text-xs font-semibold text-slate-600 lg:sr-only">Data proposta</p>
                      <time dateTime={item.proposalDate} className="font-medium tabular-nums text-slate-800">{displayDate(item.proposalDate)}</time>
                      <p className="mt-0.5 text-xs text-slate-600">{days === 0 ? 'Oggi' : days === 1 ? '1 giorno fa' : `${days} giorni fa`}</p>
                    </div>
                    <div className="col-start-2 row-start-1 lg:col-start-auto lg:row-start-auto">
                      <select
                        aria-label={`Stato: ${item.proposalLabel} per ${customerName}`}
                        value={item.status}
                        onChange={event => updateStatus(item.id, event.target.value as NegotiationStatus)}
                        disabled={Boolean(updatingId || loadError)}
                        className={`min-h-9 w-full rounded-lg border px-2 text-sm font-semibold disabled:opacity-70 ${STATUS_STYLES[item.status]}`}
                      >
                        {Object.entries(STATUS_LABELS).map(([status, label]) => <option key={status} value={status}>{label}</option>)}
                      </select>
                      {updatingId === item.id && <p role="status" className="mt-1 text-xs text-slate-600">Salvataggio...</p>}
                    </div>
                    {notesEnabled && <div className="col-span-2 min-w-0 lg:col-span-1">
                      <NegotiationNotes item={item} disabled={Boolean(loadError)} />
                    </div>}
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </section>
  );
}
