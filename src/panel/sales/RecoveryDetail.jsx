import { PaymentActivity } from './PaymentActivity.jsx';
import { useRef, useState } from 'react';
import { useQuery } from 'convex/react';
import { Dialog as DialogPrimitive } from 'radix-ui';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { api } from '@/lib/api.js';
import { formatDate, formatMoney, formatNumber, formatUsd, formatUsdSubtotal } from '@/lib/format.js';
import { useInternalThemeClass } from '@/components/InternalTheme.jsx';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { EmptyState, PageSkeleton } from '@/components/Field.jsx';
import OrderStatusBadge from '@/components/OrderStatusBadge.jsx';
import ErrorBoundary from '@/components/ErrorBoundary.jsx';
import { emailStep, ATTRIBUTION_WINDOW_MS } from '../../../shared/email-calendar.js';
import { DAY_MS } from '../../../shared/analytics.js';
import { PRODUCT_ROLE } from '../products/product-roles.js';
import { campaignLabel, FLOW_NAMES } from './recovery-status.js';
import { EmailTimeline } from './EmailTimeline.jsx';

const DESTINATIONS = { checkout: 'Checkout', offer: 'Oferta con descuento', post: 'Post-compra' };
const STAGES = { offer: 'Precio inicial', downsell: 'Precio de la ruleta', final: 'Precio final' };
const MILESTONES = { postViewedAt: 'Vio la oferta', postSpunAt: 'Giró la ruleta', postPaymentStartedAt: 'Inició el pago', postFinalAt: 'Desbloqueó el precio final' };
export const CREDIT_LABELS = { attributed: 'Atribuidos', assisted: 'Asistidos' };
export const CREDIT_DAYS = ATTRIBUTION_WINDOW_MS / DAY_MS;

export function Paginated({ items, children, pageSize = 20 }) {
  const [page, setPage] = useState(0);
  const start = page * pageSize;
  const top = useRef(null);
  function changePage(next) {
    setPage(next);
    top.current.focus();
    top.current.scrollIntoView({ block: 'start' });
  }
  return <>
    <div ref={top} tabIndex={-1} className="scroll-mt-24">
      {children(items.slice(start, start + pageSize))}
    </div>
    {items.length > pageSize && <div className="flex items-center justify-between gap-2 border-t p-3 text-xs">
      <Button size="icon" variant="outline" disabled={!page} onClick={() => changePage(page - 1)} aria-label="Página anterior"><ChevronLeft aria-hidden="true" /></Button>
      <span role="status">{formatNumber(start + 1)}–{formatNumber(Math.min(items.length, start + pageSize))} de {formatNumber(items.length)}</span>
      <Button size="icon" variant="outline" disabled={start + pageSize >= items.length} onClick={() => changePage(page + 1)} aria-label="Página siguiente"><ChevronRight aria-hidden="true" /></Button>
    </div>}
  </>;
}

function DetailDialog({ trigger, title, subtitle, children }) {
  const theme = useInternalThemeClass();
  const heading = useRef(null);
  return <Dialog>
    <DialogPrimitive.Trigger asChild>{trigger}</DialogPrimitive.Trigger>
    <DialogContent onOpenAutoFocus={event => { event.preventDefault(); heading.current.focus(); }} className={`${theme} workspace-theme max-w-2xl grid-cols-1 gap-4 p-4 text-sm leading-6 [overflow-wrap:anywhere] sm:p-6`}>
      <div className="pr-10">
        <DialogTitle ref={heading} tabIndex={-1} className="text-xl">{title}</DialogTitle>
        <DialogDescription className="text-sm">{subtitle}</DialogDescription>
      </div>
      {children}
    </DialogContent>
  </Dialog>;
}

function Payments({ payments, flow }) {
  return <Paginated items={payments}>{page => <ul className="divide-y rounded-xl border bg-card">
    {page.map(p => <li key={p.id} className="space-y-1 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 font-semibold">
        <span>{p.kind === 'attributed' ? 'Atribuido' : 'Asistido'} · {emailStep(flow, p.step).label}</span>
        <span>{p.usd === null ? 'Sin equivalente en USD' : formatUsd(p.usd) + ' netos'}</span>
      </div>
      {p.market?.label && <p className="text-xs font-medium text-muted-foreground">{p.market.label}</p>}
      <p>{p.name && p.name + ' · '}{p.key}</p>
      <p>Cobro de {formatMoney(p.amount, p.currency)} · {formatDate(p.at)}</p>
      {p.loss > 0 && <p>Disputa perdida por {formatMoney(p.loss, p.currency)}</p>}
      {p.refunded > 0 && <p>Reembolso {p.refunded === p.amount ? 'total' : 'parcial'} de {formatMoney(p.refunded, p.currency)}</p>}
      <p className="text-xs leading-5 text-muted-foreground">
        {p.sentAt != null && <>Envío del {formatDate(p.sentAt)} · </>}
        {p.kind === 'attributed' ? `Último clic válido del ${formatDate(p.creditAt)}` : 'Último envío sin clic atribuible'}
      </p>
      <p className="text-xs text-muted-foreground">Pedido {p.purchaseId}</p>
    </li>)}
  </ul>}</Paginated>;
}

