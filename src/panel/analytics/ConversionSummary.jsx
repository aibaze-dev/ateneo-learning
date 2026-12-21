import { formatNumber, formatPeople, formatRate, formatUsd, formatIncome } from '@/lib/format.js';
import { funnelMetrics } from '@/lib/funnel-metrics.js';
import ConversionFunnel from './ConversionFunnel.jsx';
import Metric from './AnalyticsMetric.jsx';

export default function ConversionSummary({ row }) {
  const m = funnelMetrics(row);
  const visits = formatPeople(m.landingPeople, row.missingLanding);
  const checkouts = formatPeople(m.checkoutPeople, row.missingCheckout);
  const orders = formatNumber(m.purchases);
  return <div className="grid min-w-0 items-center gap-5 text-sm tabular-nums @[52rem]:grid-cols-2 @[52rem]:gap-8">
    <ConversionFunnel metrics={m} missingLanding={row.missingLanding} missingCheckout={row.missingCheckout} />
    <div className="min-w-0 space-y-3">
      <dl className="grid gap-x-4 gap-y-2 @[30rem]:grid-cols-2">
        <Metric featured label="Conversión a compra" value={formatRate(m.conversion)} formula={`Compras principales (${orders}) ÷ personas en la landing (${visits}) × 100`}>Cuántas compras pagas hubo por cada 100 personas, contando el quiz como parte de la landing.</Metric>
        <Metric featured label="Ingreso por persona" value={formatUsd(m.incomePerPerson)} formula={`Ingresos netos (${formatIncome(row)}) ÷ personas en la landing (${visits})`}>Cuánto generó en promedio cada persona que llegó a la landing o al quiz, incluidas las postcompras.</Metric>
        <Metric label="Paso de landing a checkout" value={formatRate(m.checkoutRate)} formula={`Personas en el checkout (${checkouts}) ÷ personas en la landing (${visits}) × 100`}>Si una campaña trae gente barata y poca llega al checkout, compará la promesa del anuncio con la oferta que encuentran al entrar.</Metric>
        <Metric label="Paso de checkout a compra" value={formatRate(m.purchaseRate)} formula={`Compras principales (${orders}) ÷ personas en el checkout (${checkouts}) × 100`}>Si llegan al checkout y pocas personas compran, revisá cuántas intentan pagar y qué pagos se aprueban.</Metric>
      </dl>
      <p className="text-sm">Ingresos netos · <strong className="font-semibold">{formatIncome(row)}</strong></p>
      {row.partialIncome && <p className="text-xs text-muted-foreground">Falta el valor original en USD de algunos pagos.</p>}
    </div>
  </div>;
}
