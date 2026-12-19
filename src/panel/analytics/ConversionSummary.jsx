import { useState } from 'react';
import { Field } from '@/components/Field.jsx';
import { NativeSelect } from '@/components/ui/native-select';
import { incomeSubtotal } from '../../../shared/profitability.js';
import { formatNumber, formatPeople, formatRate, formatUsd } from '@/lib/format.js';
import { funnelMetrics } from '@/lib/funnel-metrics.js';
import { groupSources } from '../../../shared/attribution.js';
import Metric from './AnalyticsMetric.jsx';


export default function ConversionSummary({ total, sources = [] }) {
  const [scope, setScope] = useState('');
  const campaigns = groupSources(sources, 'campaign').filter(row => row.key);
  const campaign = campaigns.find(row => row.key === scope);
  const scopeKey = campaign?.key ?? '';
  const row = campaign ?? total;
  const m = funnelMetrics(row);
  const partial = row.partialIncome;
  const subtotal = incomeSubtotal(row);
  const amount = partial ? null : subtotal;
  const visits = formatPeople(m.landingPeople, row.missingLanding);
  const checkouts = formatPeople(m.checkoutPeople, row.missingCheckout);
  const orders = formatNumber(m.purchases);

  return <section className="dashboard-card space-y-6 p-5 sm:p-6" aria-label="Rendimiento del embudo">
    <header className="flex flex-wrap items-end justify-between gap-3">
      <h2 className="text-xl font-semibold tracking-tight">Rendimiento del embudo</h2>
      <div className="flex max-w-full flex-wrap items-end gap-3">
        {campaigns.length > 0 && <Field label="Campaña" className="min-w-0 max-w-full">{props =>
          <NativeSelect {...props} value={scopeKey} onChange={e => setScope(e.target.value)}>
            <option value="">Todo el mercado</option>
            {campaigns.map(row => <option key={row.key} value={row.key}>{row.name}{row.id && row.id !== row.name ? ' · ' + row.id : ''}</option>)}
          </NativeSelect>}
        </Field>}
      </div>
    </header>
    <div className="space-y-3">
      <dl className="grid gap-3 sm:grid-cols-2">
        <Metric featured label="Ingreso por persona en la landing" value={formatUsd(m.incomePerPerson)} formula={`Ingresos netos (${formatUsd(amount)}) ÷ personas en la landing (${visits})`}>Cuánto generó en promedio cada persona que llegó, contando pedidos principales y ofertas post-compra.</Metric>
        <Metric featured label="Conversión a compra" value={formatRate(m.conversion)} formula={`Compras principales (${orders}) ÷ personas en la landing (${visits}) × 100`}>Cuántas compras pagas hubo por cada 100 personas, contando el quiz como parte de la landing.</Metric>
      </dl>
      <p className="text-sm leading-6 text-muted-foreground">{visits} personas en la landing (landing y quiz de este mercado) · {checkouts} personas en el checkout · {orders} compras principales · {formatUsd(subtotal)} netos en USD{partial && ' (parcial)'}.</p>
      {amount == null && <p className="text-sm">Falta el valor original en USD de algunos pagos.</p>}
    </div>
    <dl className="grid gap-x-5 sm:grid-cols-2">
      <Metric label="Paso de landing a checkout" value={formatRate(m.checkoutRate)} formula={`Personas en el checkout (${checkouts}) ÷ personas en la landing (${visits}) × 100`}>Si una campaña trae gente barata y poca llega al checkout, compará la promesa del anuncio con la oferta que encuentran al entrar.</Metric>
      <Metric label="Paso de checkout a compra" value={formatRate(m.purchaseRate)} formula={`Compras principales (${orders}) ÷ personas en el checkout (${checkouts}) × 100`}>Si llegan al checkout y pocas personas compran, revisá cuántas intentan pagar y qué pagos se aprueban.</Metric>
    </dl>
    <p className="text-xs leading-5 text-muted-foreground">Los porcentajes comparan personas únicas del período. El checkout admite accesos directos. {campaign ? 'Esta vista usa las personas y ventas atribuidas a la campaña seleccionada.' : 'El total incluye ventas de todos los canales.'}</p>
    <div className="space-y-2 border-t pt-4 text-sm leading-6">
      <h3 className="text-base font-semibold">Qué revisar en tus campañas</h3>
      <p>Compará el gasto, las personas que vieron la landing, las que llegaron al checkout y las compras de cada campaña en las mismas fechas.</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>Si una trae gente barata y poca llega al checkout, revisá si la landing cumple lo que promete el anuncio.</li>
        <li>Si ambas llegan al checkout a un costo parecido y pocas personas terminan comprando, revisá los intentos de pago y las aprobaciones. Con pocas ventas, una compra más puede cambiar mucho los porcentajes.</li>
      </ul>
    </div>
  </section>;
}
