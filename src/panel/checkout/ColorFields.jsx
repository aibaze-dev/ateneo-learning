import { useEffect, useId, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { isHexColor } from '../../../shared/limits.js';
import { DEFAULT_ACCENT, purchaseColors, purchaseTheme, themeIssues } from '../../../shared/purchase-theme.js';
import { COLOR_ISSUES, COLOR_ROWS } from './color-roles.js';

// One color of the checkout: its picker, a hex to paste, whether it is the seller's own or
// follows the main color, and what the editor did with the choice.
function ColorRow({ row, value, auto, note, issue, disabled, active, onChange, onFocus, onBlur }) {
  const id = useId();
  const main = row.role === 'accentColor';
  const [text, setText] = useState(value);
  useEffect(() => { setText(value); }, [value]);
  const typed = text.trim().toLowerCase();
  const invalid = typed !== '' && !isHexColor(typed);
  function type(next) {
    setText(next);
    const color = next.trim().toLowerCase();
    if (color === '' || isHexColor(color)) onChange(color);
  }
  return <li className="checkout-color-row" data-active={active || undefined} onFocus={onFocus} onBlur={onBlur} onPointerDown={onFocus}>
    <input id={id} type="color" className="h-11 w-14 shrink-0 cursor-pointer rounded border" aria-describedby={`${id}-hint`}
      value={value || auto} disabled={disabled} onChange={event => onChange(event.target.value)} />
    <div className="min-w-0 flex-1 space-y-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <label htmlFor={id} className="text-sm font-semibold">{row.label}</label>
        <span className="rounded-full border px-2 py-0.5 text-xs text-muted-foreground">{value ? 'Propio' : main ? 'Por defecto' : 'Automático'}</span>
      </div>
      <p id={`${id}-hint`} className="text-xs leading-5 text-muted-foreground">{row.hint}</p>
      <div className="flex flex-wrap items-center gap-2">
        <Input className="h-9 w-32 font-mono text-sm" aria-label={`${row.label}: color en hex`} aria-invalid={invalid || undefined} placeholder={auto} maxLength={7}
          value={text} disabled={disabled} onChange={event => type(event.target.value)} onBlur={() => setText(value)} />
        {value && <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => onChange('')}>
          <RotateCcw aria-hidden="true" />{main ? 'Volver al color por defecto' : 'Volver a automático'}
        </Button>}
      </div>
      {invalid && <p className="text-xs leading-5 text-destructive" role="alert">Usá un hex de seis dígitos, por ejemplo #1d4ed8.</p>}
      {note && <p className="text-xs leading-5 text-muted-foreground">{note}</p>}
      {issue && <p className={`text-xs leading-5 ${issue === 'too-dark' ? 'text-destructive' : 'text-muted-foreground'}`} role={issue === 'too-dark' ? 'alert' : 'status'}>{COLOR_ISSUES[issue]}</p>}
    </div>
  </li>;
}

// The colors of the checkout, by category. `style` is the form's `purchaseStyle`; `bandOnly` is
// the color a checkout saved for its secure-payment band alone, before the band and the
// headers shared one. Editing a color tells the preview (`onFocus`) to show what it paints.
export function ColorFields({ style, bandOnly = '', disabled = false, active = null, onChange, onBandOnly, onFocus, onBlur }) {
  const colors = purchaseColors(style);
  const issues = Object.fromEntries(themeIssues(style).map(item => [item.role, item.issue]));
  const own = role => isHexColor(style?.[role]) ? style[role].toLowerCase() : '';
  const chosen = COLOR_ROWS.filter(row => row.role !== 'accentColor' && (own(row.role) || (row.role === 'bandColor' && bandOnly)));
  function reset() {
    onChange(Object.fromEntries(chosen.map(row => [row.role, ''])));
    if (bandOnly) onBandOnly('');
  }
  return <div className="space-y-4">
    <ul className="checkout-color-list">
      {COLOR_ROWS.map(row => {
        const legacy = row.role === 'bandColor' && !own('bandColor') ? bandOnly : '';
        // What the category shows while the seller has not chosen it.
        const auto = row.token ? purchaseTheme({ ...colors, [row.role]: '' })[row.token] : DEFAULT_ACCENT;
        return <ColorRow key={row.role} row={row} value={own(row.role) || legacy} auto={auto} issue={issues[row.role]} disabled={disabled} active={active === row.role}
          note={legacy ? 'Hoy pinta solo la franja. Si lo cambiás, pasa a pintar también los encabezados.' : ''}
          onFocus={() => onFocus(row.role)} onBlur={onBlur}
          onChange={color => {
            // The band's old color gives way to the category: one color for the band and the headers.
            if (row.role === 'bandColor' && bandOnly) onBandOnly('');
            onChange({ [row.role]: color });
          }} />;
      })}
    </ul>
    {chosen.length > 0 && <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={reset}><RotateCcw aria-hidden="true" />Volver todas las categorías a automático</Button>}
  </div>;
}
