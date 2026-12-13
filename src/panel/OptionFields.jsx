import { useId } from 'react';
import { Switch } from '@/components/ui/switch';

// On/off switches. `hints` optionally explains each one under its label.
export function OptionFields({ fields, value, onChange, disabled, hints = {} }) {
  return <ul className="option-list">{Object.entries(fields).map(([key, label]) => <OptionRow key={key} label={label} hint={hints[key]} checked={Boolean(value[key])} disabled={disabled} onChange={checked => onChange({ [key]: checked })} />)}</ul>;
}

function OptionRow({ label, hint, checked, disabled, onChange }) {
  const id = useId();
  return <li className="option-row">
    <label htmlFor={id}><span>{label}</span>{hint && <small>{hint}</small>}</label>
    <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
  </li>;
}
