import React, { useEffect, useMemo, useRef, useState } from 'react';
import { collection, onSnapshot, or, query, where } from 'firebase/firestore';
import {
  CalendarClock,
  ChevronDown,
  Clock3,
  Download,
  PhoneCall,
  Search,
  SlidersHorizontal,
} from 'lucide-react';
import { addDays, format, isValid, parseISO, startOfMonth, startOfWeek } from 'date-fns';
import { it } from 'date-fns/locale';
import { db } from '../firebase';
import {
  Campaign,
  CALL_TRACKING_START_DATE,
  CallTask,
  getTaskCategoryLabel,
  getTaskEffectiveDate,
  isCampaignTaskEligible,
  isTaskActionable,
  isTaskBeforeTrackingStart,
  isTaskCampaignWindowOpen,
  isTaskClosed,
  isTaskExpired,
} from '../callCenter';
import {
  CALL_STATUSES,
  CallStatusId,
  isCallCategoryEnabled,
} from '../callWorkflowConfig';
import { downloadCSV, escapeCSVCell } from '../lib/csv';
import { getItalyDate } from '../lib/utils';
import { isTaskInHistory } from '../callHistory';
import {
  canRegisterAcquisition,
  getTaskAcquisitionDate,
  isTaskAcquired,
  saveCallAcquisition,
} from '../callAcquisitions';
import { AdminWinbackReport } from './AdminReporting';
import CallCategoryFilter, {
  CallCategorySelection,
  CampaignFilterOption,
} from './CallCategoryFilter';

const PAGE_SIZE = 25;
const OPERATIONAL_VIEWS = ['today', 'overdue', 'next7', 'active', 'worked', 'workedPossible', 'possible', 'history'] as const;
const WINBACK_PERFORMANCE_ID = '__winback__';
const ACQUISITION_VIEWS = ['acquired', 'toRegister'] as const;
type OperationalView = typeof OPERATIONAL_VIEWS[number] | typeof ACQUISITION_VIEWS[number];
type WorkPeriod = 'all' | 'today' | 'week' | 'month' | 'custom';
type DateRange = {
  start: string;
  end: string;
};
type BreakdownSegment = {
  id: string;
  label: string;
  count: number;
  className: string;
};
type SourceActivityRow = {
  sourceCode: string;
  sourceName: string;
  count: number;
};
type CampaignSourcePerformance = {
  sourceCode: string;
  sourceName: string;
  possible: number;
  worked: number;
  expired: number;
  open: number;
};
type CampaignPerformance = {
  campaign: Campaign;
  possible: number;
  worked: number;
  expired: number;
  open: number;
  sources: CampaignSourcePerformance[];
};

