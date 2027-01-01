import { ArrowDown, ArrowUp, Check } from 'lucide-react';
import { formatDecimal, formatNumber, formatPeople, formatRate, formatUsd, formatIncome } from '@/lib/format.js';
import { funnelMetrics } from '@/lib/funnel-metrics.js';
import ConversionFunnel from './ConversionFunnel.jsx';
import Metric from './AnalyticsMetric.jsx';

const goals = {
  conversion: { min: 0.025, max: 0.03 },
  checkoutRate: { min: 0.10 },
  purchaseRate: { min: 0.25, max: 0.30 },
};
const belowGoal = (rate, goal) => rate != null && rate < goal.min;

function RateMetric({ rate, goal, ...props }) {
  const { min, max } = goal;
  const target = max == null ? `≥ ${formatRate(min)}` : `${formatDecimal(min * 100)}–${formatRate(max)}`;
  const below = belowGoal(rate, goal);
  const above = max != null && rate > max;
  const Icon = below ? ArrowDown : above ? ArrowUp : Check;
  return <Metric {...props} value={formatRate(rate)} hint={<>
    <span className="whitespace-nowrap text-muted-foreground">Objetivo {target}</span>
    {rate != null && <span className={`inline-flex items-center gap-1 whitespace-nowrap font-semibold ${below ? 'text-destructive' : 'text-chart-1'}`}>
      <Icon size={14} aria-hidden="true" />
      {below ? 'Por debajo' : above ? 'Superado' : 'Cumplido'}
    </span>}
  </>} />;
}

export default function ConversionSummary({ row }) {
  const m = funnelMetrics(row);
  const visits = formatPeople(m.landingPeople, row.missingLanding);
  const checkouts = formatPeople(m.checkoutPeople, row.missingCheckout);
  const orders = formatNumber(m.purchases);
  return <div className="grid min-w-0 items-center gap-5 text-sm tabular-nums @[52rem]:grid-cols-2 @[52rem]:gap-8">
    <ConversionFunnel metrics={m} missingLanding={row.missingLanding} missingCheckout={row.missingCheckout}
      belowGoal={belowGoal(m.conversion, goals.conversion)} />
    <div className="min-w-0 space-y-3">
      <dl className="grid gap-x-4 gap-y-2 @[30rem]:grid-cols-2">
        <RateMetric featured label="Conversión a compra" rate={m.conversion} goal={goals.conversion} formula={`Compras principales (${orders}) ÷ personas en la landing (${visits}) × 100`}>Cuántas compras pagas hubo por cada 100 personas, contando el quiz como parte de la landing.</RateMetric>
        <Metric featured label="Ingreso por persona" value={formatUsd(m.incomePerPerson)} formula={`Ingresos netos (${formatIncome(row)}) ÷ personas en la landing (${visits})`}>Cuánto generó en promedio cada persona que llegó a la landing o al quiz, incluidas las postcompras.</Metric>
        <RateMetric label="Paso de landing a checkout" rate={m.checkoutRate} goal={goals.checkoutRate} formula={`Personas en el checkout (${checkouts}) ÷ personas en la landing (${visits}) × 100`}>Si una campaña trae gente barata y poca llega al checkout, compará la promesa del anuncio con la oferta que encuentran al entrar.</RateMetric>
        <RateMetric label="Paso de checkout a compra" rate={m.purchaseRate} goal={goals.purchaseRate} formula={`Compras principales (${orders}) ÷ personas en el checkout (${checkouts}) × 100`}>Si llegan al checkout y pocas personas compran, revisá cuántas intentan pagar y qué pagos se aprueban.</RateMetric>
      </dl>
      <p className="text-sm">Ingresos netos · <strong className="font-semibold">{formatIncome(row)}</strong></p>
      {row.partialIncome && <p className="text-xs text-muted-foreground">Falta el valor original en USD de algunos pagos.</p>}
    </div>
  </div>;
}
