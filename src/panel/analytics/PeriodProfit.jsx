import { CircleAlert, RefreshCw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { ErrorAlert } from '@/components/Field.jsx';
import { accountNotices, noCampaignsNote, pendingSpend, periodBalance } from '@/lib/ad-spend.js';
import { formatClock, formatDate } from '@/lib/format.js';
import { globalMetaAdsPath } from '@/lib/panel-routes.js';
import BalanceSummary from './BalanceSummary.jsx';

export function AdNotice({ children }) {
  return <p role="status" className="flex items-start gap-2 rounded-lg border border-[var(--order-pending)] px-3 py-2 text-sm leading-5">
    <CircleAlert className="mt-0.5 size-4 shrink-0 text-[var(--order-pending)]" aria-hidden="true" /><span className="min-w-0 [overflow-wrap:anywhere]">{children}</span>
  </p>;
}

// The balance of the selected period, with the spend imported from Meta: the same cards as the
// historical balance of the market. `ads` comes with the report (analytics.ts adsResult),
// `accounts` from ad_spend:status and `sync` is { run, busy, error } of the on-demand import.
// `hourly`: the period is read by the hour. `rolling`: it is the last hours up to now, which
// open at a clock hour, so the header says which one.
export default function PeriodProfit({ ads, hourly, rolling, accounts, sync }) {
  const { profit } = ads;
  const pending = pendingSpend(profit);
  return <section aria-labelledby="period-profit" className="space-y-3">
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="min-w-0">
        <h2 id="period-profit" className="text-xl font-semibold tracking-tight">Rentabilidad del período</h2>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {rolling && `Desde las ${formatClock(profit.from)} · `}USD{ads.syncedAt ? ` · Gasto de Meta importado ${formatDate(ads.syncedAt)}` : ''}
        </p>
      </div>
      {sync && <Button variant="outline" disabled={sync.busy} onClick={sync.run}><RefreshCw aria-hidden="true" />{sync.busy ? 'Sincronizando…' : 'Sincronizar ahora'}</Button>}
    </header>
    <ErrorAlert>{sync?.error}</ErrorAlert>
    <BalanceSummary row={periodBalance(profit)} market pending={pending} />
    {accountNotices(accounts, { market: true }).map(notice => <AdNotice key={notice.accountId}>
      {notice.text}{notice.action && <> <Link className="font-medium underline underline-offset-4" to={globalMetaAdsPath}>Resolver en Meta Ads</Link></>}
    </AdNotice>)}
    <p className="text-xs leading-5 text-muted-foreground">{ads.noCampaigns
      ? `Las ventas están al momento. ${noCampaignsNote()}.`
      : <>Las ventas están al momento y el gasto es el de la última importación de Meta: si el período llega hasta ahora, lo gastado después todavía no figura.{hourly && ' En ventanas cortas es orientativo: una venta puede venir de un anuncio pagado antes.'}</>}</p>
  </section>;
}
