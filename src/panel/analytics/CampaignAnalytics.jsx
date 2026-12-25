import { useId, useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ArrowUpDown, Megaphone } from 'lucide-react';
import { Button } from '@/components/ui/button';
import ConversionSummary from './ConversionSummary.jsx';
import { Label } from '@/components/ui/label';
import { NativeSelect } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { purchaseConversion } from '../../../shared/profitability.js';
import { campaignLabel } from '@/lib/ad-totals.js';
import { formatIncome, formatNumber, formatPeople, formatRate } from '@/lib/format.js';
import { SOURCE_DIMENSIONS, filterByCampaign, groupSources, sortSources, topSource } from '../../../shared/attribution.js';

const COLUMNS = [
  ['landingPeople', 'Landing', row => formatPeople(row.landingPeople, row.missingLanding)],
  ['checkoutPeople', 'Checkout', row => formatPeople(row.checkoutPeople, row.missingCheckout)],
  ['purchases', 'Compras', row => <strong className="font-semibold text-[var(--order-paid)]">{formatNumber(row.purchases)}</strong>],
  ['conversion', 'Conversión', row => formatRate(purchaseConversion(row))],
  ['revenue', 'Ingresos netos', formatIncome],
];
// The question this report answers first: which one brings more of each.
const LEADERS = [['landingPeople', 'Más personas en la landing'], ['checkoutPeople', 'Más personas en el checkout'], ['purchases', 'Más compras']];

