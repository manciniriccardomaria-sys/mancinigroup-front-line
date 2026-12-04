import { useEffect, useState, type FormEvent } from 'react';
import { Pencil } from 'lucide-react';
import { REFERRER_PRODUCT_OPTIONS, type ReferralSferaProducts } from '../referralOwnedProducts';
import { referralName, type ReferralPerson, type ReferralStore } from '../referralModel';
import { ReferralDialog } from './ReferralDialog';

export default function ReferrerProducts({ person, store }: { person: ReferralPerson; store: ReferralStore }) {
  const [sfera, setSfera] = useState<ReferralSferaProducts | null>(null);
  const [readError, setReadError] = useState(false);
  const [editing, setEditing] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    store.readSferaProducts(person.fiscalCode).then(data => {
      if (active) setSfera(data);
    }, () => {
      if (active) setReadError(true);
    });
    return () => { active = false; };
  }, [store, person.fiscalCode, attempt]);

  const manual = new Set(person.manualProductIds);
  const extracted = new Set(sfera?.productIds);
  const products = REFERRER_PRODUCT_OPTIONS.filter(product => manual.has(product.id) || extracted.has(product.id));

  return <section className="referral-portfolio" aria-label="Prodotti posseduti">
    <div className="referral-portfolio-heading">
      <h3>Prodotti posseduti</h3>
      <button type="button" className="referral-button" onClick={() => setEditing(true)}><Pencil size={15} />Modifica profilo</button>
    </div>
    {products.length > 0 && <ul className="referral-owned-products">
      {products.map(product => <li key={product.id}>
        <span>{product.label}</span>
        {extracted.has(product.id) && <small className="referral-product-origin" data-origin="sfera">Sfera</small>}
        {manual.has(product.id) && <small className="referral-product-origin">Manuale</small>}
      </li>)}
    </ul>}
    {readError || sfera?.incomplete ? <p className="referral-portfolio-note" role="status">
      {readError ? 'Lettura delle estrazioni Sfera non disponibile.' : 'Una delle estrazioni Sfera non è consultabile.'}
      <button type="button" onClick={() => { setReadError(false); setSfera(null); setAttempt(value => value + 1); }}>Riprova</button>
    </p> : !sfera ? <p role="status" className="referral-portfolio-note">Ricerca nelle estrazioni Sfera…</p>
      : products.length === 0 && <p className="referral-portfolio-note">Nessun prodotto rilevato o aggiunto a mano.</p>}
    {!!sfera?.unrecognized.length && <details className="referral-unrecognized-products">
      <summary>Voci Sfera da verificare ({sfera.unrecognized.length})</summary>
      <ul>{sfera.unrecognized.map(label => <li key={label}>{label}</li>)}</ul>
    </details>}
    {editing && <ReferrerProductEditor person={person} extracted={extracted} store={store} onClose={() => setEditing(false)} />}
  </section>;
}

function ReferrerProductEditor({ person, extracted, store, onClose }: {
  person: ReferralPerson; extracted: Set<string>; store: ReferralStore; onClose: () => void;
}) {
  const [selected, setSelected] = useState(() => new Set(person.manualProductIds));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      await store.saveManualProducts(person.fiscalCode, [...selected]);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error && !('code' in reason) ? reason.message : 'Salvataggio non riuscito. Riprova.');
      setSaving(false);
    }
  }

  return <ReferralDialog title={`Modifica profilo · ${referralName(person)}`} onClose={onClose} busy={saving}>
    <form className="referral-form" onSubmit={submit}>
      <fieldset className="referral-fields" disabled={saving}>
        <legend>Prodotti posseduti</legend>
        <p className="referral-portfolio-note">Spunta i prodotti da aggiungere a mano. Quelli con l’etichetta Sfera arrivano dalle estrazioni.</p>
        <div className="referral-product-checklist">
          {REFERRER_PRODUCT_OPTIONS.map(product => {
            const fromSfera = extracted.has(product.id);
            return <label key={product.id}>
              <input type="checkbox" checked={fromSfera || selected.has(product.id)} disabled={fromSfera}
                onChange={event => {
                  const checked = event.target.checked;
                  setSelected(current => {
                    const next = new Set(current);
                    if (checked) next.add(product.id);
                    else next.delete(product.id);
                    return next;
                  });
                }} />
              <span>{product.label}</span>
              {fromSfera && <small className="referral-product-origin" data-origin="sfera">Sfera</small>}
            </label>;
          })}
        </div>
      </fieldset>
      {error && <p className="referral-error" role="alert">{error}</p>}
      <div className="referral-form-actions">
        <button type="button" className="referral-button" onClick={onClose} disabled={saving}>Annulla</button>
        <button type="submit" className="referral-button referral-primary" disabled={saving}>{saving ? 'Salvataggio…' : 'Salva prodotti'}</button>
      </div>
    </form>
  </ReferralDialog>;
}
