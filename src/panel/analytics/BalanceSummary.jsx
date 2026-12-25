import { Banknote, Megaphone, ShoppingBag, Target, Wallet } from 'lucide-react';
import { cn } from '@/lib/utils.js';
import { formatBalanceValue } from '@/lib/format.js';
import { balanceWarnings } from '@/lib/ad-totals.js';

// `pending`: for an imported spend, why it is pending or null (balanceWarnings).
export default function BalanceSummary({ row, market = false, pending }) {
  const cards = [
    ['income', 'Ingresos netos', Banknote, 'text-chart-1', 'Ticket medio', 'ticket', row.partialIncome],
    ['spend', 'Gasto publicitario', Megaphone, 'text-chart-4', market ? 'Clics' : 'CPA', market ? 'clicks' : 'cpa', row.partialSpend],
    ['profit', market ? 'Balance' : 'Ganancia', Wallet, row.profit < 0 ? 'text-destructive' : 'text-chart-1', 'Margen', 'margin'],
    ['roas', 'ROAS', Target, 'text-chart-2', 'Ventas principales', 'purchases'],
  ];
  if (market) cards.push(['cpa', 'CPA', ShoppingBag, 'text-chart-1', 'CPA máximo', 'ticket']);
  return <>
    <dl className={cn('grid grid-cols-2 gap-2 tabular-nums @[48rem]:gap-4', market ? '@[44rem]:grid-cols-5' : '@[48rem]:grid-cols-4')}>
      {cards.map(([key, label, Icon, tone, caption, secondary, partial]) => {
        const highlight = key === 'profit' && row.profit != null;
        const background = row.profit < 0 ? 'border-destructive/30 bg-destructive/5' : 'border-chart-1/30 bg-chart-1/10';
        return <div key={key} className={cn(
          'min-w-0 rounded-xl border p-3',
          market ? '@[52rem]:p-4' : '@[36rem]:p-5',
          market && key === 'profit' && 'col-span-2 row-start-1 @[44rem]:col-span-1 @[44rem]:row-auto',
          highlight ? background : 'bg-card',
        )}>
          <dt className={cn('flex min-h-7 items-center gap-2 text-xs font-medium', market ? '@[56rem]:text-sm' : '@[36rem]:text-sm')}>
            <Icon size={17} className={'hidden shrink-0 @[22rem]:block ' + tone} aria-hidden="true" />{label}
          </dt>
          <dd className={cn(
            'my-2 text-sm font-semibold tracking-tight [overflow-wrap:anywhere] @[19rem]:text-base',
            market ? '@[21rem]:text-lg @[44rem]:text-base @[52rem]:text-xl @[65rem]:text-2xl' : '@[21rem]:text-lg @[36rem]:text-xl @[58rem]:text-2xl',
            highlight && tone,
          )}>
            {formatBalanceValue(row, key)}
            {partial && row[key] != null && <span className="ml-1 inline-block text-xs font-medium">Parcial</span>}
          </dd>
          <dd className="flex flex-wrap items-baseline gap-x-1 text-xs leading-5 [overflow-wrap:anywhere]">
            <span className="text-foreground/75">{caption}</span> <strong className="font-semibold">{formatBalanceValue(row, secondary)}</strong>
          </dd>
        </div>;
      })}
    </dl>
    {market && balanceWarnings(row, pending).map(message => <p key={message} className="text-sm text-muted-foreground">{message}</p>)}
    {row.spend === 0 && !row.partialSpend && <p className="text-sm text-muted-foreground">El ROAS requiere un gasto mayor que cero.</p>}
    {market && !row.purchases && <p className="text-sm text-muted-foreground">El CPA aparece con la primera compra principal pagada.</p>}
  </>;
}
