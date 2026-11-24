import { useMemo, useState } from 'react';
import { addDays, differenceInCalendarDays, format, parseISO } from 'date-fns';
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { ChevronDown } from 'lucide-react';
import { getReportCategoryValue, type DailyReport } from '../constants';
import { PILOT_REPORT_CATEGORIES, PILOT_REPORT_SECTIONS, type PilotReportCategory } from '../pilotReportCatalog';
import { getReportCategoryIcon, type ReportCategory } from '../reportCatalog';

const number = new Intl.NumberFormat('it-IT');
const currentIds = new Set(PILOT_REPORT_CATEGORIES.map(category => category.id));
const sections = PILOT_REPORT_SECTIONS.map(section => ({
  ...section, ids: section.categories.flatMap(category => (category.proposalOptions ?? [category]).map(item => item.id)),
}));

export function AdminReportCatalog() {
  const [sectionId, setSectionId] = useState(sections[0].id);
  return <div className="admin-stack">
    <p className="admin-description">Voci presenti nella rendicontazione Front Line, nell’ordine in cui compaiono durante la compilazione.</p>
    <ReportAreaPicker value={sectionId} onChange={setSectionId} />
    <section className="admin-panel overflow-hidden">
      <CurrentReportRows sectionId={sectionId} />
    </section>
  </div>;
}

export function ReportAreaPicker({ value, onChange, legacy = false }: {
  value: string; onChange: (id: string) => void; legacy?: boolean;
}) {
  return <nav className="admin-tabbar" aria-label="Aree della rendicontazione">
    {sections.map(section => <button key={section.id} aria-current={value === section.id ? 'true' : undefined} onClick={() => onChange(section.id)}>{section.title}</button>)}
    {legacy && <button aria-current={value === 'legacy' ? 'true' : undefined} onClick={() => onChange('legacy')}>Voci tradizionali</button>}
  </nav>;
}

export function CurrentReportRows({ sectionId, renderAction }: {
  sectionId: string; renderAction?: (category: PilotReportCategory) => React.ReactNode;
}) {
  const section = sections.find(item => item.id === sectionId);
  if (!section) return null;
  return <>
    <div className="admin-panel-head"><h2>{section.title}</h2><p>{section.description}</p></div>
    <div>{section.categories.map((category, index) => {
      const groupStarts = category.group && category.group !== section.categories[index - 1]?.group;
      const Icon = getReportCategoryIcon(category.iconKey);
      return <div key={category.id}>
        {groupStarts && <h3 className="admin-row-group">{category.group}</h3>}
        <div className="admin-data-row">
          <Icon size={19} className="shrink-0 text-allianz-blue" aria-hidden="true" />
          <div className="min-w-0 flex-1"><strong>{category.label}</strong><small>{category.activity}</small></div>
          {!category.proposalOptions && renderAction?.(category)}
        </div>
        {category.proposalOptions?.map(option => <div key={option.id} className="admin-data-row admin-data-child">
          <div className="min-w-0 flex-1">{option.label}</div>{renderAction?.(option)}
        </div>)}
      </div>;
    })}</div>
  </>;
}

export function AdminActivityBreakdown({ totals, categories }: {
  totals: Record<string, number>; categories: ReportCategory[];
}) {
  const [expanded, setExpanded] = useState('');
  const historical = categories.filter(category => !currentIds.has(category.id) && totals[category.id]);
  const areas = [
    ...sections,
    ...(historical.length ? [{ id: 'historical', title: 'Voci storiche', ids: historical.map(category => category.id) }] : []),
  ];
  const sum = (ids: string[]) => ids.reduce((total, id) => total + (totals[id] ?? 0), 0);
  const grandTotal = sum(categories.map(category => category.id));
  return <section className="admin-panel overflow-hidden">
    <div className="admin-panel-head flex flex-wrap items-center justify-between gap-2">
      <div><h2>Attività del periodo</h2><p>Seleziona un’area per vedere le attività registrate.</p></div>
      <div className="admin-panel-total"><strong>{number.format(grandTotal)}</strong><span>Totale attività</span></div>
    </div>
    <div className="admin-area-grid" style={{ '--areas': areas.length } as React.CSSProperties}>
      {areas.map(area => <button key={area.id} type="button" aria-expanded={expanded === area.id}
        aria-controls="admin-area-detail" onClick={() => setExpanded(expanded === area.id ? '' : area.id)}>
        <span>{area.title}</span><strong>{number.format(sum(area.ids))}</strong><ChevronDown size={16} aria-hidden="true" />
      </button>)}
    </div>
    <div id="admin-area-detail" hidden={!expanded}>
      {expanded && (() => {
        const area = areas.find(item => item.id === expanded);
        const rows = (area?.ids ?? []).flatMap(id => {
          const category = categories.find(item => item.id === id);
          return category && totals[id] ? [{ ...category, total: totals[id] }] : [];
        });
        return rows.length ? <dl className="admin-area-detail">
          {rows.map(row => <div key={row.id}><dt>{row.label}</dt><dd>{number.format(row.total)}</dd></div>)}
        </dl> : <p className="admin-empty">Nessuna attività registrata in quest’area.</p>;
      })()}
    </div>
  </section>;
}

