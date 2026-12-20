import { useEffect, useState } from 'react';
import { useAction, useConvexAuth } from 'convex/react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Banknote, ChartColumn, ChevronDown, CircleAlert, Funnel, Megaphone, RefreshCw, Target, Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, ErrorAlert, Field, PageSkeleton } from '@/components/Field.jsx';
import { api } from '@/lib/api.js';
import { errorText, formatDate, formatDay, formatRoas, formatUsd, formatNumber, formatRate } from '@/lib/format.js';
import { STORE_SECTIONS, storeSectionPath } from '@/lib/panel-routes.js';
import { OfferTrend } from './OfferTrend.jsx';
import LiveAnalytics from './LiveAnalytics.jsx';
import RecentSales from '../sales/RecentSales.jsx';
import OfferSpendDialog from './OfferSpendDialog.jsx';
import { useOfferDetail } from './OfferDetail.jsx';
import { findLanguage } from '../../../shared/languages.js';
import { MarketLabel } from '../PanelContext.jsx';
import { balanceWarnings } from '@/lib/ad-totals.js';

const metrics = [['profit', 'Ganancia'], ['roas', 'ROAS'], ['purchases', 'Ventas principales'], ['cpa', 'CPA']];
const money = amount => formatUsd(amount).replace(/\s/, ' ');

function value(row, key) {
  const amount = row[key];
  if (amount == null) return '—';
  if (key === 'purchases') return formatNumber(amount);
  if (key === 'margin') return formatRate(amount);
  if (key === 'roas') return formatRoas(amount);
  return money(amount);
}

function Summary({ row }) {
  const cards = [
    ['income', 'Ingresos netos', Banknote, 'text-chart-1', 'Ticket medio', 'ticket', row.partialIncome],
    ['spend', 'Gasto publicitario', Megaphone, 'text-chart-4', 'CPA', 'cpa', row.partialSpend],
    ['profit', 'Ganancia', Wallet, row.profit < 0 ? 'text-destructive' : 'text-chart-1', 'Margen', 'margin'],
    ['roas', 'ROAS', Target, 'text-chart-2', 'Ventas principales', 'purchases'],
  ];
  return <dl className="grid grid-cols-2 gap-2 tabular-nums @[48rem]:grid-cols-4 @[48rem]:gap-4">
    {cards.map(([key, label, Icon, tone, caption, secondary, partial]) => {
      const highlight = key === 'profit' && row.profit != null;
      return <div key={key} className={'min-w-0 rounded-xl border p-3 @[36rem]:p-5 ' + (highlight
        ? row.profit < 0 ? 'border-destructive/30 bg-destructive/5' : 'border-chart-1/30 bg-chart-1/10'
        : 'bg-card')}>
        <dt className="flex min-h-7 items-center gap-2 text-xs font-medium @[36rem]:text-sm">
          <Icon size={17} className={'hidden shrink-0 @[22rem]:block ' + tone} aria-hidden="true" />{label}
        </dt>
        <dd className={'my-2 text-sm font-semibold tracking-tight [overflow-wrap:anywhere] @[19rem]:text-base @[21rem]:text-lg @[36rem]:text-xl @[58rem]:text-2xl ' + (highlight ? tone : '')}>
          {value(row, key)}
          {partial && row[key] != null && <span className="ml-1 inline-block text-xs font-medium">Parcial</span>}
        </dd>
        <dd className="flex flex-wrap items-baseline gap-x-1 text-xs leading-5">
          <span className="text-foreground/75">{caption}</span> <strong className="font-semibold">{value(row, secondary)}</strong>
        </dd>
      </div>;
    })}
  </dl>;
}

