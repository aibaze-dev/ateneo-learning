import { Link } from 'react-router-dom';
import { useQuery } from 'convex/react';
import { api } from '@/lib/api.js';
import { FROM_APP_LABEL, formatPlatform, formatCountry, formatDate, formatUsd } from '@/lib/format.js';
import { STORE_SECTIONS, storeSectionPath } from '@/lib/panel-routes.js';
import { Receipt } from 'lucide-react';
import { PageSkeleton } from '@/components/Field.jsx';
import { MarketLabel } from '../PanelContext.jsx';

function SaleInfo({ sale }) {
  return <details className="w-full text-xs text-muted-foreground">
    <summary className="cursor-pointer py-2 font-medium">Ver detalle del pago</summary>
    {sale.buyer?.name && <p>{sale.buyer.name}</p>}
    {sale.buyer?.email && <p className="break-all">{sale.buyer.email}</p>}
    {sale.country && <span className="block">{formatCountry(sale.country)}</span>}
    <p className="mt-1 break-words">{sale.items.filter(item => item.role !== 'bonus').map(item => item.name).join(' · ')}</p>
  </details>;
}

// The offer already includes its latest payments. Only the global list needs a subscription.
export default function RecentSales({ recent }) {
  const live = useQuery(api.orders.recentSales, recent ? 'skip' : {});
  const sales = recent ?? live?.map(sale => ({ ...sale, usd: sale.amount, postPurchase: sale.isPostPurchase }));
  return <section className="dashboard-card order-last flex min-w-0 flex-col @[52rem]:order-none p-4 sm:p-5" aria-label="Últimas ventas">
    <h2 className="flex items-center gap-2 text-lg font-semibold"><Receipt size={18} aria-hidden="true" />Últimas ventas</h2>
    {sales === undefined ? <PageSkeleton label="Cargando las últimas ventas" />
      : !sales.length ? <p className="mt-4 text-sm text-muted-foreground">Todavía no hay ventas pagas.</p>
      : <ul className="mt-2 max-h-52 divide-y overflow-y-auto pr-1 text-sm @[52rem]:max-h-72" aria-label="Pagos netos más recientes" tabIndex={0}>
        {sales.map((sale, index) => <li key={sale._id ?? index} className="flex flex-wrap items-center justify-between gap-x-2 py-3">
          <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
            {recent ? <MarketLabel store={sale} /> : sale.storeName
              ? <Link to={storeSectionPath(sale.storeId, STORE_SECTIONS.orders)} className="font-medium underline underline-offset-4">{sale.storeName}</Link>
              : 'Mercado eliminado'}
            <p className="mt-0.5 text-xs text-muted-foreground">{formatDate(sale.paidAt)}</p>
            <p className="text-xs text-muted-foreground">{formatPlatform(sale)}</p>
          </div>
          <div className="text-right font-semibold tabular-nums">{sale.usd == null ? 'Falta valor en USD' : formatUsd(sale.usd)}
            {(sale.fromApp || sale.postPurchase) && <p className="text-xs font-medium text-muted-foreground">{sale.fromApp ? FROM_APP_LABEL : 'Postcompra'}</p>}
          </div>
          {!recent && <SaleInfo sale={sale} />}
        </li>)}
      </ul>}
  </section>;
}