type Employee = { uid: string; name: string; total: number };

export function AdminEmployeeDetail({ employee, employees, onEmployeeChange, reports, categories, period }: {
  employee: Employee; employees: Employee[]; onEmployeeChange: (uid: string) => void;
  reports: DailyReport[]; categories: ReportCategory[]; period: { start: string; end: string };
}) {
  const [activity, setActivity] = useState('');
  const { totals, daily } = useMemo(() => {
    const totals: Record<string, number> = {};
    const daily = new Map<string, { total: number; selected: number }>();
    for (const report of reports) {
      const day = daily.get(report.date) ?? { total: 0, selected: 0 };
      for (const category of categories) {
        const value = getReportCategoryValue(report, category.id);
        totals[category.id] = (totals[category.id] ?? 0) + value;
        day.total += value;
        if (category.id === activity) day.selected += value;
      }
      daily.set(report.date, day);
    }
    return { totals, daily };
  }, [activity, categories, reports]);
  const trend = useMemo(() => {
    const start = parseISO(period.start);
    const days = differenceInCalendarDays(parseISO(period.end), start) + 1;
    const step = Math.max(1, Math.ceil(days / 31));
    const points: { date: string; label: string; count: number }[] = [];
    for (let index = 0; index < days; index += step) {
      const lastIndex = Math.min(days, index + step) - 1;
      const first = format(addDays(start, index), 'dd/MM');
      const last = format(addDays(start, lastIndex), 'dd/MM');
      points.push({ date: first, label: lastIndex > index ? `${first} – ${last}` : first, count: 0 });
    }
    for (const [date, values] of daily) {
      const index = Math.floor(differenceInCalendarDays(parseISO(date), start) / step);
      if (points[index]) points[index].count += activity ? values.selected : values.total;
    }
    return points;
  }, [activity, daily, period]);

  return <>
    <div className="admin-panel admin-toolbar">
      <label><span>Dipendente</span><select className="admin-field max-w-full" value={employee.uid} onChange={event => onEmployeeChange(event.target.value)}>
        {employees.map(item => <option key={item.uid} value={item.uid}>{item.name}</option>)}
      </select></label>
    </div>
    <AdminActivityBreakdown totals={totals} categories={categories} />
    <section className="admin-panel">
      <div className="admin-panel-head flex flex-wrap items-end justify-between gap-3">
        <div><h2>Andamento nel tempo</h2><p>Consulta il totale o scegli una singola attività.</p></div>
        <label><span>Attività</span><select className="admin-field max-w-[300px] w-full" value={activity} onChange={event => setActivity(event.target.value)}>
          <option value="">Tutte le attività</option>
          {sections.map(section => <optgroup key={section.id} label={section.title}>
            {section.ids.flatMap(id => {
              const category = categories.find(item => item.id === id);
              return category && totals[id] ? [<option key={id} value={id}>{category.label}</option>] : [];
            })}
          </optgroup>)}
          {categories.some(category => !currentIds.has(category.id) && totals[category.id]) && <optgroup label="Voci storiche">
            {categories.filter(category => !currentIds.has(category.id) && totals[category.id]).map(category => <option key={category.id} value={category.id}>{category.label}</option>)}
          </optgroup>}
        </select></label>
      </div>
      {!employee.total ? <p className="admin-empty">Nessuna attività registrata nel periodo.</p>
        : trend.length < 2 ? <p className="admin-empty">Attività nella data selezionata <strong>{number.format(trend[0]?.count ?? 0)}</strong>. Seleziona più giorni per vedere il trend.</p>
        : <div className="p-4">
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={trend}>
                <CartesianGrid vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="date" tickLine={false} axisLine={false} tick={{ fontSize: 12 }} minTickGap={24} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={42} tick={{ fontSize: 12 }} />
                <Tooltip labelFormatter={(_, points) => points[0]?.payload?.label ?? ''} />
                <Area type="linear" dataKey="count" name="Attività" stroke="#003781" fill="#deebfa" strokeWidth={2} />
              </AreaChart>
            </ResponsiveContainer>
          </div>
          <details><summary className="admin-link">Dati del grafico</summary>
            <dl className="admin-area-detail">{trend.map((point, index) => <div key={index}><dt>{point.label}</dt><dd>{number.format(point.count)}</dd></div>)}</dl>
          </details>
        </div>}
    </section>
  </>;
}
