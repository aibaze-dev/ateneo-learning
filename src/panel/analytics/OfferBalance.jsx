import { useEffect, useState } from 'react';
import { useAction, useConvexAuth } from 'convex/react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ChartColumn, ChevronDown, CircleAlert, Flag, Heart, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, ErrorAlert, Field, PageSkeleton } from '@/components/Field.jsx';
import { api } from '@/lib/api.js';
import { cn } from '@/lib/utils.js';
import { errorText, formatBalanceValue, formatDate, formatDay, formatRate, formatUsd, formatUsdSubtotal } from '@/lib/format.js';
import { STORE_SECTIONS, storeSectionPath } from '@/lib/panel-routes.js';
import { OfferTrend } from './OfferTrend.jsx';
import LiveAnalytics from './LiveAnalytics.jsx';
import RecentSales from '../sales/RecentSales.jsx';
import OfferSpendDialog from './OfferSpendDialog.jsx';
import { BalanceDetails, useOfferDetail } from './OfferDetail.jsx';
import { findLanguage } from '../../../shared/languages.js';
import { ratio } from '../../../shared/profitability.js';
import { MarketLabel } from '../PanelContext.jsx';
import { balanceWarnings } from '@/lib/ad-totals.js';
import { IMPORTED_SPEND_NOTE, pendingSpend } from '@/lib/ad-spend.js';
import business from '@/config/businessData.json';
import { dateKey, shiftDate } from '../../../shared/analytics.js';
import BalanceSummary from './BalanceSummary.jsx';
import PeriodButtons from './PeriodButtons.jsx';
import { AdNotice } from './PeriodProfit.jsx';

// The general balance covers the whole history or one business day.
const periods = [['all', 'Todo el historial', 'Historial'], ['today', 'Hoy'], ['yesterday', 'Ayer']];
function periodDay(period) {
  const today = dateKey(Date.now(), business.timeZone);
  return period === 'today' ? today : period === 'yesterday' ? shiftDate(today, -1) : undefined;
}

const metrics = [['profit', 'Ganancia'], ['roas', 'ROAS'], ['purchases', 'Ventas principales'], ['cpa', 'CPA']];
const revenueGoalCents = 5_000 * 100;
const PRE_ATENEO_OFFERS = 3;
const tallyLean = [.7, -.5, .4, -.7];

function TallyMarks({ count }) {
  const groups = Array.from({ length: Math.ceil(count / 5) }, (_, index) => Math.min(5, count - index * 5));
  return <span aria-hidden="true" className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-pink-700 dark:text-pink-300">
    {groups.map((size, index) => <svg key={index} viewBox={`0 0 ${Math.min(size, 4) * 6 + 2} 20`} className="h-6 w-auto"
      fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
      {tallyLean.slice(0, size).map((lean, stick) => <line key={stick} x1={stick * 6 + 4 + lean} y1="2.5" x2={stick * 6 + 4 - lean} y2="17.5" />)}
      {size === 5 && <line x1="1.5" y1="15.5" x2="24.5" y2="4.5" />}
    </svg>)}
  </span>;
}

