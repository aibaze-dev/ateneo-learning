import { useState } from 'react';
import { Check, CircleAlert, LoaderCircle, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/components/Field.jsx';
import { errorText } from '@/lib/format.js';

const failureMessage = {
  authentication: 'Anthropic rechazó la clave (401). Revisá ANTHROPIC_API_KEY en Convex antes de reintentar.',
  missingKey: 'Configurá ANTHROPIC_API_KEY en Convex antes de reintentar.',
  noText: 'No encontramos texto para analizar en la página publicada.',
  request: 'Falló la conexión con Anthropic o el proveedor rechazó la solicitud. Revisá los logs de Convex.',
  unusable: 'La IA no devolvió una ficha válida con citas verificables en el idioma del mercado.',
};

export function LandingBriefStatus({ row, onRetry }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const retry = async () => {
    setBusy(true);
    setError('');
    try { await onRetry(row.landingBriefId); }
    catch (failure) { setError(errorText(failure, 'No se pudo iniciar el análisis. Volvé a intentar.')); }
    finally { setBusy(false); }
  };
  const failed = row.briefStatus === 'failed';
  const pending = row.briefStatus === 'pending' || busy;
  const Icon = pending ? LoaderCircle : failed ? CircleAlert : Check;
  return <div className="space-y-2 rounded-lg border bg-secondary/40 p-3 text-sm leading-5">
    <div className="flex items-start gap-2" role="status" aria-atomic="true">
      <Icon aria-hidden="true" className={`mt-0.5 size-4 shrink-0 ${pending ? 'animate-spin text-primary' : failed ? 'text-destructive' : 'text-primary'}`} />
      <div className="min-w-0 wrap-anywhere">
        <p className="font-medium">{pending ? 'La IA está preparando la ficha comercial…' : failed ? 'No se pudo generar la ficha comercial con IA' : 'Ficha comercial lista para personalizar los emails'}</p>
        {!pending && failed && failureMessage[row.briefFailure] && <p>{failureMessage[row.briefFailure]}</p>}
        <p className="text-muted-foreground">{pending ? 'Podés salir. Te avisamos en la campanita cuando termine.' : failed ? 'La landing sigue publicada. Los emails usan los datos del producto.' : 'Los emails de recuperación y post-compra ya pueden usar el contenido de la landing publicada.'}</p>
      </div>
    </div>
    {failed && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={retry}><RotateCw aria-hidden="true" />Reintentar análisis</Button>}
    {failed && <ErrorAlert>{error}</ErrorAlert>}
  </div>;
}