function AmountBars({ row, max }) {
  return <div className="space-y-1.5">
    {[[row.income, 'Ingresos netos', 'bg-chart-1', row.partialIncome], [row.spend, 'Gasto publicitario', 'bg-chart-4', row.partialSpend]].map(([amount, label, color, partial]) =>
      <div key={label} className="flex items-center gap-3 text-xs">
        <span className="sr-only">{label} </span>
        <span aria-hidden="true" className="h-2 min-w-12 flex-1 overflow-hidden rounded-sm bg-muted">
          <span className={'block h-full rounded-sm ' + color} style={{ width: (amount ?? 0) / max * 100 + '%' }} />
        </span>
        <span className="min-w-24 text-right font-medium">{amount == null ? 'Pendiente' : money(amount)}{partial && amount != null && ' · Parcial'}</span>
      </div>)}
  </div>;
}

function BalanceRow({ offerId, asOf, row, max, onSelect }) {
  const { expanded, toggle, content } = useOfferDetail(offerId, asOf, row);
  const market = Boolean(row.storeId);
  const name = market ? findLanguage(row.language)?.name ?? row.language : row.name;
  const action = market ? 'Ver mercado' : 'Ver oferta';
  const warnings = market ? balanceWarnings(row) : row.partialIncome || row.partialSpend ? ['Balance incompleto. Revisá sus mercados.'] : [];
  const link = <Button asChild variant="link" className="h-auto min-h-11 px-0 text-xs text-foreground underline has-[>svg]:px-0" aria-label={action + ' · ' + name}>
    {market
      ? <Link to={storeSectionPath(row.storeId, STORE_SECTIONS.analytics)}>{action}<ArrowUpRight aria-hidden="true" /></Link>
      : <button type="button" onClick={() => onSelect(offerId)}>{action}<ArrowUpRight aria-hidden="true" /></button>}
  </Button>;
  return <>
    <TableRow className="grid grid-cols-2 gap-x-3 gap-y-2 px-2 pb-4 @[58rem]:table-row">
      <TableHead scope="row" className="col-span-2 h-auto py-1 text-sm whitespace-normal text-foreground">
        <div className="flex flex-wrap items-center justify-between gap-x-2 @[58rem]:block">
          <Button variant="ghost" className="-ml-2 h-auto min-h-11 max-w-full px-2 text-left font-semibold whitespace-normal [overflow-wrap:anywhere]" aria-expanded={expanded}
            aria-label={(expanded ? 'Ocultar detalle de ' : 'Ver detalle de ') + name} onClick={toggle}>
            <ChevronDown aria-hidden="true" className={expanded ? 'rotate-180' : ''} />
            {market ? <MarketLabel store={row} /> : name}
          </Button>
          <span className="@[58rem]:hidden">{link}</span>
        </div>
        {warnings.map(message => <p key={message} className="max-w-52 pb-1 text-xs font-medium text-[var(--order-pending)]">{message}</p>)}
      </TableHead>
      <TableCell className="col-span-2 py-1 align-middle @[58rem]:w-[29%] @[58rem]:py-3"><AmountBars row={row} max={max} /></TableCell>
      {metrics.map(([key, label]) => <TableCell key={key} className={'py-1 align-middle [overflow-wrap:anywhere] @[58rem]:text-right @[58rem]:whitespace-nowrap ' +
        (key === 'profit' && row.profit != null ? row.profit < 0 ? 'font-semibold text-destructive' : 'font-semibold text-chart-1' : 'font-medium')}>
        <span className="mb-1 block text-xs font-normal text-muted-foreground @[58rem]:hidden">{label}</span>
        {value(row, key)}
      </TableCell>)}
      <TableCell className="hidden py-1 text-right align-middle @[58rem]:table-cell">{link}</TableCell>
    </TableRow>
    {expanded && <TableRow className="block hover:bg-transparent @[58rem]:table-row">
      <TableCell colSpan={metrics.length + 3} className="block px-1 @[58rem]:table-cell @[58rem]:px-3">{content}</TableCell>
    </TableRow>}
  </>;
}

