import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatNumber, formatPercent } from '@/lib/format.js';

const labels = { mobile: 'Celular', desktop: 'Computadora', tablet: 'Tablet', unknown: 'Sin identificar' };

function Count({ value, total, color }) {
  return <TableCell className="text-right tabular-nums">
    <span className="font-semibold">{formatNumber(value)}</span>
    {total > 0 && <div className="mt-1 flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
      <span aria-hidden="true" className="h-1.5 w-10 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-full" style={{ width: `${value / total * 100}%`, backgroundColor: color }} /></span>
      <span className="text-xs text-muted-foreground">{formatPercent(value / total)}</span>
    </div>}
  </TableCell>;
}

export default function DeviceBreakdown({ devices, total }) {
  return <section className="dashboard-card p-5 sm:p-6" aria-labelledby="devices-heading">
    <h2 id="devices-heading" className="mb-3 text-lg font-semibold tracking-tight">Personas y compras por dispositivo</h2>
    {total.views || total.purchases ? <Table aria-labelledby="devices-heading">
      <TableHeader><TableRow>
        <TableHead>Dispositivo</TableHead>
        <TableHead className="text-right">Personas</TableHead>
        <TableHead className="whitespace-normal text-right">Compras pagas</TableHead>
      </TableRow></TableHeader>
      <TableBody>{Object.entries(labels).map(([key, label]) => {
        const { views, people, purchases } = devices[key];
        if (key === 'unknown' && !views && !purchases) return null;
        return <TableRow key={key}>
          <TableHead scope="row" className="whitespace-normal text-sm text-foreground">{label}</TableHead>
          <Count value={people} total={total.uniques} color="var(--chart-2)" />
          <Count value={purchases} total={total.purchases} color="var(--order-paid)" />
        </TableRow>;
      })}</TableBody>
    </Table> : <p className="text-sm text-muted-foreground">Sin visitas ni compras en este período.</p>}
    {total.uniques > 0 && <p className="mt-3 border-t pt-3 text-xs leading-5 text-muted-foreground">Cada persona cuenta una sola vez, en el dispositivo de su primera visita del período.</p>}
  </section>;
}
