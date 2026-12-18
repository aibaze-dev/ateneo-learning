import { useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '@/lib/api.js';
import { EMAIL_ERRORS, EMAIL_LABELS, formatCountry, formatDate, formatMoney } from '@/lib/format.js';
import OrderStatusBadge from '@/components/OrderStatusBadge.jsx';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, PageSkeleton } from '@/components/Field.jsx';
import { usePanelContext } from '../PanelContext.jsx';
import { EMAIL_STATES, emailState } from './recovery-status.js';
import { PRODUCT_ROLE } from '../products/product-roles.js';

const STATUS_FILTERS = { paid: 'Pagadas', pending: 'Pendientes', refunded: 'Reembolsadas', all: 'Todas' };
const REVIEW_REASONS = { cart: ' por una selección de productos distinta a la registrada', amount: ' y no coincide con la orden', duplicate: ' por una oferta post-compra que ya estaba pagada', late: ' por una orden vencida o rechazada' };

// Campaign and ad of the link that brought the buyer, when the order has them.
const campaignLabel = attribution => attribution ? [attribution.campaign || attribution.campaignId, attribution.content || attribution.adId].filter(Boolean).join(' › ') || attribution.source || '' : '';

// The two emails to who did not take the post-purchase offer (convex/post_purchase_emails.ts).
const POST_EMAIL_NAMES = ['a las 24 h', 'a las 48 h'];
function PostEmails({ data }) {
  const [now] = useState(() => Date.now());
  return <ul className="mt-2 space-y-0.5 text-xs text-muted-foreground" aria-label="Emails de la oferta post-compra">{data.emails.map((email, index) => {
    const { id, detail } = emailState(email, data, now);
    return <li key={index}>Post-compra {POST_EMAIL_NAMES[index]}: {EMAIL_STATES[id].label.toLowerCase()}{detail && ` (${detail})`}</li>;
  })}</ul>;
}

export default function OrdersPage() {
  const { store } = usePanelContext();
  const [status, setStatus] = useState('paid');
  const orders = useQuery(api.orders.list, store ? { storeId: store._id } : 'skip');
  const visibleOrders = status === 'all' ? orders : orders?.filter(order => order.status === status);
  return <div className="space-y-6">
    <div className="space-y-1">
      <h1 className="text-3xl font-semibold tracking-tight">Cobros y entregas</h1>
      <p className="text-sm leading-6 text-muted-foreground">Las últimas 100 compras de {store?.name || 'este mercado'}, con el estado que confirmó Stripe y los entregables de cada una.</p>
    </div>

    <div className="segmented" role="group" aria-label="Filtrar compras por estado">
      {Object.entries(STATUS_FILTERS).map(([value, label]) =>
        <button type="button" key={value} aria-pressed={status === value} className={status === value ? 'is-active' : ''} onClick={() => setStatus(value)}>{label}</button>
      )}
    </div>
    {orders === undefined && <PageSkeleton label="Cargando cobros" />}
    {orders?.length === 0 && <EmptyState title="Todavía no hay compras">
      <p>Cuando alguien inicie un pago desde una landing publicada, va a aparecer acá con su estado.</p>
    </EmptyState>}
    {orders?.length > 0 && visibleOrders.length === 0 && <EmptyState title={`No hay compras ${STATUS_FILTERS[status].toLowerCase()} entre las últimas 100`}>
      <p>Elegí otro estado o seleccioná «Todas» para ver las compras recientes.</p>
    </EmptyState>}
    {visibleOrders?.length > 0 && <div className="rounded-xl border bg-card">
      <Table>
        <TableHeader><TableRow><TableHead>Fecha</TableHead><TableHead>Mercado</TableHead><TableHead>Comprador</TableHead><TableHead>Detalle</TableHead><TableHead>Total</TableHead><TableHead>Estado</TableHead></TableRow></TableHeader>
        <TableBody>{visibleOrders.map(order => <TableRow key={order._id}>
          <TableCell className="whitespace-nowrap">{formatDate(order.createdAt)}</TableCell>
          <TableCell className="min-w-40">{order.storeName || '—'}{order.isPostPurchase && <span className="block text-xs text-muted-foreground">Oferta post-compra</span>}{order.downsell && <span className="block text-xs text-muted-foreground">{order.finalDownsell ? 'Con último descuento' : 'Con descuento de downsell'}</span>}{campaignLabel(order.attribution) && <span className="block text-xs break-words text-muted-foreground">Campaña: {campaignLabel(order.attribution)}</span>}</TableCell>
          <TableCell className="min-w-44">{order.buyer?.email
            ? <>{order.buyer.name && <span className="block">{order.buyer.name}</span>}<span className="block text-xs break-all text-muted-foreground">{order.buyer.email}</span></>
            : <span className="text-muted-foreground">Sin datos todavía</span>}
            {order.country && <span className="block text-xs text-muted-foreground">{formatCountry(order.country)}</span>}
            {order.email && <span className="mt-1 block text-xs text-muted-foreground">{order.status === 'needs_review' ? 'Aviso a administradores' : EMAIL_LABELS[order.email.status]}{order.email.status !== 'sent' && order.email.status !== 'pending' && EMAIL_ERRORS[order.email.error] ? `: ${EMAIL_ERRORS[order.email.error]}` : ''}</span>}
            {order.postEmails && <PostEmails data={order.postEmails} />}</TableCell>
          <TableCell className="min-w-64">
            <ul className="space-y-1">{order.items.map((item, index) => <li key={index}>{item.name} <span className="text-xs text-muted-foreground">· {PRODUCT_ROLE[item.role]?.short}{item.price > 0 && ` · ${formatMoney(item.price, order.currency)}`}</span></li>)}</ul>
            {order.deliveries.length > 0 && <details className="mt-2">
              <summary className="flex min-h-11 cursor-pointer items-center text-xs font-medium text-primary">Ver {order.deliveries.length === 1 ? '1 entregable' : `${order.deliveries.length} entregables`}</summary>
              <ul className="space-y-1 pb-1 text-xs">{order.deliveries.map((link, index) => <li key={index}>{link.productName} · <a className="break-all underline underline-offset-4" href={link.url} target="_blank" rel="noreferrer">{link.title}</a></li>)}</ul>
            </details>}
          </TableCell>
          <TableCell className="font-medium whitespace-nowrap">{formatMoney(order.total, order.currency)}</TableCell>
          <TableCell className="min-w-32"><OrderStatusBadge status={order.status} />
            {order.status === 'needs_review' && order.charged && <p className="mt-2 text-xs leading-5 text-muted-foreground">Stripe cobró {formatMoney(order.charged.amount, order.charged.currency)}{REVIEW_REASONS[order.reviewReason] ?? ''}. Revisá el pago {order.stripePaymentIntentId} en Stripe: reembolsalo o entregá a mano.</p>}</TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </div>}
  </div>;
}
