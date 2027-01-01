import { useId, useState } from 'react';
import { formatNumber, formatRate } from '@/lib/format.js';

export default function ConversionFunnel({ metrics, missingLanding, missingCheckout, history, belowGoal }) {
  const gradient = useId();
  const steps = [
    { label: 'Landing', count: metrics.landingPeople, partial: missingLanding, rate: metrics.landingRate, hint: 'Personas únicas que vieron la landing o el quiz.' },
    { label: 'Checkout', count: metrics.checkoutPeople, partial: missingCheckout, rate: metrics.checkoutRate, hint: 'Personas únicas que llegaron al checkout.' },
    { label: 'Compras', count: metrics.purchases, rate: metrics.purchaseRate, hint: 'Pedidos principales con pago aprobado.' },
  ];
  // Meta clicks are cumulative. A period funnel starts at the landing.
  if (history) steps.unshift({ label: 'Clics', count: history.clicks, hint: 'Clics en el enlace informados por Meta.' });
  const [selected, setSelected] = useState(steps.length - 1);
  const max = Math.max(1, ...steps.map(({ count }) => count ?? 0));
  const heights = steps.map(({ count }) => count == null ? null : 48 * count / max);
  return <section className="min-w-0 space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-1">
      <h3 className="text-base font-semibold">Embudo de conversión</h3>
      {metrics.conversion != null && <span className={`rounded-md px-2 py-1 text-xs font-semibold ${belowGoal ? 'bg-destructive/10 text-destructive' : 'bg-chart-1/10 text-chart-1'}`}>
        {formatRate(metrics.conversion)} de landing a compra
      </span>}
    </div>
    <div className={'relative isolate grid ' + (history ? 'grid-cols-4' : 'grid-cols-3')} role="group" aria-label="Etapas del embudo">
      <svg viewBox={'0 0 ' + steps.length * 100 + ' 100'} preserveAspectRatio="none" aria-hidden="true" className="absolute inset-x-0 top-16 -z-10 h-24 w-full">
        <defs><linearGradient id={gradient} gradientUnits="userSpaceOnUse" x1="0" x2={steps.length * 100}>
          <stop stopColor="var(--primary)" /><stop offset="1" stopColor="var(--destructive)" />
        </linearGradient></defs>
        {heights.map((h, i) => {
          if (h == null) return null;
          const next = heights[i + 1] ?? h;
          const x = i * 100 + 50;
          const end = heights[i + 1] == null ? x + 49 : x + 100;
          const start = heights[i - 1] == null ? x - 49 : x;
          return <path key={i} fill={'url(#' + gradient + ')'}
            d={`M${start} ${50-h} H${x} C${x+50} ${50-h} ${end-50} ${50-next} ${end} ${50-next} V${50+next} C${end-50} ${50+next} ${x+50} ${50+h} ${x} ${50+h} H${start} Z`} />;
        })}
      </svg>
      {steps.map(({ label, count, partial, rate }, i) => <button key={label} type="button" aria-pressed={selected === i}
        onClick={() => setSelected(i)} className="min-w-0 rounded-md border border-transparent text-center hover:bg-foreground/5 aria-pressed:border-input aria-pressed:bg-foreground/5">
        <span className="flex h-16 flex-col justify-center text-[11px] font-medium @[26rem]:text-xs">{label}
          <strong className="mt-1 text-sm font-semibold [overflow-wrap:anywhere] @[26rem]:text-base">
            {count == null || (partial && !count) ? '—' : formatNumber(count)}{partial && count > 0 && '*'}
          </strong>
        </span>
        <span className="mt-24 block py-2 [overflow-wrap:anywhere] text-[11px] font-semibold @[26rem]:text-xs">{!i ? 'Inicio' : formatRate(rate)}</span>
      </button>)}
    </div>
    <p aria-live="polite" className="text-sm">{steps[selected].hint}</p>
    <p className="text-xs leading-5 text-muted-foreground">
      Cada porcentaje compara con el paso anterior. Los accesos directos pueden superar el 100 %. Contamos personas por IP en cada mercado.
      {history && !history.storeId && ' El total suma los recuentos de cada mercado.'}
      {(missingLanding || missingCheckout) && ' * Recuento parcial por visitas sin identificador.'}
    </p>
  </section>;
}
