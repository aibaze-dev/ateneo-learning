import { useState } from 'react';
import { Check, CircleAlert, LoaderCircle, RotateCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/components/Field.jsx';
import { errorText, formatDate, formatNumber } from '@/lib/format.js';

const failureMessage = {
  authentication: 'Anthropic rechazó la clave (401). Revisá ANTHROPIC_API_KEY en Convex antes de reintentar.',
  missingKey: 'Configurá ANTHROPIC_API_KEY en Convex antes de reintentar.',
  noText: 'No quedó texto para analizar después de filtrar el HTML publicado.',
  request: 'Falló la conexión con Anthropic o el proveedor rechazó la solicitud.',
  timeout: 'Se agotó el tiempo de espera de la respuesta de Anthropic.',
  refusal: 'Claude rechazó la solicitud de análisis.',
  incomplete: 'Claude no completó la respuesta.',
  invalidResponse: 'La respuesta de Claude no tenía el formato esperado.',
  wrongLanguage: 'El idioma indicado por Claude no coincide con el del mercado.',
  noQuotes: 'Claude respondió sin proponer citas de la landing.',
  rejectedQuotes: 'Ninguna de las citas que propuso Claude pasó la validación.',
  unexpected: 'Ocurrió un error inesperado al analizar la landing.',
  unusable: 'La IA no devolvió una ficha válida con citas verificables en el idioma del mercado.',
};

function BriefDiagnostic({ row }) {
  const info = row.briefDiagnostic;
  if (!info) return <p className="text-xs text-muted-foreground">Reintentá el análisis para obtener un diagnóstico actualizado.</p>;
  const { rejected } = info;
  return <details className="wrap-anywhere text-xs leading-5">
    <summary className="cursor-pointer font-medium">Ver diagnóstico</summary>
    <div className="mt-2 space-y-1 text-muted-foreground">
      <p>{formatDate(info.at)} · {row.language.toUpperCase()} · {formatNumber(info.characters)} caracteres extraídos{info.truncated && ' (texto recortado)'}</p>
      {info.httpStatus && <p>Anthropic · HTTP {info.httpStatus}</p>}
      {rejected && <ul className="list-inside list-disc">
        {rejected.notLiteral > 0 && <li>Sin coincidencia literal en el texto analizado ({rejected.notLiteral})</li>}
        {rejected.tooLong > 0 && <li>Más de 180 caracteres ({rejected.tooLong})</li>}
        {rejected.unsafe > 0 && <li>Contenido excluido por los filtros ({rejected.unsafe})</li>}
        {rejected.numbers > 0 && <li>Incluyen números ({rejected.numbers})</li>}
      </ul>}
      <p>Buscá <code>landingBrief.failed</code> en Convex con el ID de ficha <code className="select-all">{row.landingBriefId}</code>.</p>
    </div>
  </details>;
}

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
        <p className="text-muted-foreground">{pending ? 'Podés salir. Te avisamos en la campanita solo si falla el análisis.' : failed ? 'La landing sigue publicada. Los emails usan los datos del producto.' : 'Los emails de recuperación y post-compra ya pueden usar el contenido de la landing publicada.'}</p>
      </div>
    </div>
    {failed && !pending && <BriefDiagnostic row={row} />}
    {failed && <Button type="button" variant="outline" size="sm" disabled={busy} onClick={retry}><RotateCw aria-hidden="true" />Reintentar análisis</Button>}
    {failed && <ErrorAlert>{error}</ErrorAlert>}
  </div>;
}
