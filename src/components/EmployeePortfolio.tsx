import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { ArrowRight, Euro, Mail, Phone, Star, Trophy } from 'lucide-react';
import { db } from '../firebase';
import { EMPLOYEE_PORTFOLIO_COLLECTION, type CustomerClusterBucket, type EmployeePortfolioRecord } from '../customerClusters';

const buckets: CustomerClusterBucket[] = ['1', '2', '3', '4', '5', '>5'];
const pageSize = 50;
const secondStarGoal = 5;
const numberFormat = new Intl.NumberFormat('it-IT');

export default function EmployeePortfolio({ sourceCodes }: { sourceCodes: readonly string[] }) {
  const [customers, setCustomers] = useState<EmployeePortfolioRecord[] | null>(null);
  const [error, setError] = useState(false);
  const [search, setSearch] = useState('');
  const [bucket, setBucket] = useState<CustomerClusterBucket>();
  const [visibleCount, setVisibleCount] = useState(pageSize);

  useEffect(() => {
    const portfolio = query(collection(db, EMPLOYEE_PORTFOLIO_COLLECTION), where('sourceCode', 'in', [...sourceCodes]));
    return onSnapshot(portfolio, snapshot => {
      const records = snapshot.docs.map(record => ({ ...record.data(), id: record.id } as EmployeePortfolioRecord));
      records.sort((first, second) => first.clientName.localeCompare(second.clientName, 'it'));
      setCustomers(records);
      setError(false);
    }, () => {
      setCustomers(null);
      setError(true);
    });
  }, [sourceCodes]);

  const composition = useMemo(() => {
    const counts = new Map<CustomerClusterBucket, number>();
    for (const customer of customers ?? []) {
      counts.set(customer.policyBucket, (counts.get(customer.policyBucket) ?? 0) + 1);
    }
    return counts;
  }, [customers]);

  const secondStars = (customers ?? []).filter(customer => customer.secondStarUnlocked).length;
  const nextSecondStars = composition.get('1') ?? 0;
  const goalReached = secondStars >= secondStarGoal;

  function selectBucket(value?: CustomerClusterBucket) {
    setBucket(value);
    setVisibleCount(pageSize);
  }

  const filteredCustomers = useMemo(() => {
    const term = search.trim().toLocaleLowerCase('it');
    return (customers ?? []).filter(customer =>
      (!bucket || customer.policyBucket === bucket) &&
      customer.clientName.toLocaleLowerCase('it').includes(term));
  }, [customers, bucket, search]);

  return (
    <section aria-labelledby="portfolio-heading" className="space-y-3">
      <header className="rounded-lg border border-slate-200 bg-white p-4">
        <h2 id="portfolio-heading" className="text-lg font-bold text-[#003781]">Composizione portafoglio</h2>
        {customers && <p className="mt-1 text-sm text-slate-600">{numberFormat.format(customers.length)} clienti in portafoglio</p>}
      </header>
      {error && <p role="alert" className="rounded-lg bg-red-50 p-4 text-sm text-red-800">Impossibile caricare il portafoglio.</p>}
      {!error && !customers && <p role="status" className="p-4 text-sm text-slate-600">Caricamento portafoglio…</p>}
      {customers?.length === 0 && <p className="rounded-lg border border-slate-200 bg-white p-4 text-sm text-slate-600">
        Nessun cliente importato per le tue fonti.
      </p>}
      {customers && customers.length > 0 && <>
        <div className="rounded-xl border border-amber-200 bg-gradient-to-br from-amber-50 via-white to-blue-50 p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="rounded-xl bg-amber-100 p-2.5 text-amber-800"><Trophy size={22} aria-hidden="true" /></div>
              <div>
                <h3 className="text-base font-bold text-slate-900">{goalReached ? 'Sfida completata!' : 'Sfida seconda stella'}</h3>
                <p className="mt-1 text-sm text-slate-700">Aiuta {secondStarGoal} clienti con una sola polizza a conquistare la seconda stella.</p>
              </div>
            </div>
            <button type="button" onClick={() => { setSearch(''); selectBucket('1'); }}
              className="inline-flex items-center gap-2 rounded-lg bg-[#003781] px-3 py-2 text-sm font-bold text-white hover:bg-blue-900">
              Clienti a una stella ({numberFormat.format(nextSecondStars)}) <ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-2">
            <div className="flex gap-1.5" aria-hidden="true">
              {Array.from({ length: secondStarGoal }, (_, index) => (
                <Star key={index} size={22} className={index < secondStars ? 'fill-amber-400 text-amber-700' : 'text-slate-400'} />
              ))}
            </div>
            <p className="text-sm font-bold text-slate-900">{numberFormat.format(secondStars)} seconde stelle · Obiettivo {secondStarGoal}</p>
          </div>
          <p className="mt-2 text-xs text-slate-600">I passaggi rilevati si aggiornano con l’importazione di Cluster clienti da Matrix.</p>
        </div>
        <div aria-label="Filtra per numero di polizze" className="grid grid-cols-2 gap-2 sm:grid-cols-6">
          {buckets.map(value => (
            <button type="button" key={value} aria-pressed={bucket === value}
              onClick={() => selectBucket(bucket === value ? undefined : value)}
              className={`rounded-lg border p-3 text-left ${bucket === value ? 'border-[#003781] bg-blue-50' : 'border-slate-200 bg-white hover:bg-slate-50'}`}>
              <Star size={15} aria-hidden="true" className="mb-1 fill-amber-400 text-amber-700" />
              <span className="block text-xs text-slate-600">{value === '1' ? '1 polizza' : `${value === '>5' ? '6+' : value} polizze`}</span>
              <strong className="text-lg text-[#003781]">{numberFormat.format(composition.get(value) ?? 0)}</strong>
            </button>
          ))}
        </div>
        <div className="rounded-lg border border-slate-200 bg-white">
          <label className="block p-3 text-sm font-semibold text-slate-700">
            Cerca cliente
            <input type="search" value={search}
              onChange={event => { setSearch(event.target.value); setVisibleCount(pageSize); }}
              className="mt-1 block w-full rounded-md border border-slate-300 px-3 py-2 font-normal sm:max-w-sm" />
          </label>
          {filteredCustomers.length === 0 ? <p className="p-3 text-sm text-slate-600">Nessun cliente corrisponde alla ricerca.</p> : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="border-y border-slate-200 bg-slate-50 text-slate-600">
                  <tr><th scope="col" className="px-3 py-2">Cliente</th><th scope="col" className="px-3 py-2">Polizze</th><th scope="col" className="px-3 py-2">Recapiti</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredCustomers.slice(0, visibleCount).map(customer => <PortfolioRow key={customer.id} customer={customer} />)}
                </tbody>
              </table>
            </div>
          )}
          {visibleCount < filteredCustomers.length && <button type="button"
            className="m-3 rounded-md border border-blue-200 px-3 py-2 text-sm font-semibold text-[#003781] hover:bg-blue-50"
            onClick={() => setVisibleCount(count => count + pageSize)}>Mostra altri clienti</button>}
        </div>
      </>}
    </section>
  );
}

