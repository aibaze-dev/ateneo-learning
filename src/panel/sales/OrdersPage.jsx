import { PaymentActivity, hasPaymentActivity } from './PaymentActivity.jsx';
import { useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '@/lib/api.js';
import { landingUrls } from '@/lib/site.js';
import { purchasePagePath } from '@/storefront/store-paths.js';
import { EMAIL_ERRORS, EMAIL_LABELS, FROM_APP_LABEL, formatPlatform, formatCountry, formatDate, formatMoney } from '@/lib/format.js';
import OrderStatusBadge from '@/components/OrderStatusBadge.jsx';
import CopyLinkButton from '@/components/CopyLinkButton.jsx';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState, PageSkeleton } from '@/components/Field.jsx';
import { usePanelContext } from '../PanelContext.jsx';
import { campaignLabel } from './recovery-status.js';
import { EmailTimeline } from './EmailTimeline.jsx';
import { Redelivery } from './Redelivery.jsx';
import { PRODUCT_ROLE } from '../products/product-roles.js';

const STATUS_FILTERS = { paid: 'Pagadas', pending: 'Pendientes', activity: 'Con actividad de pago', refunded: 'Reembolsadas', lost: 'Disputas perdidas', all: 'Todas' };
const REVIEW_REASONS = { cart: ' por una selección de productos distinta a la registrada', amount: ' y no coincide con la orden', duplicate: ' por una oferta post-compra que ya estaba pagada', late: ' por una orden vencida o rechazada' };
// A purchase from the app is not an attempt of the post-purchase offer: its duplicate is of a product.
const APP_DUPLICATE = ' por un producto que este comprador ya tenía o ya había pagado';
const reviewReason = order => (order.fromApp && order.reviewReason === 'duplicate' ? APP_DUPLICATE : REVIEW_REASONS[order.reviewReason] ?? '');

// What the copy button puts on the clipboard: one line per deliverable, «product -> link». A product
// with several deliverables adds the title of each one, so the lines can be told apart.
function deliveryLines(deliveries) {
  const repeated = name => deliveries.filter(link => link.productName === name).length > 1;
  return deliveries.map(link =>
    `${link.productName}${repeated(link.productName) && link.title ? ` · ${link.title}` : ''} -> ${link.url}`).join('\n');
}