function Breakdown({ items, offerId, asOf, onSelect }) {
  const global = offerId === null;
  const [sort, setSort] = useState('profit');
  const max = Math.max(1, ...items.flatMap(row => [row.income, row.spend ?? 0]));
  const rows = [...items].sort((a, b) => {
    if (a[sort] == null || b[sort] == null) return Number(a[sort] == null) - Number(b[sort] == null);
    return sort === 'cpa' ? a.cpa - b.cpa : b[sort] - a[sort];
  });
  return <section className="dashboard-card col-span-full" aria-labelledby="balance-breakdown">
    <header className="flex flex-wrap items-center justify-between gap-3 p-4 sm:px-5">
      <div>
        <h2 id="balance-breakdown" tabIndex={-1} className="scroll-mt-24 text-lg font-semibold tracking-tight">{global ? 'Desglose por oferta' : 'Desglose por mercado'}</h2>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">Abrí {global ? 'una oferta' : 'un mercado'} para ver su embudo y ventas adicionales.</p>
      </div>
      {items.length > 1 && <div className="w-full @[34rem]:w-auto">
        <NativeSelect aria-label={global ? 'Ordenar ofertas por' : 'Ordenar mercados por'} value={sort} onChange={e => setSort(e.target.value)}>
          <option value="profit">Mayor ganancia</option>
          <option value="roas">Mayor ROAS</option>
          <option value="purchases">Más ventas</option>
          <option value="cpa">Menor CPA</option>
        </NativeSelect>
      </div>}
    </header>
    <div className="flex flex-wrap gap-x-4 border-y bg-muted/60 px-5 py-2 text-xs font-medium">
      <span className="flex items-center gap-2"><i className="size-2.5 rounded-sm bg-chart-1" />Ingresos netos</span>
      <span className="flex items-center gap-2"><i className="size-2.5 rounded-sm bg-chart-4" />Gasto publicitario</span>
    </div>
    <Table aria-labelledby="balance-breakdown" className="block tabular-nums @[58rem]:table">
      <TableHeader className="hidden @[58rem]:table-header-group"><TableRow>
        <TableHead>{global ? 'Oferta' : 'Mercado'}</TableHead><TableHead>Ingresos y gasto</TableHead>
        {metrics.map(([key, label]) => <TableHead key={key} className="text-right">{label}</TableHead>)}
        <TableHead><span className="sr-only">Acciones</span></TableHead>
      </TableRow></TableHeader>
      <TableBody className="block @[58rem]:table-row-group">
        {rows.map(row => <BalanceRow key={row.storeId ?? row.offerId} row={row} offerId={offerId ?? row.offerId} asOf={asOf} max={max} onSelect={onSelect} />)}
      </TableBody>
    </Table>
  </section>;
}

function Results({ data, offerId, offers, onSelect }) {
  const { total, asOf, rateDate } = data;
  const global = offerId === null;
  const names = new Map(offers.map(offer => [offer._id, offer.name]));
  const items = global ? data.offers.map(row => ({ ...row, name: names.get(row.offerId) ?? 'Oferta eliminada' })) : data.markets;
  const detail = useOfferDetail(offerId, asOf, total);
  if (!items.length) return <EmptyState title={global ? 'Todavía no hay mercados' : 'Esta oferta todavía no tiene mercados'} />;
  return <>
    <section className="space-y-3" aria-labelledby="offer-total">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h2 id="offer-total" className="text-lg font-semibold tracking-tight">Total de {global ? 'Ateneo' : 'la oferta'}</h2>
        <span className="text-xs text-muted-foreground">Actualizado {formatDate(asOf)}</span>
      </div>
      {(total.partialIncome || total.partialSpend) && <p role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--order-pending)] px-3 text-sm">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-[var(--order-pending)]" aria-hidden="true" />
        <span className="py-2">Balance incompleto.</span>
        <a className="inline-flex min-h-11 items-center font-medium underline underline-offset-4" href="#balance-breakdown">Revisar {global ? 'ofertas' : 'mercados'}</a>
      </p>}
      <Summary row={total} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="outline" className="w-full @[32rem]:w-auto" aria-expanded={detail.expanded} onClick={detail.toggle}>
          <Funnel aria-hidden="true" />{detail.expanded ? 'Ocultar embudo y extras' : 'Ver embudo y extras'}
          <ChevronDown aria-hidden="true" className={detail.expanded ? 'rotate-180' : ''} />
        </Button>
        <details className="group text-xs text-muted-foreground open:basis-full">
          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1">Cómo se calcula el balance <ChevronDown className="group-open:rotate-180" size={15} aria-hidden="true" /></summary>
          <p className="max-w-3xl leading-5">Los ingresos incluyen postcompras y descuentan devoluciones al valor original en USD. La ganancia descuenta publicidad, antes de comisiones y otros costos.
            {rateDate && ' Cotización para gastos históricos del ' + formatDay(rateDate) + '.'}
          </p>
        </details>
      </div>
      {total.spend === 0 && !total.partialSpend && <p className="text-sm text-muted-foreground">El ROAS requiere un gasto mayor que cero.</p>}
      {detail.content}
    </section>
    <div className="grid gap-4 @[52rem]:grid-cols-[minmax(0,1fr)_20rem]">
      {(global || data.recent?.length > 0) && <>
        <OfferTrend daily={data.daily} asOf={asOf} />
        <RecentSales recent={global ? undefined : data.recent} />
      </>}
      <Breakdown items={items} offerId={offerId} asOf={asOf} onSelect={onSelect} />
    </div>
  </>;
}

