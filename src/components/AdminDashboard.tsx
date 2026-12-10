import { useEffect, useMemo, useRef, useState, type ReactNode, type MouseEventHandler } from 'react';
import { collection, onSnapshot, orderBy, query } from 'firebase/firestore';
import {
  endOfMonth, endOfWeek, format, parseISO, startOfMonth, startOfWeek,
} from 'date-fns';
import { it } from 'date-fns/locale';
import {
  ArrowUpRight, BarChart3, CalendarDays, ClipboardList, Download, FileUp,
  LayoutDashboard, List, LogOut, PhoneCall, Target, UserCheck, Users,
} from 'lucide-react';
import { auth, db } from '../firebase';
import { otherAppUrl } from '../lib/useAppSwitch';
import { DAILY_REPORTS_COLLECTION, getAuthorizedAgent, getReportCategoryValue, type DailyReport, type UserProfile } from '../constants';
import { getItalyDate } from '../lib/utils';
import { downloadCSV, escapeCSVCell } from '../lib/csv';
import { DEFAULT_REPORT_CATEGORIES, useReportCategories } from '../reportCatalog';
import { PILOT_REPORT_CATEGORIES, PILOT_REPORT_SECTIONS, PILOT_RETIRED_CATEGORIES, pilotActivityLabel } from '../pilotReportCatalog';
import { AdminActivityBreakdown, AdminEmployeeDetail, AdminReportCatalog } from './AdminReporting';
import AdminCallCenter from './AdminCallCenter';
import AdminDailyObjectives from './AdminDailyObjectives';
import AdminImportPanel from './AdminImportPanel';
import BrandLogo from './BrandLogo';
import './admin.css';

const navigation = [
  { id: 'analisi', label: 'Analisi', title: 'Analisi Front Line', icon: LayoutDashboard, group: 'Rendicontazione' },
  { id: 'rendicontazione', label: 'Rendicontazione', title: 'Rendicontazione giornaliera', icon: ClipboardList, group: 'Rendicontazione' },
  { id: 'obiettivi', label: 'Obiettivi', title: 'Obiettivi giornalieri', icon: Target, group: 'Rendicontazione' },
  { id: 'chiamate', label: 'Monitoraggio chiamate', title: 'Monitoraggio chiamate', icon: PhoneCall, group: 'Chiamate' },
  { id: 'elenco-chiamate', label: 'Elenco chiamate', title: 'Elenco chiamate', icon: List, group: 'Chiamate' },
  { id: 'clienti-acquisiti', label: 'Clienti acquisiti', title: 'Clienti acquisiti', icon: UserCheck, group: 'Chiamate' },
  { id: 'importazioni', label: 'Importazioni', title: 'Importazioni', icon: FileUp, group: 'Dati' },
] as const;

type Tab = typeof navigation[number]['id'];
type TimeRange = 'day' | 'week' | 'month' | 'custom';
const number = new Intl.NumberFormat('it-IT');
const reportAreaById = new Map(PILOT_REPORT_SECTIONS.flatMap(section =>
  section.categories.flatMap(category => (category.proposalOptions ?? [category]).map(item => [item.id, section.title] as const))
));

