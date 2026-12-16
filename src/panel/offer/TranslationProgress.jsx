import { useEffect, useState } from 'react';
import { Check, Circle, Languages, LoaderCircle } from 'lucide-react';
import { formatElapsed } from '@/lib/format.js';
import { cn } from '@/lib/utils';
import { languageLabel } from '../../../shared/languages.js';

// From here on the wait is longer than a seller expects: it says that the work is still going on.
export const SLOW_AFTER_MS = 3 * 60 * 1000;

// What opening a market translates, in the order it happens (OpenMarketDialog runTranslation).
const STEPS = [
  { id: 'offer', label: 'Checkout y productos', detail: 'Nombres, descripciones y textos de la oferta' },
  { id: 'quiz', label: 'Quiz', detail: 'Copia traducida, si el mercado original tiene uno' },
];
const ICONS = { done: Check, active: LoaderCircle, waiting: Circle };
const STATE_LABELS = { done: 'Listo', active: 'En curso', waiting: 'Después' };

// The wait while a new market is translated. `step`: the id of the one in progress. The model
// does not report how far it got, so there is no percentage: only finished steps and the time.
export default function TranslationProgress({ language, step }) {
  const [startedAt] = useState(() => Date.now());
  const [now, setNow] = useState(startedAt);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const elapsed = now - startedAt;
  const current = STEPS.findIndex(({ id }) => id === step);
  return <div className="overflow-hidden rounded-lg border text-sm leading-6">
    <div className="translation-bar" aria-hidden="true"><span /></div>
    <div className="space-y-4 p-4">
      <div className="flex items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-accent text-primary"><Languages className="size-5" aria-hidden="true" /></span>
        <p className="min-w-0 flex-1 font-semibold">Traduciendo a {languageLabel(language)}…</p>
        <span className="shrink-0 text-muted-foreground tabular-nums"><span className="sr-only">Tiempo transcurrido: </span>{formatElapsed(elapsed)}</span>
      </div>
      <ol className="space-y-3">
        {STEPS.map(({ id, label, detail }, index) => {
          const state = index < current ? 'done' : index === current ? 'active' : 'waiting';
          const Icon = ICONS[state];
          return <li key={id} className="flex items-start gap-3" aria-current={state === 'active' ? 'step' : undefined}>
            <Icon className={cn('mt-0.5 size-5 shrink-0', state === 'waiting' ? 'text-muted-foreground' : 'text-primary', state === 'active' && 'animate-spin')} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className={state === 'waiting' ? 'text-muted-foreground' : 'font-medium'}>{label}</p>
              <p className="text-xs leading-5 text-muted-foreground">{detail}</p>
            </div>
            <span className="shrink-0 text-xs leading-6 text-muted-foreground">{STATE_LABELS[state]}</span>
          </li>;
        })}
      </ol>
      <p className="border-t pt-3 text-xs leading-5 text-muted-foreground">{elapsed < SLOW_AFTER_MS
        ? 'Puede tardar unos minutos. Mientras tanto, completá lo de abajo.'
        : 'Sigue en curso: los textos largos tardan más. No hace falta reintentar.'}</p>
    </div>
    {/* Read aloud when the step changes, not every second. */}
    <p className="sr-only" role="status">Traduciendo a {languageLabel(language)}: {STEPS[current]?.label}.</p>
  </div>;
}
