import { useEffect, useId, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from './ui/button';

// What gets copied, as the button names it: a link unless `what` says otherwise.
const WORDING = {
  link: { copy: 'Copiar enlace', copied: 'Copiado', done: 'Enlace copiado', manual: 'el enlace' },
  links: { copy: 'Copiar enlaces', copied: 'Copiados', done: 'Enlaces copiados', manual: 'los enlaces' },
  id: { copy: 'Copiar ID', copied: 'Copiado', done: 'ID copiado', manual: 'el ID' },
};

// Copies `value` to the clipboard. With `many`, the value is a list of links and the wording is plural.
// With `text`, it is a text action that reads `text`, for a place too tight for a button.
// The «copied» mark lasts a few seconds: in a list, only the last one copied keeps it.
export default function CopyLinkButton({ value, label, compact = false, many = false, text, what = many ? 'links' : 'link' }) {
  const [state, setState] = useState('idle');
  async function copy() {
    try { await navigator.clipboard.writeText(value); setState('copied'); }
    catch { setState('failed'); }
  }
  const copied = state === 'copied';
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setState('idle'), 4000);
    return () => clearTimeout(timer);
  }, [copied]);
  const words = WORDING[what];
  const action = copied ? words.copied : words.copy;
  return <>
    {text
      ? <button type="button" className="inline-flex min-h-11 items-center gap-1 text-left text-xs font-medium text-primary underline underline-offset-4" onClick={copy}>
        {copied && <Check className="size-3.5 shrink-0" aria-hidden="true" />}{copied ? words.done : text}</button>
      : <Button type="button" variant={compact ? 'ghost' : 'outline'} size={compact ? 'icon' : 'default'} onClick={copy}
        title={compact ? action : undefined}>
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        <span className={compact ? 'sr-only' : undefined}>{action}</span><span className="sr-only"> de {label}</span>
      </Button>}
    <span role="status" className="sr-only">{copied ? `${words.done}.` : ''}</span>
    {state === 'failed' && <p role="alert" className="basis-full text-xs text-muted-foreground">No se pudo copiar. Copiá {words.manual} manualmente.</p>}
  </>;
}

// A value the seller takes somewhere else (an id): shown whole, with its copy button.
// `of` completes the button's name for a screen reader: «Copiar ID de {of}».
export function CopyField({ label, value, what, of, hint }) {
  const id = useId();
  return <div className="space-y-2" role="group" aria-labelledby={id}>
    <p id={id} className="text-sm font-medium">{label}</p>
    <div className="flex flex-wrap items-center gap-2">
      <code className="flex min-h-11 min-w-40 flex-1 items-center rounded-lg bg-muted px-3 py-2 font-mono text-xs leading-5 break-all select-all">{value}</code>
      <CopyLinkButton what={what} value={value} label={of} />
    </div>
    {hint && <p className="text-xs leading-5 text-muted-foreground">{hint}</p>}
  </div>;
}