export default function AdminCallCenter({ showList, onOpenList, acquisitions }: {
  showList: boolean;
  onOpenList?: () => void;
  acquisitions?: 'all' | 'winback';
}) {
  const acquisitionsOnly = Boolean(acquisitions);
  const winbackReport = acquisitions === 'winback';
  const [tasks, setTasks] = useState<CallTask[]>([]);
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [loadedQuery, setLoadedQuery] = useState('');
  const [loadError, setLoadError] = useState('');
  const [savingTaskId, setSavingTaskId] = useState('');
  const [acquisitionFeedback, setAcquisitionFeedback] = useState<{ message: string; error: boolean } | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<CallStatusId | 'all'>('all');
  const [selectedCategories, setSelectedCategories] = useState<CallCategorySelection[]>([]);
  const [source, setSource] = useState('all');
  const [assignee, setAssignee] = useState('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [operationalView, setOperationalView] = useState<OperationalView>(acquisitionsOnly ? 'acquired' : 'today');
  const [workPeriod, setWorkPeriod] = useState<WorkPeriod>('all');
  const [workStartDate, setWorkStartDate] = useState('');
  const [workEndDate, setWorkEndDate] = useState('');
  const [expandedCampaignIds, setExpandedCampaignIds] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const winbackListHeading = useRef<HTMLHeadingElement>(null);
  const today = getItalyDate();
  const nextSevenDays = format(addDays(parseISO(today), 7), 'yyyy-MM-dd');
  const workPeriodRange = useMemo(() => getWorkPeriodRange(
    workPeriod,
    today,
    workStartDate,
    workEndDate,
  ), [workPeriod, today, workStartDate, workEndDate]);
  const taskWindowEnd = useMemo(() => {
    const requestedEnds = [
      nextSevenDays,
      endDate,
      workPeriodRange.end,
    ].filter(Boolean);
    return requestedEnds.reduce((latest, value) =>
      value > latest ? value : latest,
      nextSevenDays,
    );
  }, [endDate, nextSevenDays, workPeriodRange.end]);

  const taskQueryKey = ['history', 'acquired', 'toRegister'].includes(operationalView) && showList
    ? operationalView
    : taskWindowEnd;
  useEffect(() => {
    const tasksCollection = collection(db, 'call_tasks');
    let tasksQuery = query(tasksCollection);
    if (taskQueryKey === 'acquired') {
      tasksQuery = query(tasksCollection, or(
        where('acquisition.recorded', '==', true),
        where('status', '==', 'ripreso'),
      ));
    } else if (taskQueryKey === 'toRegister') {
      tasksQuery = query(tasksCollection, where('status', '!=', 'da_chiamare'));
    } else if (taskQueryKey !== 'history') {
      tasksQuery = query(tasksCollection,
        where('dueDate', '>=', CALL_TRACKING_START_DATE),
        where('dueDate', '<=', taskQueryKey),
      );
    }

    return onSnapshot(tasksQuery, snapshot => {
      setTasks(snapshot.docs.map(item => ({
        ...item.data(),
        id: item.id,
      } as CallTask)).filter(task => !winbackReport || task.category === 'winback'));
      setLoadedQuery(taskQueryKey);
      setLoadError('');
    }, error => {
      console.error('Error loading call tasks:', error);
      setLoadedQuery(taskQueryKey);
      setLoadError(winbackReport
        ? 'Non è stato possibile caricare i clienti recuperati dal Winback.'
        : 'Non è stato possibile caricare le chiamate.');
    });
  }, [taskQueryKey, winbackReport]);

  useEffect(() => {
    if (winbackReport) return;
    return onSnapshot(collection(db, 'campaigns'), snapshot => {
      setCampaigns(snapshot.docs.map(item => ({
        id: item.id,
        ...item.data(),
      } as Campaign)));
    });
  }, [winbackReport]);

  const activeCampaigns = useMemo(
    () => campaigns.filter(campaign => campaign.active),
    [campaigns]
  );
  const activeCampaignsById = useMemo(
    () => new Map(activeCampaigns.map(campaign => [campaign.id, campaign])),
    [activeCampaigns]
  );

  const enabledTasks = useMemo(
    () => tasks.filter(task => {
      if (!isCallCategoryEnabled(task.category)) return false;
      if (task.category !== 'campagna') return true;
      if (!task.campaignId) return false;

      const campaign = activeCampaignsById.get(task.campaignId);
      return Boolean(
        campaign &&
        isCampaignTaskEligible(task, campaign) &&
        task.dueDate >= getCampaignOperationalStartDate(campaign)
      );
    }),
    [tasks, activeCampaignsById]
  );

  const historicalTasks = useMemo(() => tasks.filter(task => isTaskInHistory(task, today)), [tasks, today]);
  const filterOptionTasks = useMemo(() => acquisitionsOnly ? tasks : [...new Map(
    [...enabledTasks, ...historicalTasks].map(task => [task.id, task])
  ).values()], [acquisitionsOnly, tasks, enabledTasks, historicalTasks]);

  const sources = useMemo(
    () => [...new Map(
      filterOptionTasks.map(task => [task.sourceCode, `${task.sourceCode} · ${task.sourceName}`])
    ).entries()].sort((first, second) => first[1].localeCompare(second[1], 'it')),
    [filterOptionTasks]
  );

  const assignees = useMemo(
    () => [...new Set(filterOptionTasks.map(task => task.assignedToName).filter(Boolean))]
      .sort((first, second) => first.localeCompare(second, 'it')),
    [filterOptionTasks]
  );

  const campaignOptions = useMemo<CampaignFilterOption[]>(() => {
    const options = new Map(campaigns.map(campaign => [campaign.id, {
      id: campaign.id,
      label: campaign.name,
    }]));
    filterOptionTasks.forEach(task => {
      if (task.campaignId && !options.has(task.campaignId)) {
        options.set(task.campaignId, {
          id: task.campaignId,
          label: task.campaignName || task.categoryLabel,
        });
      }
    });
    return [...options.values()].sort((first, second) => first.label.localeCompare(second.label, 'it'));
  }, [campaigns, filterOptionTasks]);

  const filteredTasks = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();

    const operationalTasks = operationalView === 'history' ? historicalTasks : enabledTasks;
    const availableTasks = acquisitionsOnly ? tasks : operationalTasks;

    return availableTasks
      .filter(task => {
        const effectiveDate = getTaskEffectiveDate(task);
        const filterDate = getTaskListDate(task, operationalView);
        const matchesSearch = !normalizedSearch || [
          task.clientName,
          task.phone,
          task.policyNumber,
          task.vehiclePlate,
        ].some(value => value?.toLowerCase().includes(normalizedSearch));
        const matchesOperationalView = {
          today: isTaskActionable(task, today),
          overdue: isTaskActionable(task, today) && effectiveDate < today,
          next7: !isTaskClosed(task.status) &&
            isTaskCampaignWindowOpen(task, today) &&
            !isTaskExpired(task, today) &&
            !isTaskBeforeTrackingStart(task) &&
            effectiveDate > today &&
            effectiveDate <= nextSevenDays,
          active: !isTaskClosed(task.status) &&
            isTaskCampaignWindowOpen(task, today) &&
            !isTaskExpired(task, today) &&
            !isTaskBeforeTrackingStart(task),
          worked: isTaskWorked(task) &&
            isDateInRange(getTaskWorkedDate(task), workPeriodRange.start, workPeriodRange.end),
          workedPossible: isTaskPossibleUntilToday(task, today) && isTaskWorked(task),
          possible: isTaskPossibleUntilToday(task, today),
          history: isTaskInHistory(task, today),
          acquired: isTaskAcquired(task),
          toRegister: canRegisterAcquisition(task),
        }[operationalView];

        return matchesSearch && matchesOperationalView &&
          (status === 'all' || task.status === status) &&
          matchesCategorySelection(task, selectedCategories) &&
          (source === 'all' || task.sourceCode === source) &&
          (assignee === 'all' || task.assignedToName === assignee) &&
          (!startDate || (filterDate && filterDate >= startDate)) &&
          (!endDate || (filterDate && filterDate <= endDate));
      })
      .sort((first, second) => {
        const dateComparison = getTaskListDate(first, operationalView)
          .localeCompare(getTaskListDate(second, operationalView));
        if (dateComparison !== 0) return acquisitionsOnly ? -dateComparison : dateComparison;
        return first.clientName.localeCompare(second.clientName, 'it');
      });
  }, [
    acquisitionsOnly,
    tasks,
    enabledTasks,
    historicalTasks,
    search,
    status,
    selectedCategories,
    source,
    assignee,
    startDate,
    endDate,
    operationalView,
    today,
    nextSevenDays,
    workPeriodRange,
  ]);

  useEffect(() => setPage(1), [
    search,
    status,
    selectedCategories,
    source,
    assignee,
    startDate,
    endDate,
    operationalView,
    workPeriod,
    workStartDate,
    workEndDate,
  ]);

  const todayCount = enabledTasks.filter(task => isTaskActionable(task, today)).length;
  const overdueCount = enabledTasks.filter(task =>
    isTaskActionable(task, today) && getTaskEffectiveDate(task) < today
  ).length;
  const nextSevenCount = enabledTasks.filter(task => {
    const effectiveDate = getTaskEffectiveDate(task);
    return !isTaskClosed(task.status) &&
      isTaskCampaignWindowOpen(task, today) &&
      !isTaskExpired(task, today) &&
      !isTaskBeforeTrackingStart(task) &&
      effectiveDate > today &&
      effectiveDate <= nextSevenDays;
  }).length;
  const workedPeriodCount = enabledTasks.filter(task =>
    isTaskWorked(task) &&
    isDateInRange(getTaskWorkedDate(task), workPeriodRange.start, workPeriodRange.end)
  ).length;
  const possibleUntilToday = enabledTasks.filter(task => isTaskPossibleUntilToday(task, today));
  const workedUntilTodayCount = possibleUntilToday.filter(isTaskWorked).length;
  const workedUntilTodayPercent = possibleUntilToday.length > 0
    ? Math.round((workedUntilTodayCount / possibleUntilToday.length) * 100)
    : 0;
  const expiredUntilTodayCount = possibleUntilToday.filter(task =>
    !isTaskWorked(task) && isTaskExpired(task, today)
  ).length;
  const openValidUntilTodayCount = possibleUntilToday.filter(task =>
    !isTaskWorked(task) && !isTaskExpired(task, today)
  ).length;
  const possibleBreakdownSegments: BreakdownSegment[] = [
    {
      id: 'worked',
      label: 'Effettuate',
      count: workedUntilTodayCount,
      className: 'bg-emerald-500',
    },
    {
      id: 'open',
      label: 'Da chiamare valide',
      count: openValidUntilTodayCount,
      className: 'bg-blue-500',
    },
    {
      id: 'expired',
      label: 'Finestra scaduta',
      count: expiredUntilTodayCount,
      className: 'bg-amber-400',
    },
  ];
  const campaignPerformances = useMemo<CampaignPerformance[]>(() => {
    const configuredCampaigns = activeCampaigns.map(campaign =>
      buildCampaignPerformance(
        campaign,
        enabledTasks.filter(task =>
          task.category === 'campagna' && task.campaignId === campaign.id
        ),
        today,
      )
    );
    const winbackCampaign: Campaign = {
      id: WINBACK_PERFORMANCE_ID,
      name: 'Winback',
      description: 'Richiamo clienti usciti in prossimità dell’anniversario.',
      active: true,
    };
    const winbackPerformance = buildCampaignPerformance(
      winbackCampaign,
      enabledTasks.filter(task => task.category === 'winback'),
      today,
    );

    return [...configuredCampaigns, winbackPerformance].sort((first, second) =>
      first.campaign.id === WINBACK_PERFORMANCE_ID
        ? 1
        : second.campaign.id === WINBACK_PERFORMANCE_ID
          ? -1
          : first.campaign.name.localeCompare(second.campaign.name, 'it')
    );
  }, [activeCampaigns, enabledTasks, today]);
  const sourceActivity = useMemo<SourceActivityRow[]>(() => {
    const rows = new Map<string, SourceActivityRow>();

    enabledTasks.forEach(task => {
      if (
        !isTaskWorked(task) ||
        !isDateInRange(getTaskWorkedDate(task), workPeriodRange.start, workPeriodRange.end)
      ) {
        return;
      }

      const existing = rows.get(task.sourceCode);
      if (existing) {
        existing.count += 1;
        return;
      }

      rows.set(task.sourceCode, {
        sourceCode: task.sourceCode,
        sourceName: task.sourceName,
        count: 1,
      });
    });

    return [...rows.values()]
      .sort((first, second) =>
        second.count - first.count ||
        first.sourceCode.localeCompare(second.sourceCode, 'it')
      )
      .slice(0, 8);
  }, [enabledTasks, workPeriodRange]);
  const pageCount = Math.max(1, Math.ceil(filteredTasks.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visibleTasks = filteredTasks.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const resetFilters = () => {
    setSearch('');
    setStatus('all');
    setSelectedCategories([]);
    setSource('all');
    setAssignee('all');
    setStartDate('');
    setEndDate('');
    setPage(1);
  };

  const showMetricTasks = (view: OperationalView) => {
    resetFilters();
    setOperationalView(view);
    onOpenList?.();
  };

  const updateAcquisition = async (task: CallTask, register: boolean) => {
    setSavingTaskId(task.id);
    setAcquisitionFeedback(null);
    try {
      await saveCallAcquisition(task, register);
      setAcquisitionFeedback({
        message: register ? `Acquisizione registrata per ${task.clientName}.` : `Registrazione rimossa per ${task.clientName}.`,
        error: false,
      });
    } catch (error) {
      console.error('Error saving call acquisition:', error);
      setAcquisitionFeedback({
        message: error instanceof Error && error.name === 'Error'
          ? error.message
          : 'Non è stato possibile aggiornare l’acquisizione. Riprova.',
        error: true,
      });
    } finally {
      setSavingTaskId('');
    }
  };

  const exportCalls = () => {
    const headers = [
      'Data chiamata',
      'Data lavorazione',
      'Cliente',
      'Telefono',
      'Categoria',
      'Fonte',
      'Stato',
      'Assegnatario',
      'Polizza',
      'Ramo',
      'Targa',
      'Data evento',
      'Data uscita',
      'Premio lordo annualizzato',
      ...(acquisitionsOnly ? ['Acquisito', 'Data registrazione acquisizione'] : []),
    ];
    const rows = filteredTasks.map(task => [
      formatDate(task.callbackDate || task.dueDate),
      formatDate(getTaskWorkedDate(task)),
      task.clientName,
      task.phone,
      getTaskCategoryLabel(task),
      `${task.sourceCode} - ${task.sourceName}`,
      getOperationalStatus(task, today),
      task.assignedToName || '',
      task.policyNumber,
      task.policyType,
      task.vehiclePlate,
      formatDate(task.eventDate),
      formatDate(task.exitDate),
      task.lastGrossPremium,
      ...(acquisitionsOnly ? [isTaskAcquired(task) ? 'Sì' : 'No', formatDate(getTaskAcquisitionDate(task))] : []),
    ]);
    const csv = [headers, ...rows]
      .map(row => row.map(value => escapeCSVCell(value)).join(';'))
      .join('\r\n');

    const reportName = winbackReport ? 'clienti_recuperati_winback'
      : operationalView === 'acquired' ? 'clienti_acquisiti' : 'monitoraggio_chiamate';
    downloadCSV(csv, `mancinigroup_${reportName}_${today}.csv`);
  };

  if (loadedQuery !== taskQueryKey) {
    return <p role="status" className="admin-panel admin-empty">
      {winbackReport ? 'Caricamento clienti recuperati dal Winback…' : 'Caricamento chiamate…'}
    </p>;
  }
  if (loadError) return <p role="alert" className="admin-panel admin-empty text-red-700">{loadError}</p>;

  const workPeriodControl = <div className="flex flex-wrap items-end gap-3">
    <label><span className="admin-filter-label">Periodo di lavorazione</span>
      <Select value={workPeriod} onChange={value => setWorkPeriod(value as WorkPeriod)}>
        <option value="all">Tutto</option><option value="today">Oggi</option>
        <option value="week">Questa settimana</option><option value="month">Questo mese</option>
        <option value="custom">Personalizzato</option>
      </Select>
    </label>
    {workPeriod === 'custom' && <>
      <label><span className="admin-filter-label">Lavorate dal</span><input className="admin-field" type="date" value={workStartDate} onChange={event => setWorkStartDate(event.target.value)} /></label>
      <label><span className="admin-filter-label">Lavorate al</span><input className="admin-field" type="date" value={workEndDate} onChange={event => setWorkEndDate(event.target.value)} /></label>
    </>}
  </div>;

  if (!showList) return (
    <div className="admin-stack">
      <section className="admin-panel overflow-hidden">
        <div className="admin-panel-head flex flex-wrap items-center justify-between gap-3">
          <div><h2>Chiamate da gestire</h2><p>Seleziona un totale per aprire il relativo elenco.</p></div>
          <button className="admin-primary" onClick={() => showMetricTasks('today')}>Apri elenco chiamate</button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3">
          <Metric label="Da lavorare oggi" value={todayCount} icon={<PhoneCall size={18} />} onClick={() => showMetricTasks('today')} />
          <Metric label="Arretrate ancora valide" value={overdueCount} icon={<Clock3 size={18} />} onClick={() => showMetricTasks('overdue')} />
          <Metric label="Prossimi 7 giorni" value={nextSevenCount} icon={<CalendarClock size={18} />} onClick={() => showMetricTasks('next7')} />
        </div>
      </section>
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <section className="admin-panel">
          <div className="admin-panel-head">
            <h2>Copertura chiamate</h2>
            <p>Dal {formatDate(CALL_TRACKING_START_DATE)} a oggi.</p>
          </div>
          <div className="p-4">
            <div className="flex flex-wrap items-center gap-2">
              <strong className="text-2xl tabular-nums">{workedUntilTodayPercent}%</strong>
              <button className="admin-link" onClick={() => showMetricTasks('workedPossible')}>{workedUntilTodayCount} {workedUntilTodayCount === 1 ? 'effettuata' : 'effettuate'}</button>
              <button className="admin-link" onClick={() => showMetricTasks('possible')}>{possibleUntilToday.length} {possibleUntilToday.length === 1 ? 'possibile' : 'possibili'}</button>
            </div>
            <ProgressBreakdown total={possibleUntilToday.length} segments={possibleBreakdownSegments} />
          </div>
        </section>
        <section className="admin-panel">
          <div className="admin-panel-head flex flex-wrap items-center justify-between gap-3">
            <h2>Chiamate effettuate per fonte</h2>
            <button className="admin-button" onClick={() => showMetricTasks('worked')}>{workedPeriodCount} {workedPeriodCount === 1 ? 'effettuata' : 'effettuate'}</button>
          </div>
          <div className="p-4">{workPeriodControl}<SourceActivity rows={sourceActivity} total={workedPeriodCount} /></div>
        </section>
      </div>
      <section className="admin-panel">
        <div className="admin-panel-head"><h2>Campagne attive</h2><p>Apri una campagna per vedere la copertura e il dettaglio per fonte.</p></div>
        <div className="p-4 space-y-2">
          {campaignPerformances.map(performance => {
            const expanded = expandedCampaignIds.includes(performance.campaign.id);
            return <CampaignPerformanceCard key={performance.campaign.id} performance={performance} expanded={expanded}
              onToggle={() => setExpandedCampaignIds(expanded ? [] : [performance.campaign.id])} />;
          })}
        </div>
      </section>
    </div>
  );

  const hasFilters = Boolean(search || status !== 'all' || selectedCategories.length || source !== 'all' ||
    assignee !== 'all' || startDate || endDate);
  const dateFilterLabel = operationalView === 'acquired' ? 'Data acquisizione' : 'Data chiamata';
  return (
    <div className="admin-stack">
      {winbackReport && <AdminWinbackReport
        acquisitionDates={tasks.filter(isTaskAcquired).map(getTaskAcquisitionDate)}
        today={today}
        startDate={startDate}
        endDate={endDate}
        onSelectMonth={(start, end) => {
          resetFilters();
          setStartDate(start);
          setEndDate(end);
          window.requestAnimationFrame(() => winbackListHeading.current?.focus());
        }}
      />}
      <section className="admin-panel">
        <div className="admin-toolbar">
          {!winbackReport && (acquisitionsOnly ? (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Vista clienti acquisiti">
              {ACQUISITION_VIEWS.map(view => (
                <button key={view} type="button" aria-pressed={operationalView === view}
                  className={operationalView === view ? 'admin-primary' : 'admin-button'}
                  onClick={() => {
                    if (operationalView === view) return;
                    resetFilters();
                    setAcquisitionFeedback(null);
                    setOperationalView(view);
                  }}>
                  {getOperationalViewLabel(view)}
                </button>
              ))}
            </div>
          ) : (
            <label><span>Vista</span>
              <Select value={operationalView} onChange={value => setOperationalView(value as OperationalView)}>
                {OPERATIONAL_VIEWS.map(view => <option key={view} value={view}>{getOperationalViewLabel(view)}</option>)}
              </Select>
            </label>
          ))}
          {operationalView === 'worked' && workPeriodControl}
          <label className="flex-1 min-w-[min(100%,17rem)]"><span>{acquisitionsOnly ? 'Cerca cliente' : 'Cerca chiamate'}</span>
            <div className="relative">
              <Search size={17} className="absolute left-3 top-3 text-slate-500" aria-hidden="true" />
              <input value={search} onChange={event => setSearch(event.target.value)}
                placeholder="Cliente, telefono, polizza o targa" className="admin-field admin-search-field w-full" />
            </div>
          </label>
          {hasFilters && <button type="button" onClick={resetFilters} className="admin-button">Azzera filtri</button>}
        </div>
        <details className="border-t border-slate-200">
          <summary className="admin-link m-2"><SlidersHorizontal size={16} aria-hidden="true" /> Filtri {hasFilters ? '· attivi' : ''}</summary>
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 px-4 pb-4 [&_select]:w-full">
            <label><span className="admin-filter-label">Stato</span>
              <Select value={status} onChange={value => setStatus(value as CallStatusId | 'all')}>
                <option value="all">Tutti gli stati</option>
                {CALL_STATUSES.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
              </Select>
            </label>
            {!winbackReport && <div><p className="admin-filter-label">Categoria</p><CallCategoryFilter selected={selectedCategories} onChange={setSelectedCategories} campaigns={campaignOptions} /></div>}
            <label><span className="admin-filter-label">Fonte</span>
              <Select value={source} onChange={setSource}>
                <option value="all">Tutte le fonti</option>
                {sources.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
              </Select>
            </label>
            <label><span className="admin-filter-label">Assegnatario</span>
              <Select value={assignee} onChange={setAssignee}>
                <option value="all">Tutti gli assegnatari</option>
                {assignees.map(name => <option key={name} value={name}>{name}</option>)}
              </Select>
            </label>
            <label><span className="admin-filter-label">{dateFilterLabel} dal</span><input type="date" value={startDate} onChange={event => setStartDate(event.target.value)} className="admin-field w-full" /></label>
            <label><span className="admin-filter-label">{dateFilterLabel} al</span><input type="date" value={endDate} onChange={event => setEndDate(event.target.value)} className="admin-field w-full" /></label>
          </div>
        </details>
      </section>
      {acquisitionFeedback && (
        <p role={acquisitionFeedback.error ? 'alert' : 'status'}
          className={`admin-panel px-4 py-3 ${acquisitionFeedback.error ? 'text-red-700' : 'text-emerald-800'}`}>
          {acquisitionFeedback.message}
        </p>
      )}
      <section id={winbackReport ? 'admin-winback-clients' : undefined} className="admin-panel overflow-hidden">
        <div className="admin-panel-head flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 ref={winbackReport ? winbackListHeading : undefined} tabIndex={winbackReport ? -1 : undefined} aria-live="polite">
              {filteredTasks.length.toLocaleString('it-IT')}{' '}
              {operationalView === 'acquired'
                ? (filteredTasks.length === 1 ? 'acquisizione' : 'acquisizioni')
                : (filteredTasks.length === 1 ? 'chiamata' : 'chiamate')}
            </h2>
            {winbackReport && (startDate || endDate) && <p>
              {startDate && endDate ? `${formatDate(startDate)} – ${formatDate(endDate)}`
                : startDate ? `Dal ${formatDate(startDate)}` : `Fino al ${formatDate(endDate)}`}
            </p>}
          </div>
          <button type="button" onClick={exportCalls} disabled={!filteredTasks.length} className="admin-button"><Download size={16} /> Esporta CSV</button>
        </div>
        {startDate && endDate && startDate > endDate && <p role="alert" className="admin-empty text-red-700">La data finale deve essere uguale o successiva a quella iniziale.</p>}
        <div className="relative overflow-x-auto" tabIndex={0} role="region" aria-label={operationalView === 'acquired' ? 'Tabella clienti acquisiti' : 'Tabella chiamate'}>
          <table className="admin-table min-w-[640px]">
            <thead><tr>{['Cliente', 'Acquisizione', 'Data chiamata', 'Categoria e fonte', 'Stato', 'Dettagli'].map(label => <th scope="col" key={label}>{label}</th>)}</tr></thead>
            <tbody>
              {visibleTasks.map(task => {
                const acquired = isTaskAcquired(task);
                const canRegister = !winbackReport && canRegisterAcquisition(task);
                const acquisitionDate = getTaskAcquisitionDate(task);
                return (
                  <tr key={task.id} className="hover:bg-slate-50">
                    <th scope="row">
                      <p>{task.clientName}</p>
                      <p className="text-sm text-slate-600 font-normal">{task.phone || 'Telefono assente'}</p>
                    </th>
                    <td>
                      {acquired && <div className="text-sm text-emerald-800">
                        <strong>Acquisito</strong>
                        {acquisitionDate && <p>{formatDate(acquisitionDate)}</p>}
                      </div>}
                      {canRegister && <button type="button" className="admin-button whitespace-nowrap"
                        disabled={Boolean(savingTaskId)} aria-label={`Segna ${task.clientName} come acquisito`}
                        onClick={() => void updateAcquisition(task, true)}>
                        {savingTaskId === task.id ? 'Salvataggio…' : 'Segna acquisito'}
                      </button>}
                      {!winbackReport && task.acquisition?.recordedAt && <button type="button" className="admin-link whitespace-nowrap"
                        disabled={Boolean(savingTaskId)} aria-label={`Rimuovi la registrazione di ${task.clientName}`}
                        onClick={() => void updateAcquisition(task, false)}>
                        {savingTaskId === task.id ? 'Salvataggio…' : 'Rimuovi registrazione'}
                      </button>}
                      {!acquired && !canRegister && '—'}
                    </td>
                    <td className="whitespace-nowrap">{formatDate(acquisitionsOnly ? getTaskWorkedDate(task) : getTaskEffectiveDate(task)) || '—'}</td>
                    <td><p>{getTaskCategoryLabel(task)}</p><p className="text-sm text-slate-600">{task.sourceCode} · {task.sourceName}</p></td>
                    <td>{shouldShowExpiredBadge(task, today)
                      ? <ExpiredBadge beforeTracking={isTaskBeforeTrackingStart(task)} />
                      : <StatusBadge status={task.status} />}</td>
                    <td>
                      <details>
                        <summary className="admin-link">Vedi dettagli<span className="sr-only"> di {task.clientName}</span></summary>
                        <div className="space-y-1 min-w-42 py-2 text-sm text-slate-600">
                          <p><strong>Effettuata:</strong> {formatDate(getTaskWorkedDate(task))}</p>
                          <p><strong>Assegnatario:</strong> {task.assignedToName || 'Non assegnata'}</p>
                          <p>
                            {[
                              task.policyNumber,
                              task.policyType,
                              task.vehiclePlate,
                              task.autoPremium ? `Premio auto ${formatPremium(task.autoPremium)}` : '',
                            ]
                              .filter(Boolean)
                              .join(' · ') || '—'}
                          </p>
                          {task.fiscalCode && (
                            <p><strong>Codice fiscale:</strong> {task.fiscalCode}</p>
                          )}
                          {task.category === 'winback' && task.exitDate && (
                            <p><strong>Uscita:</strong> {formatDate(task.exitDate)}</p>
                          )}
                          {task.category === 'winback' && task.lastGrossPremium && (
                            <p>
                              <strong>Premio lordo annualizzato:</strong> {formatPremium(task.lastGrossPremium)}
                            </p>
                          )}
                          {task.category === 'scadenza_rata' && task.eventDate && (
                            <p><strong>Scadenza rata:</strong> {formatDate(task.eventDate)}</p>
                          )}
                          {task.category === 'scadenza_annuale' && task.eventDate && (
                            <p><strong>Scadenza annuale:</strong> {formatDate(task.eventDate)}</p>
                          )}
                        </div>
                      </details>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {filteredTasks.length === 0 && (
          <p className="admin-empty">
            {winbackReport ? 'Nessun cliente recuperato dal Winback da mostrare.'
              : operationalView === 'acquired' ? 'Nessuna acquisizione da mostrare.'
              : operationalView === 'toRegister' ? 'Nessuna chiamata effettuata da mostrare.'
              : 'Nessuna chiamata corrisponde ai filtri.'}
          </p>
        )}

        {filteredTasks.length > PAGE_SIZE && (
          <div className="p-4 border-t border-slate-200 flex items-center justify-between">
            <p className="text-xs text-slate-500">
              Pagina {currentPage} di {pageCount}
            </p>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setPage(currentPage - 1)}
                disabled={currentPage === 1}
                className="px-3 py-2 border border-slate-300 rounded-lg text-sm disabled:opacity-40"
              >
                Indietro
              </button>
              <button
                type="button"
                onClick={() => setPage(currentPage + 1)}
                disabled={currentPage === pageCount}
                className="px-3 py-2 border border-slate-300 rounded-lg text-sm disabled:opacity-40"
              >
                Avanti
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function Metric({ label, value, icon, onClick }: {
  label: string; value: number; icon: React.ReactNode; onClick: () => void;
}) {
  return <button type="button" onClick={onClick} className="text-left px-4 py-3 border-b sm:border-b-0 sm:border-r last:border-0 border-slate-200 hover:bg-blue-50">
    <span className="flex items-center gap-2 text-sm font-semibold text-[#003781]">{icon}{label}</span>
    <strong className="block mt-1 text-2xl tabular-nums">{value.toLocaleString('it-IT')}</strong>
  </button>;
}

function ProgressBreakdown({
  total,
  segments,
}: {
  total: number;
  segments: BreakdownSegment[];
}) {
  const visibleSegments = segments.filter(segment => segment.count > 0);

  return (
    <div className="mt-4 space-y-3">
      <div className="h-8 bg-slate-100 rounded-lg overflow-hidden flex">
        {visibleSegments.length > 0 ? visibleSegments.map(segment => (
          <div
            key={segment.id}
            className={`${segment.className} h-full min-w-0 flex items-center justify-center px-1`}
            style={{ width: `${getPercent(segment.count, total)}%` }}
            title={`${segment.label}: ${segment.count} (${getPercent(segment.count, total)}%)`}
          >
            <span className={`text-xs font-black truncate ${
              segment.id === 'expired' ? 'text-slate-800' : 'text-white'
            }`}>
              {segment.count}
            </span>
          </div>
        )) : (
          <div className="h-full w-full bg-slate-100" />
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
        {segments.map(segment => (
          <div key={segment.id} className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className={`w-2.5 h-2.5 rounded-full ${segment.className}`} />
              <span className="text-xs font-semibold text-slate-600 truncate">
                {segment.label}
              </span>
            </div>
            <span className="text-[11px] font-bold text-slate-400 shrink-0">
              {getPercent(segment.count, total)}%
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function SourceActivity({
  rows,
  total,
}: {
  rows: SourceActivityRow[];
  total: number;
}) {
  const maxCount = rows[0]?.count || 0;

  if (rows.length === 0) {
    return (
      <div className="mt-4 py-6 text-center text-sm text-slate-500">
        Nessuna chiamata effettuata nel periodo.
      </div>
    );
  }

  return (
    <div className="mt-4 space-y-3">
      {rows.map(row => (
        <div key={row.sourceCode} className="space-y-1.5">
          <div className="flex items-center justify-between gap-3 text-xs">
            <div className="min-w-0">
              <span className="font-bold text-slate-700">{row.sourceCode}</span>
              <span className="text-slate-500"> · {row.sourceName}</span>
            </div>
            <div className="font-black text-slate-800 whitespace-nowrap">
              {row.count} · {getPercent(row.count, total)}%
            </div>
          </div>
          <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-[#003781]"
              style={{ width: `${getPercent(row.count, maxCount)}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

function CampaignPerformanceCard({
  performance,
  expanded,
  onToggle,
}: {
  performance: CampaignPerformance;
  expanded: boolean;
  onToggle: () => void;
}) {
  const completionPercent = getPercent(performance.worked, performance.possible);

  return (
    <article className="border border-slate-200 rounded-lg overflow-hidden">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={expanded}
        className={`w-full p-4 bg-slate-50 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-3 text-left hover:bg-slate-100 transition-colors ${
          expanded ? 'border-b border-slate-200' : ''
        }`}
      >
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h4 className="font-black text-slate-800">{performance.campaign.name}</h4>
            <span className="inline-flex px-2 py-1 rounded-full bg-emerald-50 text-emerald-700 text-[10px] font-bold uppercase tracking-wide">
              Attiva
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-1">
            {getCampaignKindLabel(performance.campaign)}
          </p>
        </div>
        <div className="flex items-center gap-3 shrink-0">
          <div className="sm:text-right">
            <p className="text-2xl font-black text-[#003781]">{completionPercent}%</p>
            <p className="text-[11px] font-bold text-slate-500">performance complessiva</p>
          </div>
          <ChevronDown
            size={20}
            className={`text-[#003781] transition-transform ${expanded ? 'rotate-180' : ''}`}
          />
        </div>
      </button>

      {expanded && (
        <div>
          <div className="p-4 grid grid-cols-1 sm:grid-cols-3 gap-3">
            <CampaignMetric
              label="Chiamate effettuate / possibili"
              value={`${performance.worked}/${performance.possible}`}
              detail={`${completionPercent}% completate`}
              tone="success"
            />
            <CampaignMetric
              label="Perse per limite temporale"
              value={performance.expired}
              detail={`${getPercent(performance.expired, performance.possible)}% delle possibili`}
              tone="warning"
            />
            <CampaignMetric
              label="Ancora lavorabili"
              value={performance.open}
              detail={`${getPercent(performance.open, performance.possible)}% delle possibili`}
              tone="info"
            />
          </div>

          <div className="border-t border-slate-200">
            <div className="px-4 pt-4">
              <h5 className="text-sm font-black text-slate-800">Attività fonti</h5>
              <p className="text-xs text-slate-500 mt-1">
                Dettaglio delle fonti sulle chiamate possibili della campagna.
              </p>
            </div>

            {performance.sources.length === 0 ? (
              <div className="px-4 py-6 text-center text-sm text-slate-500">
                Nessuna chiamata è ancora entrata nella finestra operativa.
              </div>
            ) : (
              <div className="overflow-x-auto mt-3">
                <table className="w-full min-w-[760px] text-sm">
                  <thead className="bg-slate-50 text-slate-500">
                    <tr>
                      <th className="px-4 py-2.5 text-left font-bold">Fonte</th>
                      <th className="px-4 py-2.5 text-right font-bold">Effettuate / possibili</th>
                      <th className="px-4 py-2.5 text-right font-bold">Completamento</th>
                      <th className="px-4 py-2.5 text-right font-bold">Perse per limite</th>
                      <th className="px-4 py-2.5 text-right font-bold">Ancora lavorabili</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {performance.sources.map(row => (
                      <tr key={`${row.sourceCode}|${row.sourceName}`}>
                        <td className="px-4 py-3">
                          <p className="font-bold text-slate-800">{row.sourceCode}</p>
                          <p className="text-xs text-slate-500">{row.sourceName}</p>
                        </td>
                        <td className="px-4 py-3 text-right font-black text-slate-800">
                          {row.worked}/{row.possible}
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-emerald-700">
                          {getPercent(row.worked, row.possible)}%
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-amber-700">
                          {row.expired}
                        </td>
                        <td className="px-4 py-3 text-right font-bold text-blue-700">
                          {row.open}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}
    </article>
  );
}

function CampaignMetric({
  label,
  value,
  detail,
  tone,
}: {
  label: string;
  value: React.ReactNode;
  detail: string;
  tone: 'success' | 'warning' | 'info';
}) {
  const className = {
    success: 'bg-emerald-50 border-emerald-100 text-emerald-700',
    warning: 'bg-amber-50 border-amber-100 text-amber-700',
    info: 'bg-blue-50 border-blue-100 text-blue-700',
  }[tone];

  return (
    <div className={`border rounded-lg p-3 ${className}`}>
      <p className="text-2xl font-black">{value}</p>
      <p className="text-xs font-bold mt-1">{label}</p>
      <p className="text-[11px] opacity-75 mt-1">{detail}</p>
    </div>
  );
}

function Select({
  value,
  onChange,
  children,
}: {
  value: string;
  onChange: (value: string) => void;
  children: React.ReactNode;
}) {
  return (
    <select
      value={value}
      onChange={event => onChange(event.target.value)}
      className="admin-field"
    >
      {children}
    </select>
  );
}

function StatusBadge({ status }: { status: CallStatusId }) {
  const label = getStatusLabel(status);
  const className = {
    da_chiamare: 'bg-blue-50 text-blue-700',
    chiamato: 'bg-emerald-50 text-emerald-700',
    da_richiamare: 'bg-amber-50 text-amber-700',
    non_raggiungibile: 'bg-slate-100 text-slate-700',
    cambio_rottamazione_macchina: 'bg-violet-50 text-violet-700',
    non_gradito: 'bg-orange-50 text-orange-700',
    ripreso: 'bg-teal-50 text-teal-700',
    cliente_perso: 'bg-red-50 text-red-700',
  }[status];

  return <span className={`inline-flex px-2 py-1 rounded text-xs font-bold ${className}`}>{label}</span>;
}

function ExpiredBadge({ beforeTracking }: { beforeTracking: boolean }) {
  return (
    <span className="inline-flex px-2 py-1 rounded text-xs font-bold bg-slate-200 text-slate-600">
      {beforeTracking ? 'Precedente all’attivazione' : 'Finestra scaduta'}
    </span>
  );
}

function getStatusLabel(status: CallStatusId) {
  return CALL_STATUSES.find(item => item.id === status)?.label || status;
}

function getOperationalStatus(task: CallTask, today: string) {
  if (shouldShowExpiredBadge(task, today)) {
    return isTaskBeforeTrackingStart(task)
      ? 'Precedente all’attivazione'
      : 'Finestra scaduta';
  }
  return getStatusLabel(task.status);
}

function getWorkPeriodRange(
  period: WorkPeriod,
  today: string,
  customStart: string,
  customEnd: string,
): DateRange {
  const todayDate = parseISO(today);

  if (period === 'all') {
    return {
      start: CALL_TRACKING_START_DATE,
      end: today,
    };
  }

  if (period === 'week') {
    return {
      start: format(startOfWeek(todayDate, { weekStartsOn: 1 }), 'yyyy-MM-dd'),
      end: today,
    };
  }

  if (period === 'month') {
    return {
      start: format(startOfMonth(todayDate), 'yyyy-MM-dd'),
      end: today,
    };
  }

  if (period === 'custom') {
    return {
      start: customStart || today,
      end: customEnd || today,
    };
  }

  return { start: today, end: today };
}

function isTaskWorked(task: CallTask): boolean {
  return task.status !== 'da_chiamare';
}

function getTaskListDate(task: CallTask, view: OperationalView): string {
  if (view === 'acquired') return getTaskAcquisitionDate(task);
  if (view === 'toRegister') return getTaskWorkedDate(task);
  return getTaskEffectiveDate(task);
}

function getTaskWorkedDate(task: CallTask): string {
  if (!isTaskWorked(task)) return '';
  if (task.calledDate) return task.calledDate;
  return getFirestoreDate(task.updatedAt) || getTaskEffectiveDate(task);
}

function getFirestoreDate(value: unknown): string {
  if (
    value &&
    typeof value === 'object' &&
    'toDate' in value &&
    typeof value.toDate === 'function'
  ) {
    const date = value.toDate();
    return isValid(date) ? format(date, 'yyyy-MM-dd') : '';
  }

  if (typeof value === 'string') {
    return value.slice(0, 10);
  }

  return '';
}

function getCampaignOperationalStartDate(campaign: Campaign): string {
  const configuredStart = campaign.startDate?.match(/^\d{4}-\d{2}-\d{2}$/)
    ? campaign.startDate
    : '';
  if (configuredStart) {
    return configuredStart > CALL_TRACKING_START_DATE
      ? configuredStart
      : CALL_TRACKING_START_DATE;
  }

  const createdDate = getFirestoreDate(campaign.createdAt);
  return createdDate > CALL_TRACKING_START_DATE
    ? createdDate
    : CALL_TRACKING_START_DATE;
}

function isDateInRange(date: string, start: string, end: string): boolean {
  if (!date) return false;
  const normalizedStart = start || date;
  const normalizedEnd = end || date;
  return date >= normalizedStart && date <= normalizedEnd;
}

function isTaskPossibleUntilToday(
  task: CallTask,
  today: string,
  trackingStartDate = CALL_TRACKING_START_DATE,
): boolean {
  if (!isTaskCampaignWindowOpen(task, today)) return false;
  if (!task.dueDate || task.dueDate > today) return false;
  if (task.dueDate < trackingStartDate) return false;
  return true;
}

function shouldShowExpiredBadge(task: CallTask, today: string): boolean {
  return !isTaskWorked(task) &&
    (isTaskExpired(task, today) || isTaskBeforeTrackingStart(task));
}

function getPercent(value: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((value / total) * 100);
}

function buildCampaignPerformance(
  campaign: Campaign,
  tasks: CallTask[],
  today: string,
): CampaignPerformance {
  const trackingStartDate = getCampaignOperationalStartDate(campaign);
  const possibleTasks = tasks.filter(task =>
    isTaskPossibleUntilToday(task, today, trackingStartDate)
  );
  const sourceRows = new Map<string, CampaignSourcePerformance>();

  possibleTasks.forEach(task => {
    const sourceKey = `${task.sourceCode}|${task.sourceName}`;
    const existing = sourceRows.get(sourceKey) || {
      sourceCode: task.sourceCode,
      sourceName: task.sourceName,
      possible: 0,
      worked: 0,
      expired: 0,
      open: 0,
    };

    existing.possible += 1;
    if (isTaskWorked(task)) {
      existing.worked += 1;
    } else if (isTaskExpired(task, today)) {
      existing.expired += 1;
    } else {
      existing.open += 1;
    }
    sourceRows.set(sourceKey, existing);
  });

  const worked = possibleTasks.filter(isTaskWorked).length;
  const expired = possibleTasks.filter(task =>
    !isTaskWorked(task) && isTaskExpired(task, today)
  ).length;

  return {
    campaign,
    possible: possibleTasks.length,
    worked,
    expired,
    open: possibleTasks.length - worked - expired,
    sources: [...sourceRows.values()].sort((first, second) =>
      first.sourceCode.localeCompare(second.sourceCode, 'it') ||
      first.sourceName.localeCompare(second.sourceName, 'it')
    ),
  };
}

function getOperationalViewLabel(view: OperationalView): string {
  return {
    today: 'Da lavorare oggi',
    overdue: 'Arretrate ancora valide',
    next7: 'Prossimi 7 giorni',
    active: 'Tutte le chiamate attive',
    worked: 'Effettuate nel periodo',
    workedPossible: 'Effettuate fino a oggi',
    possible: 'Tutte le chiamate possibili fino a oggi',
    history: 'Storico e chiamate scadute',
    acquired: 'Acquisiti',
    toRegister: 'Registra da chiamata',
  }[view];
}

function getCampaignKindLabel(campaign: Campaign): string {
  if (campaign.id === WINBACK_PERFORMANCE_ID) {
    return 'Winback · anniversario dell’uscita cliente';
  }

  if (campaign.campaignKind === 'annualExpirations') {
    const timing = typeof campaign.daysBeforeExpiration === 'number'
      ? ` · ${campaign.daysBeforeExpiration} ${campaign.daysBeforeExpiration === 1 ? 'giorno' : 'giorni'} prima della scadenza`
      : '';
    return `Scadenze annuali${timing} · dal ${formatDate(getCampaignOperationalStartDate(campaign))}`;
  }

  if (campaign.campaignKind === 'newClients' || !campaign.campaignKind) {
    const timing = typeof campaign.monthsAfterStart === 'number'
      ? ` · ${campaign.monthsAfterStart} ${campaign.monthsAfterStart === 1 ? 'mese' : 'mesi'} dall’inizio rapporto`
      : '';
    return `Nuovi clienti${timing} · dal ${formatDate(getCampaignOperationalStartDate(campaign))}`;
  }

  return campaign.description || 'Campagna';
}

function matchesCategorySelection(
  task: CallTask,
  selected: CallCategorySelection[],
): boolean {
  if (selected.length === 0) return true;
  if (task.category !== 'campagna') {
    return selected.includes(task.category);
  }

  return selected.includes('campagna') ||
    Boolean(
      task.campaignId &&
      selected.includes(`campaign:${task.campaignId}`)
    );
}

function formatDate(value: string) {
  if (!value) return '';
  return format(parseISO(value), 'dd/MM/yyyy', { locale: it });
}

function formatPremium(value: string) {
  return value.includes('€') ? value : `${value} €`;
}