function PortfolioRow({ customer }: { customer: EmployeePortfolioRecord }) {
  const phone = [customer.phone, customer.landline]
    .map(value => value?.replace(/[^\d+]/g, ''))
    .find(value => value && /^\+?\d{5,}$/.test(value));
  const email = customer.email?.trim();
  const hasEmail = email && /^[^\s@?#]+@[^\s@?#]+\.[^\s@?#]+$/.test(email);
  const investments = customer.investmentProducts?.join(', ');

  return (
    <tr>
      <th scope="row" className="px-3 py-2 font-semibold text-slate-900">
        {customer.clientName}
        <span className="block text-xs font-normal text-slate-500">Fonte {customer.sourceCode}</span>
      </th>
      <td className="px-3 py-2">
        <div className="flex items-center gap-1">
          <span className="inline-flex items-center gap-0.5 text-amber-500" aria-hidden="true">
            {Array.from({ length: customer.starLevel }, (_, index) => <Star key={index} size={14} fill="currentColor" />)}
          </span>
          <span className="ml-1 text-slate-700" aria-label={`${customer.policyCount} polizze`}>{customer.policyCount}</span>
          {investments && <span className="ml-1 text-blue-700" role="img"
            title={`Investimento · ${investments}`} aria-label={`Investimento · ${investments}`}>
            <Euro size={16} aria-hidden="true" />
          </span>}
        </div>
      </td>
      <td className="px-3 py-2">
        <div className="flex flex-wrap gap-2">
          {phone && <a className="inline-flex items-center gap-1 text-[#003781] hover:underline" href={`tel:${phone}`}><Phone size={14} />Chiama</a>}
          {hasEmail && <a className="inline-flex items-center gap-1 text-[#003781] hover:underline" href={`mailto:${encodeURIComponent(email)}`}><Mail size={14} />Email</a>}
          {!phone && !hasEmail && <span className="text-slate-500">—</span>}
        </div>
      </td>
    </tr>
  );
}
