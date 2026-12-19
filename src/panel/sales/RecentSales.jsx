import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from 'convex/react';
import { Receipt } from 'lucide-react';
import { api } from '@/lib/api.js';
import { formatCountry, formatDate, formatUsd } from '@/lib/format.js';
import { STORE_SECTIONS, storeSectionPath } from '@/lib/panel-routes.js';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { PageSkeleton } from '@/components/Field.jsx';

const COLLAPSED = 8;

// The latest paid sales of every store. It does not depend on the period of the report
// and the query is live, so a new sale shows up without reloading.
export default function RecentSales() {
  const sales = useQuery(api.orders.recentSales, {});
  const [expanded, setExpanded] = useState(false);
  const shown = expanded ? sales : sales?.slice(0, COLLAPSED);

  return <section className="dashboard-card p-5 sm:p-6" aria-labelledby="recent-sales-heading">
    <div className="space-y-1">
      <h2 id="recent-sales-heading" className="flex items-center gap-2 text-lg font-semibold tracking-tight"><Receipt size={19} aria-hidden="true" />Últimas ventas</h2>
      <p className="max-w-2xl text-sm leading-6 text-muted-foreground">Los últimos pagos confirmados en todos tus mercados, del más reciente al más antiguo. Se actualiza sola cuando entra una venta.</p>
    </div>
    {sales === undefined ? <div className="pt-4"><PageSkeleton label="Cargando las últimas ventas" /></div>
      : sales.length === 0 ? <p className="mt-4 rounded-xl border border-dashed p-5 text-sm leading-6 text-muted-foreground">Todavía no hay ventas pagas. Cuando Stripe confirme un pago en cualquiera de tus mercados, va a aparecer acá.</p>
        : <>
          <div className="mt-4">
            <Table aria-labelledby="recent-sales-heading">
              <TableHeader><TableRow className="hover:bg-transparent">
                <TableHead>Pago</TableHead><TableHead>Mercado</TableHead>
                <TableHead className="hidden md:table-cell">Comprador</TableHead>
                <TableHead className="hidden lg:table-cell">Productos</TableHead>
                <TableHead className="text-right">Neto en USD</TableHead>
              </TableRow></TableHeader>
              <TableBody>{shown.map(sale => <TableRow key={sale._id}>
                <TableCell className="text-muted-foreground sm:whitespace-nowrap">{formatDate(sale.paidAt)}</TableCell>
                <TableCell className="min-w-28 sm:min-w-40">
                  {sale.storeName
                    ? <Link to={storeSectionPath(sale.storeId, STORE_SECTIONS.orders)} className="font-medium underline underline-offset-4">{sale.storeName}</Link>
                    : <span className="text-muted-foreground">Mercado eliminado</span>}
                  {sale.isPostPurchase && <span className="mt-0.5 block text-xs text-muted-foreground">Oferta post-compra</span>}
                </TableCell>
                <TableCell className="hidden min-w-40 md:table-cell">{sale.buyer?.email
                  ? <>{sale.buyer.name && <span className="block">{sale.buyer.name}</span>}<span className="block text-xs break-all text-muted-foreground">{sale.buyer.email}</span></>
                  : <span className="text-muted-foreground">Sin datos</span>}
                  {sale.country && <span className="block text-xs text-muted-foreground">{formatCountry(sale.country)}</span>}</TableCell>
                <TableCell className="hidden min-w-48 text-muted-foreground lg:table-cell">{sale.items.filter(item => item.role !== 'bonus').map(item => item.name).join(' · ') || '—'}</TableCell>
                <TableCell className="text-right font-semibold whitespace-nowrap tabular-nums">{sale.amount == null ? 'Falta valor en USD' : formatUsd(sale.amount)}</TableCell>
              </TableRow>)}</TableBody>
            </Table>
          </div>
          {sales.length > COLLAPSED && <Button variant="ghost" className="mt-2 h-11 px-3 text-xs" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>
            {expanded ? `Mostrar solo las últimas ${COLLAPSED}` : `Mostrar las últimas ${sales.length}`}
          </Button>}
        </>}
  </section>;
}
