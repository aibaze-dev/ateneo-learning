import { useState } from 'react';
import { Check, Copy } from 'lucide-react';
import { Button } from './ui/button';

export default function CopyLinkButton({ value, label, compact = false }) {
  const [state, setState] = useState('idle');
  async function copy() {
    try { await navigator.clipboard.writeText(value); setState('copied'); }
    catch { setState('failed'); }
  }
  const action = state === 'copied' ? 'Copiado' : 'Copiar enlace';
  return <>
    <Button type="button" variant={compact ? 'ghost' : 'outline'} size={compact ? 'icon' : 'default'} onClick={copy}
      title={compact ? action : undefined}>
      {state === 'copied' ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
      <span className={compact ? 'sr-only' : undefined}>{action}</span><span className="sr-only"> de {label}</span>
    </Button>
    <span role="status" className="sr-only">{state === 'copied' ? 'Enlace copiado.' : ''}</span>
    {state === 'failed' && <p role="alert" className="basis-full text-xs text-muted-foreground">No se pudo copiar. Copiá el enlace manualmente.</p>}
  </>;
}
