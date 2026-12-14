import { useState } from 'react';
import { Field } from '@/components/Field.jsx';
import { NativeSelect } from '@/components/ui/native-select';
import { formatMoney, formatNumber, formatPercent, formatRate } from '@/lib/format.js';
import { funnelMetrics } from '@/lib/funnel-metrics.js';
import { groupSources } from '../../../shared/attribution.js';
import Metric from './AnalyticsMetric.jsx';


export default function ConversionSummary({ total, sources = [], currencies }) {
  const [scope, setScope] = useState('');
  const [selectedCode, setSelectedCode] = useState('');
  const campaigns = groupSources(sources, 'campaign').filter(row => row.key);
  const campaign = campaigns.find(row => row.key === scope);
  const scopeKey = campaign?.key ?? '';
  // Unique people: a campaign carries them as landingPeople, the store total as landingUniques.
  const landingPeople = campaign ? campaign.landingPeople : total.landingUniques;
  const checkoutPeople = campaign ? campaign.checkoutPeople : total.checkoutUniques;
  const { revenue } = campaign ?? total;
  const purchases = campaign ? campaign.purchases : total.checkoutPurchases;
  const codes = Object.keys(revenue).sort();
  const options = codes.length ? codes : currencies;
  const code = options.includes(selectedCode) ? selectedCode : options[0];
  const amount = revenue[code] ?? 0;
  const mixed = codes.some(currency => currency !== code);
  const m = funnelMetrics({ landingPeople, checkoutPeople, purchases, revenue: amount, singleCurrency: !mixed });
  const money = value => value == null ? '—' : formatMoney(value, code);
  const rate = (value, format = formatPercent) => value == null ? '—' : format(value);
  const visits = formatNumber(landingPeople), checkouts = formatNumber(checkoutPeople), orders = formatNumber(purchases);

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
        {options.length > 1 && <Field label="Moneda">{props =>
          <NativeSelect {...props} value={code} onChange={e => setSelectedCode(e.target.value)}>{options.map(c => <option key={c}>{c}</option>)}</NativeSelect>}
        </Field>}
      </div>
    </header>
    <div className="space-y-3">
      <dl className="grid gap-3 sm:grid-cols-2">
        <Metric featured label="Ingreso por persona en la landing" value={money(m.incomePerPerson)} formula={`Facturación (${money(amount)}) ÷ personas en la landing (${visits})`}>Cuánto generó en promedio cada persona que llegó, contando pedidos principales y ofertas post-compra.</Metric>
        <Metric featured label="Conversión a compra" value={rate(m.conversion, formatRate)} formula={`Compras principales (${orders}) ÷ personas en la landing (${visits}) × 100`}>Cuántas compras pagas hubo por cada 100 personas, contando el quiz como parte de la landing.</Metric>
      </dl>
      <p className="text-sm leading-6 text-muted-foreground">{visits} personas en la landing (landing y quiz de este mercado) · {checkouts} personas en el checkout · {orders} compras principales · {money(amount)} facturados en {code}.</p>
      {mixed && <p className="text-sm">La facturación incluye los cobros en {code}. Las personas y compras abarcan todas las monedas.</p>}
    </div>
    <dl className="grid gap-x-5 sm:grid-cols-2">
      <Metric label="Paso de landing a checkout" value={rate(m.checkoutRate)} formula={`Personas en el checkout (${checkouts}) ÷ personas en la landing (${visits}) × 100`}>Si una campaña trae gente barata y poca llega al checkout, compará la promesa del anuncio con la oferta que encuentran al entrar.</Metric>
      <Metric label="Paso de checkout a compra" value={rate(m.purchaseRate)} formula={`Compras principales (${orders}) ÷ personas en el checkout (${checkouts}) × 100`}>Si llegan al checkout y pocas personas compran, revisá cuántas intentan pagar y qué pagos se aprueban.</Metric>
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