export function creditAmount(amount, payments) {
  const partial = payments.some(p => p.usd == null);
  return formatUsdSubtotal(partial && payments.every(p => p.usd == null) ? null : amount, partial);
}

export function Revenue({ stats, kind, flow }) {
  const payments = stats.payments.filter(p => p.kind === kind);
  const amount = creditAmount(stats[kind], payments);
  if (!payments.length) return amount;
  const title = CREDIT_LABELS[kind] + ' · ' + (stats.label ?? FLOW_NAMES[flow]);
  return <DetailDialog title={title}
    trigger={<button type="button" className="min-h-11 max-w-full text-inherit underline decoration-muted-foreground/60 underline-offset-4 hover:decoration-current" aria-label={`Ver cobros · ${title} · ${amount}`}>{amount}</button>}
    subtitle={`${amount} · ${kind === 'attributed' ? 'Último clic' : 'Último envío sin clic atribuible'} en los ${CREDIT_DAYS} días previos al pago.`}>
    <Payments payments={payments} flow={flow} />
  </DetailDialog>;
}

function PostActivity({ order }) {
  const offer = order.postOffer;
  return <div className="space-y-2 border-t pt-3">
    <h4 className="font-semibold">Oferta adicional</h4>
    {offer && <p>{offer.name} · {STAGES[offer.stage]} vigente en el mercado · {formatMoney(offer.price, offer.currency)}</p>}
    <dl className="text-xs leading-5 text-muted-foreground">
      {Object.entries(MILESTONES).map(([field, title]) => <div key={field} className="flex flex-wrap justify-between gap-x-3">
        <dt>{title}</dt><dd>{order[field] == null ? 'Sin registro' : formatDate(order[field])}</dd>
      </div>)}
    </dl>
    {order.postAttemptStatus && <p>Último intento de pago <OrderStatusBadge status={order.postAttemptStatus} /></p>}
  </div>;
}

function Sequence({ orderId, flow, market }) {
  // Operational states are current even for an older sales period.
  const [now] = useState(Date.now);
  const order = useQuery(api.recovery.detail, { orderId, flow, storeId: market.storeId });
  if (order === undefined) return <PageSkeleton label="Cargando secuencia" />;
  if (!order) return <EmptyState title="Esta secuencia ya no está disponible" />;
  const campaign = campaignLabel(order.attribution);
  return <section className="space-y-3 rounded-xl border bg-card p-4">
    {market.label && <p className="text-xs font-medium text-muted-foreground">{market.label}</p>}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h3 className="font-semibold">{flow === 'post' ? 'Compra principal' : 'Carrito original'}</h3>
      <OrderStatusBadge status={order.status} />
    </div>
    <ul>{order.items.map((item, index) => <li key={index} className="flex flex-wrap justify-between gap-x-2">
      <span>{item.name} <span className="text-xs text-muted-foreground">· {PRODUCT_ROLE[item.role]?.short}</span></span>
      {item.price > 0 && <span>{formatMoney(item.price, order.currency)}</span>}
    </li>)}</ul>
    <p className="font-medium">Total {formatMoney(order.total, order.currency)}</p>
    {campaign && <p className="text-xs text-muted-foreground">Campaña · {campaign}</p>}
    {flow === 'cart' && <PaymentActivity order={order} />}
    {flow === 'post' && <PostActivity order={order} />}
    <div className="border-t pt-3">
      <h4 className="font-semibold">Secuencia del {formatDate(order.startedAt)}</h4>
      {order.bought && <p className="text-xs text-muted-foreground">Ya compró {flow === 'post' ? 'el adicional' : 'la oferta'}.</p>}
      <EmailTimeline sequence={order} now={now} />
    </div>
  </section>;
}

export function PersonDetail({ row, flow, children, nextId = row.pending[0]?.orderId }) {
  const orders = nextId ? [...row.orders].sort((a, b) => Number(b.orderId === nextId) - Number(a.orderId === nextId)) : row.orders;
  return <DetailDialog trigger={children} title={row.name || row.key} subtitle={[row.name && row.key, FLOW_NAMES[flow]].filter(Boolean).join(' · ')}>
    {row.payments.length > 0 && <section className="space-y-2">
      <h3 className="text-base font-semibold">Cobros vinculados del período</h3>
      <Payments payments={row.payments} flow={flow} />
    </section>}
    {row.clicks.length > 0 && <section>
      <h3 className="text-base font-semibold">Clics del período</h3>
      <ol>{row.clicks.map((click, index) => <li key={index}>{click.market?.label && click.market.label + ' · '}{formatDate(click.at)} · {emailStep(flow, click.step).label} → {DESTINATIONS[click.destination]}</li>)}</ol>
    </section>}
    <p className="text-xs leading-5 text-muted-foreground">Cada secuencia muestra todos sus pasos, incluso los de otras fechas.</p>
    {orders.map(({ orderId, market }) => <ErrorBoundary key={orderId}>
      <Sequence orderId={orderId} market={market} flow={flow} />
    </ErrorBoundary>)}
  </DetailDialog>;
}