export default function OrdersPage({ orderId } = {}) {
  const { store } = usePanelContext();
  const [now] = useState(() => Date.now());
  const [status, setStatus] = useState('paid');
  const orders = useQuery(api.orders.list, store ? { storeId: store._id, ...(orderId ? { orderId } : {}) } : 'skip');
  const visibleOrders = orderId || status === 'all' ? orders : orders?.filter(status === 'activity' ? hasPaymentActivity : order => order.status === status);
  return <div className="space-y-6">
    <div className="space-y-1">
      <h1 className="text-3xl font-semibold tracking-tight">Cobros y entregas</h1>
      {orderId ? <a className="text-sm text-primary" href="?">Ver todos los pedidos</a> :
      <p className="text-sm leading-6 text-muted-foreground">Últimos 100 pedidos de {store?.name || 'este mercado'}. La actividad incluye los pedidos vencidos. Los datos incompletos son validaciones normales del formulario.</p>}
    </div>

    {!orderId && <div className="segmented" role="group" aria-label="Filtrar pedidos">
      {Object.entries(STATUS_FILTERS).map(([value, label]) =>
        <button type="button" key={value} aria-pressed={status === value} className={status === value ? 'is-active' : ''} onClick={() => setStatus(value)}>{label}</button>
      )}
    </div>}
    {orders === undefined && <PageSkeleton label="Cargando cobros" />}
    {orders?.length === 0 && <EmptyState title="Todavía no hay compras">
      <p>Cuando alguien inicie un pago desde una landing publicada, va a aparecer acá con su estado.</p>
    </EmptyState>}
    {orders?.length > 0 && visibleOrders.length === 0 && <EmptyState title={`No hay compras ${STATUS_FILTERS[status].toLowerCase()} entre las últimas 100`}>
      <p>Elegí otro estado o seleccioná «Todas» para ver las compras recientes.</p>
    </EmptyState>}
    {visibleOrders?.length > 0 && <div className="rounded-xl border bg-card">
      <Table className="max-md:block">
        <TableHeader className="max-md:sr-only"><TableRow><TableHead>Pedido</TableHead><TableHead>Cobro</TableHead><TableHead>Actividad de pago</TableHead><TableHead>Comprador</TableHead><TableHead>Detalle</TableHead></TableRow></TableHeader>
        <TableBody className="max-md:block">{visibleOrders.map(order => <TableRow key={order._id} className="max-md:grid max-md:p-2">
          <TableCell className="min-w-44"><p className="mb-1 font-medium">{formatDate(order.createdAt)}</p>
            {order.storeName || '—'}{(order.fromApp || order.isPostPurchase) && <span className="block text-xs text-muted-foreground">{order.fromApp ? FROM_APP_LABEL : 'Oferta post-compra'}</span>}{order.downsell && <span className="block text-xs text-muted-foreground">{order.finalDownsell ? 'Con último descuento' : 'Con descuento de downsell'}</span>}{campaignLabel(order.attribution) && <span className="block text-xs break-words text-muted-foreground">Campaña: {campaignLabel(order.attribution)}</span>}</TableCell>
          <TableCell className="min-w-32 space-y-2"><p className="font-semibold">{formatMoney(order.total, order.currency)}</p>
            <OrderStatusBadge status={order.status} />
            {order.refundedAmount > 0 && <p className="text-xs">Devuelto · {formatMoney(order.refundedAmount, order.charged?.currency ?? order.currency)}</p>}
            {order.disputeLoss > 0 && <p className="text-xs">Pérdida por disputa · {formatMoney(order.disputeLoss, order.currency)}</p>}
            {order.status === 'needs_review' && order.charged && <p className="mt-2 text-xs leading-5 text-muted-foreground">Stripe cobró {formatMoney(order.charged.amount, order.charged.currency)}{reviewReason(order)}. Revisá el pago {order.stripePaymentIntentId} en Stripe: reembolsalo o entregá a mano.</p>}</TableCell>
          <TableCell className="min-w-56 md:w-1/4">
            <p className="mb-2 text-xs font-medium text-muted-foreground md:hidden">Actividad de pago</p>
            <PaymentActivity order={order} />
          </TableCell>
          <TableCell className="min-w-44">{order.buyer?.email
            ? <>{order.buyer.name && <span className="block">{order.buyer.name}</span>}<span className="block text-xs break-all text-muted-foreground">{order.buyer.email}</span></>
            : <span className="text-muted-foreground">Sin datos todavía</span>}
            {order.country && <span className="block text-xs text-muted-foreground">{formatCountry(order.country)}</span>}
            <span className="block text-xs text-muted-foreground">{formatPlatform(order)}</span>
            {order.email && <span className="mt-1 block text-xs text-muted-foreground">{order.status === 'needs_review' ? 'Aviso a administradores' : EMAIL_LABELS[order.email.status]}{order.email.status !== 'sent' && order.email.status !== 'pending' && EMAIL_ERRORS[order.email.error] ? `: ${EMAIL_ERRORS[order.email.error]}` : ''}</span>}
            {order.postEmails && <details className="mt-1">
              <summary className="min-h-11 cursor-pointer py-3 text-xs font-medium">Emails de post-compra</summary>
              <EmailTimeline sequence={order.postEmails} now={now} />
            </details>}</TableCell>
          <TableCell className="min-w-44">
            <ul className="space-y-1">{order.items.map((item, index) => <li key={index}>{item.name} <span className="text-xs text-muted-foreground">· {PRODUCT_ROLE[item.role]?.short}{item.price > 0 && ` · ${formatMoney(item.price, order.currency)}`}</span></li>)}</ul>
            {order.deliveries.length > 0 && <div className="mt-2 flex flex-wrap items-start gap-x-1">
              <details className="min-w-0 flex-1">
                <summary className="flex min-h-11 cursor-pointer items-center text-xs font-medium text-primary">Ver {order.deliveries.length === 1 ? '1 entregable' : `${order.deliveries.length} entregables`}</summary>
                <ul className="space-y-1 pb-1 text-xs">{order.deliveries.map((link, index) => <li key={index}>{link.productName} · <a className="break-all underline underline-offset-4" href={link.url} target="_blank" rel="noreferrer">{link.title}</a></li>)}</ul>
              </details>
              <CopyLinkButton compact many value={deliveryLines(order.deliveries)} label={`los entregables del pedido del ${formatDate(order.createdAt)}`} />
            </div>}
            {order.status === 'paid' && order.buyer?.email && order.deliveries.length > 0 && <Redelivery order={order} />}
            {/* Where the buyer sees and downloads everything. Unlike an email's link, it does not say the visit came from one. */}
            {order.purchaseSessionId && store?.subdomain && <div><CopyLinkButton text="Copiar su página de compra" value={`${landingUrls(store.subdomain).path}/${purchasePagePath(order.purchaseSessionId)}`} /></div>}
          </TableCell>
        </TableRow>)}</TableBody>
      </Table>
    </div>}
  </div>;
}
