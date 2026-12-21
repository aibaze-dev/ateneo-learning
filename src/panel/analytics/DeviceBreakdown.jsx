import { useId, useState } from 'react';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { NativeSelect } from '@/components/ui/native-select';
import { formatNumber, formatPercent, platformLabels } from '@/lib/format.js';

const dimensions = { devices: 'Dispositivo', systems: 'Sistema', browsers: 'Navegador' };

function Count({ value, total, color }) {
  return <TableCell className="text-right tabular-nums">
    <span className="font-semibold">{formatNumber(value)}</span>
    {total > 0 && <div className="mt-1 flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
      <span aria-hidden="true" className="h-1.5 w-10 overflow-hidden rounded-full bg-muted"><span className="block h-full rounded-lg" style={{ width: `${value / total * 100}%`, backgroundColor: color }} /></span>
      <span className="text-xs text-muted-foreground">{formatPercent(value / total)}</span>
    </div>}
  </TableCell>;
}

export default function DeviceBreakdown({ data, aggregate = false }) {
  const heading = useId();
  const [group, setGroup] = useState('systems');
  const dimension = data[group] ? group : 'devices';
  const labels = platformLabels[dimension];
  const rows = Object.entries(data[dimension]).filter(([, row]) => row.views || row.purchases);
  const sum = field => rows.reduce((n, [, row]) => n + row[field], 0);
  const people = sum('people');
  const purchases = sum('checkoutPurchases');
  const partial = data.missingLanding || data.missingCheckout || data.total?.unknownIpViews > 0;
  return <section className={aggregate ? 'min-w-0 border-t pt-4' : 'dashboard-card min-w-0 p-3 sm:p-5'} aria-labelledby={heading}>
    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
      <h2 id={heading} className="text-lg font-semibold tracking-tight">Personas y compras</h2>
      <div className="w-40 max-w-full">
        <NativeSelect aria-label="Agrupar personas y compras por" value={dimension} onChange={event => setGroup(event.target.value)}>
          {Object.entries(dimensions).map(([key, label]) => data[key] && <option key={key} value={key}>{label}</option>)}
        </NativeSelect>
      </div>
    </div>
    {rows.length ? <>
      <Table aria-labelledby={heading} className="max-sm:text-xs max-sm:[&_td]:px-1 max-sm:[&_th]:px-1">
        <TableHeader><TableRow>
          <TableHead>{dimensions[dimension]}</TableHead>
          <TableHead className="text-right">Personas</TableHead>
          <TableHead className="text-right whitespace-normal">Compras principales</TableHead>
        </TableRow></TableHeader>
        <TableBody>{rows.map(([key, row]) => <TableRow key={key}>
          <TableHead scope="row" className="whitespace-normal text-foreground">{labels[key] ?? 'Sin identificar'}</TableHead>
          <Count value={row.people} total={people} color="var(--chart-2)" />
          <Count value={row.checkoutPurchases} total={purchases} color="var(--order-paid)" />
        </TableRow>)}</TableBody>
      </Table>
      <div className="mt-3 space-y-1 border-t pt-3 text-xs leading-5 text-muted-foreground">
        {!purchases && <p>Sin ventas principales en este período.</p>}
        <p>Cada persona cuenta en su primera visita por mercado. Cada venta cuenta donde se abrió el pedido. El porcentaje de ventas excluye las postcompras.</p>
        {partial && <p>Conteo parcial de personas. Faltan datos de algunas visitas.</p>}
      </div>
    </> : <p className="text-sm text-muted-foreground">Sin visitas ni compras en este período.</p>}
  </section>;
}