function RevenueGoal({ total, offerCount }) {
  const { income, partialIncome } = total;
  const fraction = ratio(income, revenueGoalCents);
  const percent = formatRate(fraction);
  const progress = fraction == null ? null : Math.min(1, fraction) * 100;
  const goal = formatUsd(revenueGoalCents);
  const amounts = income == null ? `${formatUsdSubtotal(income)} · Meta ${goal}`
    : `${formatUsd(income)} de ${goal}${partialIncome ? ' · Parcial' : ''}`;
  return <div className="space-y-2 rounded-xl border bg-card p-3 tabular-nums @[36rem]:px-5 @[36rem]:py-4">
    <div className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 @[36rem]:grid-cols-[1fr_auto_auto]">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h3 id="revenue-goal" className="flex items-center gap-2 text-sm font-semibold">
          <Flag size={17} className="shrink-0 text-pink-700 dark:text-pink-300" aria-hidden="true" />Meta de facturación
        </h3>
        <span className="inline-flex items-center gap-1.5 rounded-full bg-pink-50 px-2 py-1 text-xs font-semibold text-pink-700 dark:bg-pink-400/10 dark:text-pink-300">
          <Heart size={14} className="revenue-goal-heart fill-current" aria-hidden="true" />¡Vamos, Melina!
        </span>
      </div>
      <span className="col-span-full row-start-2 text-xs text-foreground/80 @[36rem]:col-auto @[36rem]:row-auto @[36rem]:text-sm">{amounts}</span>
      <strong className="text-lg font-semibold text-pink-700 dark:text-pink-300 @[36rem]:text-xl">{percent}</strong>
    </div>
    {progress != null && <div role="progressbar" aria-labelledby="revenue-goal" aria-valuenow={progress} aria-valuetext={`${percent} · ${amounts}`}
      className="h-2.5 overflow-hidden rounded-full bg-pink-100 dark:bg-pink-400/20">
      <div className="h-full rounded-full bg-pink-600 dark:bg-pink-400" style={{ width: `${progress}%` }} />
    </div>}
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-sm">
      <span className="font-medium">Ofertas</span>
      <TallyMarks count={offerCount} />
      <strong className="text-lg leading-none font-semibold text-pink-700 dark:text-pink-300 @[36rem]:text-xl">{offerCount}</strong>
    </p>
  </div>;
}

function AmountBars({ row, max }) {
  return <div className="space-y-1.5">
    {[['income', 'Ingresos netos', 'bg-chart-1', row.partialIncome], ['spend', 'Gasto publicitario', 'bg-chart-4', row.partialSpend]].map(([key, label, color, partial]) =>
      <div key={label} className="flex items-center gap-3 text-xs">
        <span className="sr-only">{label} </span>
        <span aria-hidden="true" className="h-2 min-w-12 flex-1 overflow-hidden rounded-sm bg-muted">
          <span className={'block h-full rounded-sm ' + color} style={{ width: (row[key] ?? 0) / max * 100 + '%' }} />
        </span>
        <span className="min-w-24 text-right font-medium">{row[key] == null ? 'Pendiente' : formatBalanceValue(row, key)}{partial && row[key] != null && ' · Parcial'}</span>
      </div>)}
  </div>;
}

function BalanceRow({ offerId, asOf, day, row, max, onSelect }) {
  const { expanded, toggle, content } = useOfferDetail(offerId, asOf, row, day);
  const market = Boolean(row.storeId);
  const name = market ? findLanguage(row.language)?.name ?? row.language : row.name;
  const action = market ? 'Ver mercado' : 'Ver oferta';
  // In a day the spend is the imported one, so a market says why it is pending as its own
  // period report does.
  const warnings = market ? balanceWarnings(row, day ? pendingSpend(row) : undefined) : row.partialIncome || row.partialSpend ? ['Balance incompleto. Revisá sus mercados.'] : [];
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
        {formatBalanceValue(row, key)}
      </TableCell>)}
      <TableCell className="hidden py-1 text-right align-middle @[58rem]:table-cell">{link}</TableCell>
    </TableRow>
    {expanded && <TableRow className="block hover:bg-transparent @[58rem]:table-row">
      <TableCell colSpan={metrics.length + 3} className="block px-1 @[58rem]:table-cell @[58rem]:px-3">{content}</TableCell>
    </TableRow>}
  </>;
}

function Breakdown({ items, offerId, asOf, day, onSelect }) {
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
        {rows.map(row => <BalanceRow key={row.storeId ?? row.offerId} row={row} offerId={offerId ?? row.offerId} asOf={asOf} day={day} max={max} onSelect={onSelect} />)}
      </TableBody>
    </Table>
  </section>;
}

