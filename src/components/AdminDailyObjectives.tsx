import { useEffect, useState } from 'react';
import { doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { Save } from 'lucide-react';
import { createEmptyDailyObjectives, type DailyObjectives, type UserProfile } from '../constants';
import { auth, db } from '../firebase';
import { hasNegotiationsAccess } from '../negotiationModel';
import { PILOT_REPORT_CATEGORIES, PILOT_REPORT_SECTIONS, PILOT_RETIRED_CATEGORIES } from '../pilotReportCatalog';
import { getReportCategoryIcon, useReportCategories, type ReportCategory } from '../reportCatalog';
import { CurrentReportRows, ReportAreaPicker } from './AdminReporting';

export default function AdminDailyObjectives({ employees }: { employees: UserProfile[] }) {
  const [objectives, setObjectives] = useState<DailyObjectives | null>(null);
  const [selectedTarget, setSelectedTarget] = useState('all');
  const [sectionId, setSectionId] = useState(PILOT_REPORT_SECTIONS[0].id);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState('');
  const { categories, loading } = useReportCategories();
  const target = employees.find(employee => employee.uid === selectedTarget);
  const targetId = target?.uid ?? 'all';
  const usesTraditionalReport = Boolean(target && !hasNegotiationsAccess(target.email));

  useEffect(() => {
    if (loading) return;
    return onSnapshot(doc(db, 'daily_objectives', 'current'), snapshot => {
      const stored = snapshot.exists()
        ? snapshot.data() as Partial<DailyObjectives> & Record<string, unknown> : {};
      const baseValues = { ...stored.values };
      for (const { id } of [...categories, ...PILOT_REPORT_CATEGORIES, ...PILOT_RETIRED_CATEGORIES]) {
        if (typeof stored[id] === 'number') baseValues[id] = stored[id];
      }
      setObjectives({
        ...createEmptyDailyObjectives(),
        enabled: stored.enabled === true,
        values: baseValues,
        byUser: stored.byUser || {},
      });
      setLoadError('');
    }, () => setLoadError('Non è stato possibile caricare gli obiettivi.'));
  }, [categories, loading]);

  if (loadError) return <p role="alert" className="admin-panel admin-empty text-red-700">{loadError}</p>;
  if (!objectives) return <p role="status" className="admin-panel admin-empty">Caricamento obiettivi…</p>;

  const personal = objectives.byUser[targetId];
  const values = personal?.values ?? objectives.values;
  const hasOverrides = Object.keys(objectives.byUser).length > 0;

  function objectiveInput(category: ReportCategory, area: string) {
    return <input type="number" min="0" step="1" inputMode="numeric" className="admin-field w-20 text-right"
      aria-label={`Obiettivo ${category.label}, ${area}`}
      value={values[category.id] || 0} disabled={saving}
      onChange={event => {
        if (!objectives) return;
        const nextValues = { ...values, [category.id]: Math.max(0, Math.floor(Number(event.target.value) || 0)) };
        setSaved(false);
        setObjectives(targetId === 'all' ? { ...objectives, values: nextValues }
          : { ...objectives, byUser: { ...objectives.byUser, [targetId]: { ...personal, values: nextValues } } });
      }} />;
  }

  async function save() {
    if (!objectives || saving) return;
    setSaving(true);
    setSaved(false);
    setError('');
    try {
      await setDoc(doc(db, 'daily_objectives', 'current'), {
        enabled: objectives.enabled,
        values: objectives.values,
        byUser: objectives.byUser,
        updatedBy: auth.currentUser?.displayName || auth.currentUser?.email || 'Agente',
        updatedAt: serverTimestamp(),
      });
      setSaved(true);
    } catch (saveError) {
      console.error('Error saving daily objectives:', saveError);
      setError('Non è stato possibile salvare gli obiettivi.');
    } finally {
      setSaving(false);
    }
  }

  return <div className="admin-stack">
    <section className="admin-panel admin-toolbar">
      <label><span>Destinatario</span>
        <select className="admin-field" value={targetId} disabled={saving} onChange={event => {
          setSelectedTarget(event.target.value);
          const employee = employees.find(item => item.uid === event.target.value);
          setSectionId(employee && !hasNegotiationsAccess(employee.email) ? 'legacy' : PILOT_REPORT_SECTIONS[0].id);
        }}>
          <option value="all">Tutti i dipendenti</option>
          {[...employees].sort((a, b) => a.name.localeCompare(b.name, 'it')).map(employee => <option value={employee.uid} key={employee.uid}>{employee.name}</option>)}
        </select>
      </label>
      <label className="flex items-center gap-2 min-h-10 font-semibold">
        <input type="checkbox" className="size-4 accent-allianz-blue" checked={objectives.enabled} disabled={saving} onChange={event => {
          setSaved(false);
          setObjectives({ ...objectives, enabled: event.target.checked });
        }} />
        Attiva gli obiettivi in Front Line
      </label>
    </section>
    <p className="admin-description">{target ? personal ? 'Stai modificando gli obiettivi personalizzati di questo dipendente.' : 'Questo dipendente eredita gli obiettivi comuni. Modifica un valore per personalizzarli.'
      : 'Gli obiettivi comuni si applicano ai dipendenti senza una configurazione personale.'} Imposta un valore superiore a zero per mostrare la voce in Front Line.</p>
    <ReportAreaPicker value={sectionId} onChange={setSectionId} legacy={targetId === 'all' || usesTraditionalReport} />
    <section className="admin-panel overflow-hidden">
      {sectionId === 'legacy' ? <>
        <div className="admin-panel-head"><h2>Voci tradizionali</h2><p>Obiettivi per i dipendenti che usano la rendicontazione tradizionale.</p></div>
        {categories.map(category => {
          const Icon = getReportCategoryIcon(category.iconKey);
          return <div key={category.id} className="admin-data-row"><Icon size={18} className="text-allianz-blue shrink-0" />
            <strong className="flex-1">{category.label}</strong>{objectiveInput(category, 'Voci tradizionali')}
          </div>;
        })}
      </> : <CurrentReportRows sectionId={sectionId} renderAction={category =>
        objectiveInput(category, PILOT_REPORT_SECTIONS.find(section => section.id === sectionId)?.title ?? '')} />}
    </section>
    <div className="admin-panel admin-toolbar sticky bottom-2 shadow-md">
      <div className="text-sm" aria-live="polite">
        {error ? <p className="text-red-700">{error}</p> : saved ? <p className="text-emerald-800">Obiettivi salvati.</p>
          : <p className="text-slate-600">Salva per pubblicare le modifiche in Front Line.</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        {hasOverrides && targetId === 'all' && <button className="admin-button" disabled={saving} onClick={() => {
          if (!window.confirm('Rimuovere tutte le configurazioni personali? La modifica sarà effettiva dopo il salvataggio.')) return;
          setSaved(false);
          setObjectives({ ...objectives, byUser: {} });
        }}>Ripristina obiettivi comuni per tutti</button>}
        <button className="admin-primary" disabled={saving} onClick={save}><Save size={17} />{saving ? 'Salvataggio…' : 'Salva obiettivi'}</button>
      </div>
    </div>
  </div>;
}