// People, purchases and revenue of the period by the campaign parameters of the ad link.
// `aliases` joins the visits that only name a campaign with the ones that carry its ID
// (shared/attribution.js campaignAliases).
export default function CampaignAnalytics({ total, sources = [], aliases }) {
  const selectId = useId();
  const [dimension, setDimension] = useState('ad');
  const [selected, setSelected] = useState('');
  const [sort, setSort] = useState({ column: 'purchases', descending: true });
  const tracked = sources.some(row => row.attribution);
  const byCampaign = useMemo(() => groupSources(sources, 'campaign', aliases), [sources, aliases]);
  const campaigns = byCampaign.filter(row => row.key);
  // The campaign may leave the report when the period refreshes.
  const selectedCampaign = campaigns.find(row => row.key === selected);
  const campaign = selectedCampaign?.key ?? '';
  const groups = useMemo(() => {
    if (dimension === 'campaign') return selectedCampaign ? [selectedCampaign] : byCampaign;
    return groupSources(campaign ? filterByCampaign(sources, campaign, aliases) : sources, dimension, aliases);
  }, [sources, dimension, byCampaign, selectedCampaign, campaign, aliases]);
  const rows = sortSources(groups, sort.column, sort.descending);
  const label = SOURCE_DIMENSIONS[dimension].label;
  const leaders = groups.filter(row => row.key).length > 1 ? LEADERS.map(([metric, title]) => ({ metric, title, row: topSource(groups, metric) })) : [];
  // Inside one campaign its name is already on screen.
  const parents = row => campaign && SOURCE_DIMENSIONS[dimension].levels[0] === 'campaign' ? row.parents.slice(1) : row.parents;
  function sortBy(column) {
    setSort({ column, descending: column !== sort.column || !sort.descending });
  }
  return <section id="market-funnel" tabIndex={-1} className="dashboard-card scroll-mt-24 space-y-5 p-4 sm:p-5" aria-labelledby="funnel-heading">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div>
        <h2 id="funnel-heading" className="text-xl font-semibold tracking-tight">Embudo y anuncios</h2>
        <p className="mt-1 text-xs text-muted-foreground">Resultados del período seleccionado</p>
      </div>
      {campaigns.length > 0 && <div className="grid w-full max-w-full items-center gap-2 @[36rem]:w-auto @[36rem]:max-w-[55%] @[36rem]:grid-cols-[auto_minmax(0,1fr)]">
        <Label htmlFor={selectId}>Campaña</Label>
        <NativeSelect id={selectId} value={campaign} onChange={event => setSelected(event.target.value)}>
          <option value="">Todo el mercado</option>
          {campaigns.map(row => <option key={row.key} value={row.key}>{campaignLabel(row)}</option>)}
        </NativeSelect>
      </div>}
    </header>
    <ConversionSummary row={selectedCampaign ?? total} />
    <div className="border-t" />
    <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-3">
      <h3 id="campaigns-heading" className="flex items-center gap-2 text-lg font-semibold tracking-tight"><Megaphone size={19} aria-hidden="true" />Campañas y anuncios</h3>
      {tracked && <div role="group" aria-label="Agrupar por" className="flex max-w-full flex-wrap gap-1">{Object.entries(SOURCE_DIMENSIONS).map(([key, { label }]) =>
        <Button key={key} variant={dimension === key ? 'secondary' : 'ghost'} aria-pressed={dimension === key} className="h-11 px-3 text-xs" onClick={() => setDimension(key)}>{label}</Button>
      )}</div>}
    </div>
    {!tracked ? <p className="text-sm leading-6 text-muted-foreground">Todavía no hay visitas ni compras con parámetros de campaña en este período. Se registran cuando alguien llega desde un enlace con <code>utm_source</code>, <code>utm_campaign</code> y los demás parámetros del anuncio.</p> : <>
      {leaders.length > 0 && <dl className="grid gap-3 sm:grid-cols-3">{leaders.map(({ metric, title, row }) => <div key={metric} className="min-w-0 rounded-lg border p-3">
        <dt className="text-xs font-medium text-muted-foreground">{title}</dt>
        <dd className="mt-1 text-sm leading-5">{row
          ? <><span className="block font-semibold [overflow-wrap:anywhere]">{row.name}</span><span className="tabular-nums text-muted-foreground">{formatNumber(row[metric])}</span></>
          : <span className="text-muted-foreground">Sin datos todavía</span>}</dd>
      </div>)}</dl>}
      <div className="flex items-center gap-2 @[50rem]:hidden">
        <NativeSelect aria-label="Ordenar resultados por" value={sort.column} onChange={e => sortBy(e.target.value)}>
          {COLUMNS.map(([key, title]) => <option key={key} value={key}>{title}</option>)}
        </NativeSelect>
        <Button variant="outline" size="icon" aria-label={sort.descending ? 'Ordenar de menor a mayor' : 'Ordenar de mayor a menor'} onClick={() => sortBy(sort.column)}>
          {sort.descending ? <ArrowDown aria-hidden="true" /> : <ArrowUp aria-hidden="true" />}
        </Button>
      </div>
      <div className="max-h-[28rem] overflow-auto"><Table aria-labelledby="campaigns-heading" className="block tabular-nums @[50rem]:table">
        <TableHeader className="hidden @[50rem]:table-header-group"><TableRow>
          <TableHead>{label}</TableHead>
          {COLUMNS.map(([column, title]) => {
            const active = sort.column === column;
            const Icon = !active ? ArrowUpDown : sort.descending ? ArrowDown : ArrowUp;
            return <TableHead key={column} className="px-0 text-right" aria-sort={active ? (sort.descending ? 'descending' : 'ascending') : 'none'}>
              <button type="button" className={`ms-auto flex h-11 items-center gap-1 rounded-md px-3 outline-none hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 ${active ? 'text-foreground' : ''}`}
                onClick={() => sortBy(column)}>
                {title}<Icon size={14} aria-hidden="true" className={active ? '' : 'opacity-50'} />
              </button>
            </TableHead>;
          })}
        </TableRow></TableHeader>
        <TableBody className="block @[50rem]:table-row-group">{rows.map(row => <TableRow key={row.key} className="grid grid-cols-2 gap-x-2 gap-y-3 py-4 @[34rem]:grid-cols-5 @[50rem]:table-row">
          <TableCell className="col-span-full px-1 py-0 whitespace-normal [overflow-wrap:anywhere] @[50rem]:max-w-72 @[50rem]:min-w-40 @[50rem]:p-3">{row.key
            ? <><span className="block font-medium">{row.name}</span>
              {parents(row).length > 0 && <span className="block text-xs text-muted-foreground">{parents(row).join(' › ')}</span>}
              {row.id && row.id !== row.name && <span className="block text-xs tabular-nums text-muted-foreground">ID {row.id}</span>}</>
            : <span className="text-muted-foreground">Sin campaña</span>}</TableCell>
          {COLUMNS.map(([key, title, render]) => <TableCell key={key} className={'px-1 py-0 [overflow-wrap:anywhere] @[50rem]:p-3 @[50rem]:text-right ' + (key === 'revenue' ? 'col-span-2 @[34rem]:col-span-1' : '')}>
            <span className="block text-xs text-muted-foreground @[50rem]:hidden">{title}</span>
            {render(row)}
          </TableCell>)}
        </TableRow>)}</TableBody>
      </Table></div>
      <details className="border-t text-xs leading-5 text-muted-foreground">
        <summary className="min-h-11 w-fit cursor-pointer py-3">Cómo se atribuyen las visitas y las compras</summary>
        <p>El nombre del anuncio llega en <code>utm_content</code> y su ID en <code>ad_id</code>. Los anuncios se distinguen por ID y se muestran por nombre. Cada persona cuenta una sola vez en el período, en el enlace de su primera visita. Las visitas y las compras llevan el último enlace de anuncio que abrió en los últimos 7 días. «Sin campaña» reúne los accesos directos y los enlaces sin parámetros. Las compras son pedidos principales pagados. Los ingresos netos en USD incluyen las postcompras. La conversión compara compras con personas que vieron la landing en el período.</p>
      </details>
    </>}
  </section>;
}
