import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowDown, Scale } from 'lucide-react';
import { formatIncome, formatNumber, formatPeople, formatPercent, formatRate } from '@/lib/format.js';
import { STORE_SECTIONS, storeSectionPath } from '@/lib/panel-routes.js';
import { compareStores } from '@/lib/store-comparison.js';
import { findLanguage } from '../../../shared/languages.js';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const VISITS = 'var(--chart-2)', PURCHASES = 'var(--order-paid)';

// Only descending: the table is a ranking, so the store that leads the chosen measure goes first.
function SortHead({ id, sort, onSort, children }) {
  const active = sort === id;
  return <TableHead aria-sort={active ? 'descending' : 'none'} className="p-0 whitespace-normal sm:whitespace-nowrap">
    <button type="button" onClick={() => onSort(id)} aria-pressed={active}
      className={`flex min-h-11 w-full cursor-pointer items-center gap-1.5 px-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring ${active ? 'text-foreground' : ''}`}>
      {children}<span className="sr-only">{active ? ' (orden actual)' : ', ordenar de mayor a menor'}</span>
      <ArrowDown aria-hidden="true" className={`size-3.5 ${active ? '' : 'opacity-0'}`} />
    </button>
  </TableHead>;
}

// The number, its share of all stores and a bar scaled to the store that leads the column.
function Measure({ value, max, total, color, detail }) {
  return <TableCell className="min-w-[5.5rem] sm:min-w-40" title={detail}>
    <div className="flex flex-col sm:flex-row sm:items-baseline sm:justify-between sm:gap-3">
      <span className="text-base font-semibold tabular-nums">{formatNumber(value)}</span>
      {total > 0 && <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">{formatPercent(value / total)}<span className="hidden sm:inline"> del total</span></span>}
    </div>
    <span className="mt-1.5 block h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
      <span className="block h-full rounded-full" style={{ background: color, width: value > 0 ? Math.max(2, value / max * 100) + '%' : 0 }} />
    </span>
  </TableCell>;
}

export default function StoreComparison({ stores, data }) {
  const [sort, setSort] = useState('purchases');
  const [showIdle, setShowIdle] = useState(false);
  const rows = compareStores(stores, data.stores, sort);
  const active = rows.filter(row => row.views || row.purchases);
  const idle = rows.length - active.length;
  const shown = showIdle ? rows : active;
  const maxPeople = Math.max(1, ...rows.map(row => row.people));
  const maxPurchases = Math.max(1, ...rows.map(row => row.purchases));

  return <section className="dashboard-card p-5 sm:p-6" aria-labelledby="stores-heading">
    <div className="mb-4 flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
      <div className="space-y-1">
        <h2 id="stores-heading" className="flex items-center gap-2 text-lg font-semibold tracking-tight"><Scale size={19} aria-hidden="true" />Comparar mercados</h2>
        <p className="max-w-2xl text-sm leading-6 text-muted-foreground">Personas únicas y compras pagas de cada mercado en el período. Tocá el título de una columna para ordenar por ese dato.</p>
      </div>
      <p className="text-xs text-muted-foreground">{active.length} de {rows.length} {rows.length === 1 ? 'mercado' : 'mercados'} con actividad</p>
    </div>
    <Table aria-labelledby="stores-heading">
      <TableHeader><TableRow className="hover:bg-transparent">
        <TableHead>Mercado</TableHead>
        <SortHead id="people" sort={sort} onSort={setSort}><i aria-hidden="true" className="size-2 rounded-full" style={{ background: VISITS }} />Personas</SortHead>
        <SortHead id="purchases" sort={sort} onSort={setSort}><i aria-hidden="true" className="size-2 rounded-full" style={{ background: PURCHASES }} />Compras pagas</SortHead>
        <SortHead id="conversion" sort={sort} onSort={setSort}>Conversión</SortHead>
        <TableHead className="text-right">Ingresos netos</TableHead>
      </TableRow></TableHeader>
      <TableBody>{shown.map(({ store, people, landingPeople, checkoutPeople, purchases, checkoutPurchases, revenue, partialIncome, missingLanding, missingCheckout, conversion }) => {
        const flag = findLanguage(store.language)?.flag;
        return <TableRow key={store._id}>
          <TableHead scope="row" className="h-auto min-w-28 py-3 align-top sm:min-w-44 text-sm whitespace-normal text-foreground">
            <Link to={storeSectionPath(store._id, STORE_SECTIONS.analytics)} className="font-medium underline underline-offset-4">{store.name}</Link>
            {(flag || store.subdomain) && <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{flag && <span aria-hidden="true" className="me-1.5">{flag}</span>}{store.subdomain}</span>}
          </TableHead>
          <Measure value={people} max={maxPeople} total={data.total.uniques} color={VISITS}
            detail={`Landing y quiz: ${formatPeople(landingPeople, missingLanding)} · Checkout: ${formatPeople(checkoutPeople, missingCheckout)}`} />
          <Measure value={purchases} max={maxPurchases} total={data.total.purchases} color={PURCHASES}
            detail={`Principales: ${formatNumber(checkoutPurchases)} · Post-compra: ${formatNumber(purchases - checkoutPurchases)}`} />
          <TableCell className="text-base font-semibold tabular-nums"
            title={`Compras principales (${formatNumber(checkoutPurchases)}) ÷ personas que vieron la landing (${formatPeople(landingPeople, missingLanding)})`}>
            {conversion == null ? <span className="font-normal text-muted-foreground">—</span> : formatRate(conversion)}
          </TableCell>
          <TableCell className="text-right whitespace-nowrap tabular-nums">{purchases
            ? formatIncome({ revenue, partialIncome })
            : <span className="text-muted-foreground">Sin ventas</span>}</TableCell>
        </TableRow>;
      })}</TableBody>
    </Table>
    {idle > 0 && <Button variant="ghost" className="mt-2 h-11 px-3 text-xs" aria-expanded={showIdle} onClick={() => setShowIdle(value => !value)}>
      {showIdle ? 'Ocultar' : 'Mostrar'} {idle} {idle === 1 ? 'mercado' : 'mercados'} sin actividad
    </Button>}
    <p className="mt-4 border-t pt-3 text-xs leading-5 text-muted-foreground">Cada barra compara el mercado con el que más tuvo en esa columna, y el porcentaje es su parte del total de todos los mercados. Las personas son únicas por mercado entre landing, quiz y checkout: quien entra a dos mercados cuenta en los dos. Las compras incluyen las ofertas post-compra. La conversión divide las compras principales por las personas que vieron la landing, y queda en «—» si nadie la vio. Los ingresos netos en USD se agrupan por fecha de pago.</p>
  </section>;
}