export default function AdminDashboard({ onAppSwitch }: { onAppSwitch: MouseEventHandler<HTMLAnchorElement> }) {
  const [tab, setTab] = useState<Tab>('analisi');
  const [reportView, setReportView] = useState<'winback' | 'catalog'>('winback');
  const [timeRange, setTimeRange] = useState<TimeRange>('day');
  const [startDate, setStartDate] = useState(getItalyDate);
  const [endDate, setEndDate] = useState(getItalyDate);
  const [reports, setReports] = useState<DailyReport[] | null>(null);
  const [employees, setEmployees] = useState<UserProfile[] | null>(null);
  const [reportError, setReportError] = useState('');
  const [employeeError, setEmployeeError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [employeeId, setEmployeeId] = useState('');
  const { categories: storedCategories, loading: categoriesLoading } = useReportCategories();
  const categories = useMemo(() => [...new Map([
    ...PILOT_REPORT_CATEGORIES.map(category => ({ ...category, label: pilotActivityLabel(category) })),
    ...[...DEFAULT_REPORT_CATEGORIES, ...storedCategories, ...PILOT_RETIRED_CATEGORIES]
      .filter(category => !reportAreaById.has(category.id)),
  ].map(category => [category.id, category])).values()], [storedCategories]);

  useEffect(() => {
    const stopReports = onSnapshot(query(collection(db, DAILY_REPORTS_COLLECTION), orderBy('date', 'desc')), snapshot => {
      setReports(snapshot.docs.map(item => ({ ...item.data(), id: item.id } as DailyReport)));
      setReportError('');
    }, () => setReportError('Non è stato possibile caricare le rendicontazioni.'));
    const stopUsers = onSnapshot(collection(db, 'users'), snapshot => {
      setEmployees(snapshot.docs
        .map(item => item.data() as UserProfile)
        .filter(user => user.role === 'employee' && !getAuthorizedAgent(user.email)));
      setEmployeeError('');
    }, () => setEmployeeError('Non è stato possibile caricare i dipendenti.'));
    return () => { stopReports(); stopUsers(); };
  }, [attempt]);

  const period = useMemo(() => {
    const date = parseISO(startDate);
    const start = timeRange === 'week' ? startOfWeek(date, { weekStartsOn: 1 })
      : timeRange === 'month' ? startOfMonth(date) : date;
    const end = timeRange === 'week' ? endOfWeek(date, { weekStartsOn: 1 })
      : timeRange === 'month' ? endOfMonth(date) : timeRange === 'custom' ? parseISO(endDate) : date;
    return { start: format(start, 'yyyy-MM-dd'), end: format(end, 'yyyy-MM-dd') };
  }, [timeRange, startDate, endDate]);
  const periodValid = period.start <= period.end;
  const filteredReports = useMemo(() => (reports ?? []).filter(report =>
    periodValid && report.date >= period.start && report.date <= period.end
  ), [period, periodValid, reports]);
  const totals = useMemo(() => {
    const byCategory: Record<string, number> = {};
    const byEmployee = new Map<string, number>();
    for (const report of filteredReports) {
      let total = 0;
      for (const { id } of categories) {
        const value = getReportCategoryValue(report, id);
        byCategory[id] = (byCategory[id] ?? 0) + value;
        total += value;
      }
      byEmployee.set(report.userId, (byEmployee.get(report.userId) ?? 0) + total);
    }
    return { byCategory, byEmployee };
  }, [filteredReports, categories]);

  const rankedEmployees = useMemo(() => (employees ?? [])
    .map(employee => ({ ...employee, total: totals.byEmployee.get(employee.uid) ?? 0 }))
    .sort((a, b) => b.total - a.total || a.name.localeCompare(b.name, 'it')), [employees, totals]);
  const activeCount = rankedEmployees.filter(employee => employee.total > 0).length;
  const topSource = activeCount > 0 ? rankedEmployees[0] : undefined;
  const selectedEmployee = rankedEmployees.find(employee => employee.uid === employeeId);
  const page = navigation.find(item => item.id === tab)!;
  const heading = useRef<HTMLHeadingElement>(null);

  function openPage(next: Tab, nextEmployeeId = '') {
    setTab(next);
    setEmployeeId(nextEmployeeId);
    window.requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true });
      window.scrollTo(0, 0);
    });
  }

  function exportReports(bySource: boolean) {
    const rows = bySource ? [
      ['Data', 'Fonte', 'Email', ...categories.map(cat => `${reportAreaById.get(cat.id) ?? 'Storico'} - ${cat.label}`), 'Totale giornaliero'],
      ...[...filteredReports].reverse().map(report => {
        const employee = rankedEmployees.find(item => item.uid === report.userId);
        const values = categories.map(cat => getReportCategoryValue(report, cat.id));
        return [format(parseISO(report.date), 'dd/MM/yyyy'), employee?.name ?? report.userName ?? 'Sconosciuto', employee?.email ?? '', ...values, values.reduce((a, b) => a + b, 0)];
      }),
    ] : [
      ['Area', 'Attività', 'Totale'],
      ...categories.map(cat => [reportAreaById.get(cat.id) ?? 'Storico', cat.label, totals.byCategory[cat.id] ?? 0]),
    ];
    downloadCSV(rows.map(row => row.map(escapeCSVCell).join(';')).join('\r\n'),
      `mancinigroup_${bySource ? 'storico_fonte_giorno' : 'riepilogo_attivita'}_${period.start}.csv`);
  }

  const analysisError = reportError || employeeError;
  return (
    <div className="admin-shell">
      <aside className="admin-sidebar">
        <div className="admin-brand">
          <BrandLogo className="w-40 max-w-full" />
          <small>Amministrazione</small>
        </div>
        <nav aria-label="Navigazione amministrativa">
          {['Rendicontazione', 'Chiamate', 'Dati'].map(group => (
            <div key={group} className="admin-nav-group">
              <p>{group}</p>
              {navigation.filter(item => item.group === group).map(({ id, label, icon: Icon }) => (
                <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => openPage(id)}>
                  <Icon size={17} aria-hidden="true" />{label}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <button className="admin-signout" onClick={() => void auth.signOut()}><LogOut size={17} /> Esci</button>
      </aside>

      <main className="admin-main">
        <header className="admin-page-head">
          <p className="admin-kicker">{page.group}</p>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 ref={heading} tabIndex={-1}>{selectedEmployee?.name ?? page.title}</h1>
            {selectedEmployee && <button className="admin-button" onClick={() => openPage('analisi')}>Torna ad Analisi</button>}
            <a href={otherAppUrl} onClick={onAppSwitch} className="admin-button inline-flex items-center gap-2">
              <ArrowUpRight size={16} aria-hidden="true" /> Passa a Energia
            </a>
          </div>
        </header>
        {tab === 'analisi' && (
          <div className="admin-stack">
            <section className="admin-panel admin-toolbar" aria-label="Periodo e esportazione">
              <div className="flex flex-wrap items-end gap-3">
                <label><span>Periodo</span>
                  <select className="admin-field" value={timeRange} onChange={event => setTimeRange(event.target.value as TimeRange)}>
                    <option value="day">Giorno</option><option value="week">Settimana</option>
                    <option value="month">Mese</option><option value="custom">Intervallo</option>
                  </select>
                </label>
                <label><span>{timeRange === 'custom' ? 'Dal' : 'Data di riferimento'}</span>
                  <input className="admin-field" type="date" value={startDate} onChange={event => event.target.value && setStartDate(event.target.value)} />
                </label>
                {timeRange === 'custom' && <label><span>Al</span>
                  <input className="admin-field" type="date" value={endDate} onChange={event => event.target.value && setEndDate(event.target.value)} />
                </label>}
              </div>
              <details className="admin-export">
                <summary className="admin-button"><Download size={16} /> Esporta</summary>
                <div>
                  <button disabled={!filteredReports.length} onClick={() => exportReports(false)}>Riepilogo attività</button>
                  <button disabled={!filteredReports.length} onClick={() => exportReports(true)}>Storico per fonte e giorno</button>
                </div>
              </details>
            </section>
            {!periodValid ? <p role="alert" className="admin-panel p-5 text-red-700">La data finale deve essere uguale o successiva a quella iniziale.</p>
              : analysisError ? <div role="alert" className="admin-panel p-5 flex flex-wrap items-center gap-3">{analysisError} <button className="admin-button" onClick={() => { setReportError(''); setEmployeeError(''); setAttempt(value => value + 1); }}>Riprova</button></div>
              : !reports || !employees || categoriesLoading ? <p role="status" className="admin-panel p-5">Caricamento analisi…</p>
              : selectedEmployee ? <AdminEmployeeDetail key={employeeId} employee={selectedEmployee} employees={rankedEmployees} onEmployeeChange={setEmployeeId} reports={filteredReports.filter(report => report.userId === employeeId)} categories={categories} period={period} />
              : <>
                <div className="admin-period"><CalendarDays size={16} /> {format(parseISO(period.start), 'd MMM yyyy', { locale: it })}{period.start !== period.end && ` – ${format(parseISO(period.end), 'd MMM yyyy', { locale: it })}`}</div>
                <div className="admin-kpis">
                  <Metric icon={<Users size={19} />} label="Dipendenti attivi" value={number.format(activeCount)} detail={`su ${number.format(rankedEmployees.length)} dipendenti`} />
                  <Metric icon={<BarChart3 size={19} />} label="Fonte con più attività" value={topSource?.name ?? '—'} detail={topSource ? `${number.format(topSource.total)} ${topSource.total === 1 ? 'attività registrata' : 'attività registrate'}` : 'Nessuna attività registrata'} />
                </div>
                <AdminActivityBreakdown totals={totals.byCategory} categories={categories} />
                <section className="admin-panel overflow-hidden">
                  <div className="admin-panel-head"><h2>Analisi dipendenti</h2><p>Attività registrate nel periodo per dipendente.</p></div>
                  {rankedEmployees.length ? <table className="admin-table">
                    <thead><tr><th scope="col">Dipendente</th><th scope="col" className="text-right">Attività</th><th scope="col"><span className="sr-only">Dettaglio</span></th></tr></thead>
                    <tbody>{rankedEmployees.map(employee => <tr key={employee.uid}>
                      <th scope="row">{employee.name}</th><td className="text-right tabular-nums">{number.format(employee.total)}</td>
                      <td className="text-right"><button className="admin-link" aria-label={`Analizza ${employee.name}`} onClick={() => openPage('analisi', employee.uid)}>Analizza <ArrowUpRight size={15} aria-hidden="true" /></button></td>
                    </tr>)}</tbody>
                  </table> : <p className="admin-empty">Nessun dipendente disponibile.</p>}
                </section>
              </>}
          </div>
        )}
        {tab === 'rendicontazione' && (
          <div className="admin-stack">
            <nav className="admin-tabbar" aria-label="Sezioni della rendicontazione">
              <button type="button" aria-current={reportView === 'winback' ? 'true' : undefined}
                onClick={() => setReportView('winback')}>Clienti recuperati dal Winback</button>
              <button type="button" aria-current={reportView === 'catalog' ? 'true' : undefined}
                onClick={() => setReportView('catalog')}>Voci della rendicontazione</button>
            </nav>
            {reportView === 'winback' ? <AdminCallCenter showList acquisitions="winback" /> : <AdminReportCatalog />}
          </div>
        )}
        {tab === 'obiettivi' && <AdminDailyObjectives employees={employees ?? []} />}
        {(tab === 'chiamate' || tab === 'elenco-chiamate') && <AdminCallCenter showList={tab === 'elenco-chiamate'} onOpenList={() => openPage('elenco-chiamate')} />}
        {tab === 'clienti-acquisiti' && <AdminCallCenter showList acquisitions="all" />}
        {tab === 'importazioni' && <AdminImportPanel />}
      </main>
    </div>
  );
}

function Metric({ icon, label, value, detail }: { icon: ReactNode; label: string; value: string; detail: string }) {
  return <div className="admin-kpi"><span className="admin-kpi-icon">{icon}</span><div>
    <p>{label}</p><strong>{value}</strong><small>{detail}</small>
  </div></div>;
}
