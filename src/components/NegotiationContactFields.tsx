import { useId } from 'react';
import type { NegotiationContacts } from '../negotiationModel';

export default function NegotiationContactFields({ value, onChange, disabled, inputClass }: {
  value: NegotiationContacts;
  onChange: (change: NegotiationContacts) => void;
  disabled: boolean;
  inputClass: string;
}) {
  const phoneHint = useId();
  return <div className="grid gap-3 sm:grid-cols-2">
    <div className="min-w-0">
      <label className="block text-sm font-semibold text-slate-700">Telefono <span className="text-xs font-normal text-slate-600">facoltativo</span>
        <input type="tel" autoComplete="tel" value={value.phone ?? ''} maxLength={40} disabled={disabled}
          aria-describedby={!value.phone ? phoneHint : undefined} onChange={event => onChange({ phone: event.target.value })} className={inputClass + ' mt-1'} />
      </label>
      {!value.phone && <p id={phoneHint} className="mt-1 text-xs text-slate-600">Può essere utile per ricontattare il cliente.</p>}
    </div>
    <label className="min-w-0 text-sm font-semibold text-slate-700">Email <span className="text-xs font-normal text-slate-600">facoltativa</span>
      <input type="email" autoComplete="email" value={value.email ?? ''} maxLength={150} disabled={disabled}
        onChange={event => onChange({ email: event.target.value })} className={inputClass + ' mt-1'} />
    </label>
  </div>;
}
