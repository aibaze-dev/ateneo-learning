import { useId } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ShoppingCart } from 'lucide-react';
import { STORE_SECTIONS, storeSectionPath } from '@/lib/panel-routes.js';
import { formatDate, formatMoney } from '@/lib/format.js';
import OrderStatusBadge from '@/components/OrderStatusBadge.jsx';
import { PageSkeleton } from '@/components/Field.jsx';

// The latest orders of a market, whatever their status. `orders` is what orders.list answers:
// undefined while it loads.
export default function RecentActivity({ storeId, orders }) {
  const heading = useId();
  return <section className="dashboard-card min-w-0 p-5 sm:p-6" aria-labelledby={heading}>
    <div className="flex items-center justify-between gap-3">
      <h2 id={heading} className="text-base font-semibold">Actividad reciente</h2>
      <Link to={storeSectionPath(storeId, STORE_SECTIONS.orders)} className="inline-flex min-h-11 items-center gap-1 text-xs font-medium text-primary">Ver todo<ArrowRight className="size-3.5" aria-hidden="true" /></Link>
    </div>
    {orders === undefined ? <div className="pt-4"><PageSkeleton label="Cargando actividad" /></div> : orders.length === 0 ? <div className="flex min-h-52 flex-col items-center justify-center gap-3 text-center">
      <span className="dashboard-icon"><ShoppingCart aria-hidden="true" /></span>
      <p className="text-sm font-medium">Todavía no hay compras</p>
      <p className="max-w-52 text-xs leading-6 text-muted-foreground">Las compras de este mercado aparecerán acá.</p>
    </div> : <ul className="mt-4 space-y-3">{orders.slice(0, 5).map(order => <li key={order._id} className="order-status dashboard-order space-y-3" data-order-status={order.status}>
      <div className="flex items-start justify-between gap-3"><p className="min-w-0 truncate text-sm font-medium">{order.buyer?.name || order.buyer?.email || 'Compra iniciada'}</p><span className="shrink-0 text-sm font-semibold">{formatMoney(order.total, order.currency)}</span></div>
      <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{formatDate(order.createdAt)}</span><OrderStatusBadge status={order.status} /></div>
    </li>)}</ul>}
  </section>;
}