export default function OfferBalance({ offers, offerId, onSelect }) {
  const { isAuthenticated } = useConvexAuth();
  const report = useAction(api.analytics.offerBalance);
  const [refresh, setRefresh] = useState(0);
  const [savedFor, setSavedFor] = useState(null);
  const [state, setState] = useState(null);
  const global = offerId === null;
  const selected = offers.find(offer => offer._id === offerId);
  const enabled = isAuthenticated && offers.length > 0 && (global || Boolean(selected));
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    setState(null);
    report({ offerId }).then(data => {
      if (active) setState({ offerId, data });
    }, error => {
      if (active) setState({ offerId, error: errorText(error, 'No se pudo calcular el balance.') });
    });
    return () => { active = false; };
  }, [enabled, report, offerId, refresh]);
  const loading = enabled && state?.offerId !== offerId;
  if (!isAuthenticated) return <PageSkeleton label="Conectando con las analíticas" />;
  if (!offers.length) return <EmptyState title="Todavía no hay ofertas" />;
  return <div className="@container space-y-5">
    <div className="flex flex-wrap items-end gap-2 @[20rem]:gap-3">
      {!global && <Field label="Oferta" className="min-w-0 grow basis-64 sm:max-w-md">{props =>
        <NativeSelect {...props} value={enabled ? offerId : ''} onChange={e => { setSavedFor(null); onSelect(e.target.value); }}>
          <option value="" disabled>Seleccioná una oferta</option>
          {offers.map(offer => <option key={offer._id} value={offer._id}>{offer.name}</option>)}
        </NativeSelect>}
      </Field>}
      <Button variant="outline" disabled={!enabled || loading} onClick={() => { setSavedFor(null); setRefresh(value => value + 1); }}>
        <RefreshCw aria-hidden="true" />{state?.error ? 'Volver a intentar' : 'Actualizar'}
      </Button>
      {selected && !loading && state?.data?.markets.length > 0 &&
        <OfferSpendDialog offer={selected} markets={state.data.markets} onSaved={() => { setSavedFor(offerId); setRefresh(value => value + 1); }} />}
      <p className="py-3 text-xs text-muted-foreground @[20rem]:text-sm sm:ml-auto">Todo el historial · USD</p>
    </div>
    {selected && savedFor === offerId && <p role="status" className="text-sm font-medium">Gastos guardados.</p>}
    {!enabled ? <EmptyState title="Elegí una oferta para ver su balance">
      <ChartColumn className="mx-auto size-9 text-chart-1" aria-hidden="true" />
      <p>Compará ingresos, gasto publicitario, ganancia y ROAS de todos sus mercados.</p>
    </EmptyState> : loading ? <PageSkeleton label="Calculando el balance histórico" />
      : state.error ? <ErrorAlert>{state.error}</ErrorAlert> : <Results data={state.data} offerId={offerId} offers={offers} onSelect={onSelect} />}
    {global && <LiveAnalytics />}
  </div>;
}
