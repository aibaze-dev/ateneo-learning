import { useMemo } from 'react';
import { useQueries } from 'convex/react';
import { ArrowUpRight, FileText, Link2, LoaderCircle } from 'lucide-react';
import CopyLinkButton from '@/components/CopyLinkButton.jsx';
import { ErrorAlert } from '@/components/Field.jsx';
import { Badge } from '@/components/ui/badge';
import { api } from '@/lib/api.js';
import { PRODUCT_ROLE } from '../products/product-roles.js';
import { safeUrl } from '../products/deliverable-preview.js';
import { isDownloadable } from '../../../shared/download.js';

function DeliveryLink({ link }) {
  const url = safeUrl(link.url);
  const label = link.title || link.productName;
  const Icon = isDownloadable(link) ? FileText : Link2;
  if (!url) return <li className="py-2 text-sm text-muted-foreground">{label} · Enlace no disponible</li>;
  return <li className="flex flex-wrap items-center gap-x-1">
    <a href={url} target="_blank" rel="noopener noreferrer"
      className="flex min-h-11 min-w-0 flex-1 items-center gap-2 py-2 text-sm font-medium text-foreground underline decoration-muted-foreground/60 underline-offset-4 hover:decoration-current">
      <Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />
      <span className="min-w-0">{label}<span className="sr-only"> (abre en otra pestaña)</span></span>
      <ArrowUpRight className="size-4 shrink-0" aria-hidden="true" />
    </a>
    <CopyLinkButton compact value={url} label={label} />
  </li>;
}

export default function SupportDeliveries({ id, request }) {
  const queries = useMemo(() => ({ links: { query: api.contactRequests.deliveries, args: { id: request._id } } }), [request._id]);
  const { links } = useQueries(queries);
  const groups = new Map();
  for (const link of Array.isArray(links) ? links : []) {
    const key = `${link.role}:${link.productName}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(link);
  }
  return <aside id={id} aria-label={`Entregables de ${request.email}`}
    className="min-w-0 rounded-xl border bg-card wrap-anywhere @min-[42rem]:sticky @min-[42rem]:top-24 @min-[42rem]:col-start-2 @min-[42rem]:row-span-2 @min-[42rem]:row-start-1">
    <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
      <h2 className="font-semibold">Entregables</h2>
      {Array.isArray(links) && <Badge variant="secondary">{links.length}</Badge>}
    </div>
    <div className="max-h-[40dvh] divide-y overflow-y-auto px-4 text-sm @min-[42rem]:max-h-[min(30rem,60dvh)]">
      {links === undefined && <p role="status" className="flex items-center gap-2 py-4"><LoaderCircle className="size-4 animate-spin" aria-hidden="true" />Cargando entregables…</p>}
      {links instanceof Error && <ErrorAlert>No pudimos cargar los enlaces. Cerrá y volvé a abrir los entregables.</ErrorAlert>}
      {links?.length === 0 && <p className="py-4 text-muted-foreground">No hay entregables de compras pagadas con este email en este mercado.</p>}
      {[...groups].map(([key, items]) => <section key={key} className="pt-3 pb-1">
        <h3 className="text-sm font-semibold">{items[0].productName}</h3>
        <p className="text-xs text-muted-foreground">{PRODUCT_ROLE[items[0].role]?.short}</p>
        <ul>{items.map(link => <DeliveryLink key={JSON.stringify([link.title, link.url])} link={link} />)}</ul>
      </section>)}
    </div>
  </aside>;
}