function Results({ data, offerId, offers, onSelect }) {
  const { total, asOf, rateDate, day, spendImport } = data;
  const global = offerId === null;
  const importPending = day && pendingSpend(spendImport);
  const names = new Map(offers.map(offer => [offer._id, offer.name]));
  const items = global ? data.offers.map(row => ({ ...row, name: names.get(row.offerId) ?? 'Oferta eliminada' })) : data.markets;
  if (!items.length) return <EmptyState title={global ? 'Todavía no hay mercados' : 'Esta oferta todavía no tiene mercados'} />;
  return <>
    <section className="space-y-3" aria-labelledby="offer-total">
      <div className="flex flex-wrap items-baseline justify-between gap-1">
        <h2 id="offer-total" className="text-lg font-semibold tracking-tight">Total de {global ? 'Ateneo' : 'la oferta'}</h2>
        <span className="text-xs text-muted-foreground">Actualizado {formatDate(asOf)}{spendImport?.syncedAt ? ` · Gasto de Meta importado ${formatDate(spendImport.syncedAt)}` : ''}</span>
      </div>
      {(total.partialIncome || total.partialSpend) && <p role="status" className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--order-pending)] px-3 text-sm">
        <CircleAlert className="mt-0.5 size-4 shrink-0 text-[var(--order-pending)]" aria-hidden="true" />
        <span className="py-2">Balance incompleto.</span>
        <a className="inline-flex min-h-11 items-center font-medium underline underline-offset-4" href="#balance-breakdown">Revisar {global ? 'ofertas' : 'mercados'}</a>
      </p>}
      {importPending && <AdNotice>{importPending}</AdNotice>}
      {/* The goal is measured against the whole history: a single day has none. */}
      {global && !day && <RevenueGoal total={total} offerCount={offers.length + PRE_ATENEO_OFFERS} />}
      <BalanceSummary row={total} />
      {day && <p className="text-xs leading-5 text-muted-foreground">{IMPORTED_SPEND_NOTE} El gasto cargado a mano no tiene fecha y no cuenta en un día.</p>}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <BalanceDetails offerId={offerId} asOf={asOf} row={total} rateDate={rateDate} day={day} />
      </div>
    </section>
    <div className={cn('grid gap-4', !day && '@[52rem]:grid-cols-[minmax(0,1fr)_20rem]')}>
      {(global || data.recent?.length > 0) && <>
        {/* One day is a single point of the daily chart. */}
        {!day && <OfferTrend daily={data.daily} asOf={asOf} />}
        <RecentSales recent={global ? undefined : data.recent} />
      </>}
      <Breakdown items={items} offerId={offerId} asOf={asOf} day={day} onSelect={onSelect} />
    </div>
  </>;
}

// `period`: 'all', 'today' or 'yesterday', shared by «Por oferta» and «Todo Ateneo».
export default function OfferBalance({ offers, offerId, onSelect, period, onPeriod }) {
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
    // The day is read when the balance is asked for: «Actualizar» after midnight moves on.
    const day = periodDay(period);
    report({ offerId, ...(day ? { day } : {}) }).then(data => {
      if (active) setState({ offerId, period, data });
    }, error => {
      if (active) setState({ offerId, period, error: errorText(error, 'No se pudo calcular el balance.') });
    });
    return () => { active = false; };
  }, [enabled, report, offerId, period, refresh]);
  const loading = enabled && (state?.offerId !== offerId || state.period !== period);
  const day = periodDay(period);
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
      {/* The spend typed by hand is a total of the whole history. */}
      {selected && !day && !loading && state?.data?.markets.length > 0 &&
        <OfferSpendDialog offer={selected} markets={state.data.markets} onSaved={() => { setSavedFor(offerId); setRefresh(value => value + 1); }} />}
      <PeriodButtons label="Período del balance" periods={periods} value={period} onChange={key => { setSavedFor(null); onPeriod(key); }} className="flex sm:ml-auto" />
    </div>
    <p className="text-xs leading-5 text-muted-foreground">{day ? `${formatDay(day)}, ${period === 'today' ? 'desde las 00:00' : 'el día completo'} · ${business.timeZone}` : 'Todo el historial'} · USD</p>
    {selected && savedFor === offerId && <p role="status" className="text-sm font-medium">Gastos guardados.</p>}
    {!enabled ? <EmptyState title="Elegí una oferta para ver su balance">
      <ChartColumn className="mx-auto size-9 text-chart-1" aria-hidden="true" />
      <p>Compará ingresos, gasto publicitario, ganancia y ROAS de todos sus mercados.</p>
    </EmptyState> : loading ? <PageSkeleton label={day ? 'Calculando el balance del día' : 'Calculando el balance histórico'} />
      : state.error ? <ErrorAlert>{state.error}</ErrorAlert> : <Results data={state.data} offerId={offerId} offers={offers} onSelect={onSelect} />}
    {global && <LiveAnalytics />}
  </div>;
}
