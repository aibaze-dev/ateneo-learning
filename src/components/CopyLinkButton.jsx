import { useEffect, useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from './ui/button';

// Copies `value` to the clipboard. With `many`, the value is a list of links and the wording is plural.
// With `text`, it is a text action that reads `text`, for a place too tight for a button.
// The «copied» mark lasts a few seconds: in a list, only the last one copied keeps it.
export default function CopyLinkButton({ value, label, compact = false, many = false, text }) {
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
  const links = many ? 'los enlaces' : 'el enlace';
  const action = copied ? (many ? 'Copiados' : 'Copiado') : `Copiar ${many ? 'enlaces' : 'enlace'}`;
  return <>
    {text
      ? <button type="button" className="inline-flex min-h-11 items-center gap-1 text-left text-xs font-medium text-primary underline underline-offset-4" onClick={copy}>
        {copied && <Check className="size-3.5 shrink-0" aria-hidden="true" />}{copied ? 'Enlace copiado' : text}</button>
      : <Button type="button" variant={compact ? 'ghost' : 'outline'} size={compact ? 'icon' : 'default'} onClick={copy}
        title={compact ? action : undefined}>
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
        <span className={compact ? 'sr-only' : undefined}>{action}</span><span className="sr-only"> de {label}</span>
      </Button>}
    <span role="status" className="sr-only">{copied ? (many ? 'Enlaces copiados.' : 'Enlace copiado.') : ''}</span>
    {state === 'failed' && <p role="alert" className="basis-full text-xs text-muted-foreground">No se pudo copiar. Copiá {links} manualmente.</p>}
  </>;
}
