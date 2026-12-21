import { useId, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { ArrowRight, CheckCircle2, ChevronUp, CircleAlert, ExternalLink, LoaderCircle, Mail, MessageCircle, PanelRight, RotateCcw, Send, ShoppingBag, UserRound } from 'lucide-react';
import { api } from '@/lib/api.js';
import { errorText, formatDate, formatMoney } from '@/lib/format.js';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { EmptyState, ErrorAlert, PageSkeleton } from '@/components/Field.jsx';
import SupportDeliveries from './SupportDeliveries.jsx';
import OrderStatusBadge from '@/components/OrderStatusBadge.jsx';
import { STORE_SECTIONS, storeSectionPath } from '@/lib/panel-routes.js';
import { usePanelContext } from '../PanelContext.jsx';
import { REPLY_MAX } from '../../../shared/limits.js';

const FILTERS = [
  { id: 'open', label: 'Abiertas' },
  { id: 'closed', label: 'Resueltas' },
  { id: 'all', label: 'Todas' },
];
const EMPTY = {
  open: ['No hay consultas abiertas', 'Cuando un comprador escriba desde el link de soporte del email o de la página de gracias, su mensaje aparece acá.'],
  closed: ['Todavía no resolviste consultas', 'Las consultas que marques como resueltas quedan guardadas en esta pestaña.'],
  all: ['Todavía no hay consultas', 'El link de soporte va en el email de compra y al final de la página de gracias.'],
};

export const countLabel = (value, limit) => value > limit ? `${limit}+` : String(value);

const SEND_ERRORS = {
  not_configured: 'El envío de emails no está configurado.',
  validation_error: 'El proveedor rechazó el email: revisá la dirección del comprador.',
};

// Each conversation is a chat with the buyer: answers written here appear at once on their
// /soporte page and are also emailed (Resend) when it is configured. The link to the admin's
// own email app stays as an alternative. The buyer's address was typed in a public form, so it
// is never trusted for anything else.
function replyLink(email, subject) {
  return `mailto:${email}${subject ? `?subject=${encodeURIComponent(subject)}` : ''}`;
}

// Messages shown at first in each conversation; older ones open on demand.
const VISIBLE = 4;

// One message of the conversation: the buyer on the left, the store (you) on the right.
function Message({ from, author, createdAt, text, children }) {
  const store = from === 'store';
  return <li className={cn('flex flex-col gap-1', store ? 'items-end pl-8 sm:pl-16' : 'items-start pr-8 sm:pr-16')}>
    <span className="max-w-full px-1 text-xs wrap-anywhere text-muted-foreground">{author} · {formatDate(createdAt)}</span>
    <p className={cn('max-w-full rounded-2xl px-4 py-2.5 text-[15px] leading-6 break-words whitespace-pre-wrap',
      store ? 'rounded-br-md bg-primary text-primary-foreground' : 'rounded-bl-md border bg-muted/60')}>{text}</p>
    {children}
  </li>;
}

// The state of an answer's email, under the bubble. It is in the buyer's chat in every case.
function EmailState({ reply, emails, onRetry }) {
  const chatOnly = reply.status === 'skipped' && reply.error === 'not_configured';
  const failed = reply.status === 'failed' || (reply.status === 'skipped' && !chatOnly);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function retry() {
    setBusy(true); setError('');
    try { await onRetry(reply._id); }
    catch (failure) { setError(errorText(failure, 'No se pudo reenviar el email.')); }
    finally { setBusy(false); }
  }
  const retryButton = label => <button type="button" className="inline-flex min-h-11 items-center gap-1 font-medium text-primary underline underline-offset-4 disabled:opacity-50" onClick={retry} disabled={busy}>
    {busy && <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />}{label}</button>;
  return <div className="flex flex-wrap items-center justify-end gap-x-2 gap-y-1 px-1 text-right text-xs text-muted-foreground">
    {reply.status === 'sent' && <span className="inline-flex items-center gap-1"><CheckCircle2 className="size-3.5" aria-hidden="true" />Enviada también por email</span>}
    {reply.status === 'pending' && <span className="inline-flex items-center gap-1"><LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />{reply.error ? 'Reintentando el email' : 'Enviando el email'}</span>}
    {chatOnly && <><span className="inline-flex items-center gap-1"><MessageCircle className="size-3.5" aria-hidden="true" />Solo en el chat</span>{emails && retryButton('Enviar por email')}</>}
    {failed && <span className="flex flex-wrap items-center justify-end gap-x-2 text-destructive" role="alert">
      <span className="inline-flex items-start gap-1"><CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />{SEND_ERRORS[reply.error] || 'El email no salió; la respuesta sí está en su chat.'}</span>
      {emails && retryButton('Reintentar el email')}</span>}
    {error && <span className="text-destructive" role="alert">{error}</span>}
  </div>;
}

// The reply form of one conversation. `onSend` resolves once the answer is saved.
function Composer({ email, open, emails, onSend, onCancel }) {
  const id = useId();
  const [message, setMessage] = useState('');
  // In a chat the conversation usually goes on after an answer, so it stays open unless asked.
  const [close, setClose] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const text = message.trim();
  async function submit(event) {
    event.preventDefault();
    if (busy || !text) return;
    setBusy(true); setError('');
    try { await onSend({ message: text, close: open && close }); }
    catch (failure) { setError(errorText(failure, 'No se pudo enviar la respuesta.')); setBusy(false); }
  }
  const onKeyDown = event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) submit(event); };
  return <form className="space-y-3 rounded-xl border bg-background p-4" onSubmit={submit}>
    <div className="space-y-2">
      <Label className="wrap-anywhere" htmlFor={id}>Tu respuesta para {email}</Label>
      <Textarea id={id} autoFocus rows={4} maxLength={REPLY_MAX} value={message} onChange={event => setMessage(event.target.value)} onKeyDown={onKeyDown} disabled={busy}
        placeholder="Escribí la respuesta. Aparece al instante en su chat de soporte." aria-describedby={`${id}-hint`} />
      <p id={`${id}-hint`} className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-xs leading-5 text-muted-foreground">
        <span>{emails
          ? 'También le llega por email, en el idioma del mercado, con un botón a este chat.'
          : 'El envío por email no está configurado: solo aparece en su chat de soporte.'} Ctrl o ⌘ + Enter para enviar.</span>
        <span className="tabular-nums">{text.length} / {REPLY_MAX}</span>
      </p>
    </div>
    {open && <label className="flex min-h-11 items-center gap-3 text-sm"><input type="checkbox" className="size-5 accent-primary" checked={close} onChange={event => setClose(event.target.checked)} disabled={busy} />{emails ? 'Marcar como resuelta cuando se envíe el email' : 'Marcar como resuelta al enviar'}</label>}
    <ErrorAlert>{error}</ErrorAlert>
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={busy || !text} aria-busy={busy}>{busy ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Send aria-hidden="true" />}Enviar respuesta</Button>
      <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>Cancelar</Button>
    </div>
  </form>;
}

function Request({ request, ordersPath, canReply, initiallyVisible }) {
  const [showDeliveries, setShowDeliveries] = useState(initiallyVisible);
  const sidebarId = useId();
  const setStatus = useMutation(api.contactRequests.setStatus);
  const sendReply = useMutation(api.contactRequests.reply);
  const retryEmail = useMutation(api.contactRequests.retryEmail);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [writing, setWriting] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const open = request.status === 'open';
  const replies = request.replies ?? [];
  const sending = replies.some(reply => reply.status === 'pending');
  const waiting = open && request.lastFrom === 'buyer';
  const messages = [{ _id: request._id, from: 'buyer', createdAt: request.createdAt, message: request.message }, ...replies];
  const hidden = expanded ? 0 : Math.max(0, messages.length - VISIBLE);
  async function toggle() {
    setBusy(true); setError('');
    try { await setStatus({ id: request._id, status: open ? 'closed' : 'open' }); }
    catch (failure) { setError(errorText(failure, 'No se pudo actualizar la consulta.')); }
    finally { setBusy(false); }
  }
  return <li className={cn('@container rounded-xl border bg-card p-5 sm:p-6', !open && 'bg-muted/40', waiting && 'border-l-4 border-l-primary')}>
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="flex min-w-0 items-center gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-primary/10 font-semibold text-primary uppercase" aria-hidden="true">{request.email.charAt(0)}</span>
        <div className="min-w-0 space-y-1">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-semibold break-all">{request.email}</span>
            {request.order ? <Badge variant="secondary"><UserRound aria-hidden="true" />Cliente</Badge> : <Badge variant="outline">Sin pedido vinculado</Badge>}
          </p>
          <p className="text-xs text-muted-foreground">Último mensaje {formatDate(request.lastAt ?? request.createdAt)}{!open && request.closedAt && ` · Resuelta el ${formatDate(request.closedAt)}`}</p>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {waiting && <Badge>Esperando tu respuesta</Badge>}
        {open ? !waiting && <Badge variant="secondary">Abierta</Badge> : <Badge variant="outline"><CheckCircle2 aria-hidden="true" />Resuelta</Badge>}
        <Button variant={showDeliveries ? 'secondary' : 'outline'} aria-expanded={showDeliveries}
          aria-controls={showDeliveries ? sidebarId : undefined} onClick={() => setShowDeliveries(value => !value)}>
          <PanelRight aria-hidden="true" />Entregables<span className="sr-only"> de {request.email}</span>
        </Button>
      </div>
    </div>

    <div className={cn('mt-4 grid grid-cols-1 items-start gap-4', showDeliveries && '@min-[42rem]:grid-cols-[minmax(0,1fr)_min(38%,20rem)] @min-[42rem]:grid-rows-[auto_1fr] @min-[42rem]:gap-x-5')}>
      <div className="min-w-0">
        {request.order && <div className="mb-4 rounded-lg bg-muted/60 px-4 py-3 text-sm">
          <p className="flex items-start gap-3"><ShoppingBag className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
            <span className="min-w-0 wrap-anywhere">{request.order.buyerName && <strong className="font-medium">{request.order.buyerName} · </strong>}{request.order.items.join(', ')} · {formatMoney(request.order.total, request.order.currency)} · {formatDate(request.order.createdAt)}</span></p>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 pl-7"><OrderStatusBadge status={request.order.status} />
            <Link className="inline-flex min-h-11 items-center gap-1 text-xs font-medium text-primary underline-offset-4 hover:underline" to={ordersPath}>Ver en cobros<ArrowRight className="size-3.5" aria-hidden="true" /></Link></div>
        </div>}

        <div className="rounded-xl bg-muted/30 p-3 sm:p-4">
          {hidden > 0 && <button type="button" className="mx-auto mb-2 flex min-h-11 items-center gap-1 text-sm font-medium text-primary underline-offset-4 hover:underline" onClick={() => { setShowDeliveries(true); setExpanded(true); }}>
            <ChevronUp className="size-4" aria-hidden="true" />Ver {hidden} {hidden === 1 ? 'mensaje anterior' : 'mensajes anteriores'}</button>}
          <ul className="space-y-3" aria-label={`Conversación con ${request.email}`}>
            {messages.slice(hidden).map(item => item.from === 'buyer'
              ? <Message key={item._id} from="buyer" author={request.email} createdAt={item.createdAt} text={item.message} />
              : <Message key={item._id} from="store" author={`Vos (${item.authorEmail || 'equipo'})`} createdAt={item.createdAt} text={item.message}>
                <EmailState reply={item} emails={canReply} onRetry={id => retryEmail({ id })} />
              </Message>)}
          </ul>
        </div>
      </div>
      {showDeliveries && <SupportDeliveries id={sidebarId} request={request} />}
      <div className="min-w-0 space-y-4">
        {writing && <Composer email={request.email} open={open} emails={canReply} onCancel={() => setWriting(false)}
          onSend={async fields => { await sendReply({ id: request._id, ...fields }); setWriting(false); }} />}

        <ErrorAlert>{error}</ErrorAlert>
        <div className="flex flex-wrap gap-2">
          {!writing && <Button onClick={() => { setShowDeliveries(true); setWriting(true); }} disabled={sending}><Send aria-hidden="true" />Responder</Button>}
          <Button variant="outline" onClick={toggle} disabled={busy} aria-busy={busy}>
            {busy ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : open ? <CheckCircle2 aria-hidden="true" /> : <RotateCcw aria-hidden="true" />}
            {open ? 'Marcar como resuelta' : 'Reabrir'}
          </Button>
          <Button asChild variant="ghost"><a href={replyLink(request.email, request.replySubject)}><Mail aria-hidden="true" />Abrir en mi correo<ExternalLink aria-hidden="true" /></a></Button>
        </div>
      </div>
    </div>
  </li>;
}

// "Soporte" in the panel: messages from the store's public support form.
export default function SupportInboxPage() {
  const { store } = usePanelContext();
  const [filter, setFilter] = useState('open');
  const requests = useQuery(api.contactRequests.list, store ? { storeId: store._id, status: filter } : 'skip');
  const counts = useQuery(api.contactRequests.counts, store ? { storeId: store._id } : 'skip');
  const canReply = useQuery(api.contactRequests.canReply, store ? {} : 'skip');
  return <SupportInbox storeName={store?.name || ''} requests={requests} counts={counts} canReply={canReply} filter={filter} onFilter={setFilter} ordersPath={store ? storeSectionPath(store._id, STORE_SECTIONS.orders) : ''} />;
}

// The inbox itself: `requests` undefined while loading. `canReply` is false when the server
// cannot send emails; answering then opens the admin's own email app.
export function SupportInbox({ storeName, requests, counts, canReply, filter, onFilter, ordersPath }) {
  const total = counts ? { open: counts.open, closed: counts.closed, all: counts.open + counts.closed } : null;
  const [emptyTitle, emptyText] = EMPTY[filter];
  return <div className="space-y-6">
    <div className="space-y-1">
      <h1 className="text-3xl font-semibold tracking-tight">Soporte</h1>
      <p className="text-sm leading-6 text-muted-foreground">Las respuestas aparecen en el chat de soporte de {storeName || 'este mercado'}. El email lo escribe quien consulta. Confirmá su identidad por correo antes de reenviar accesos.</p>
      {canReply === false && <p className="text-sm leading-6 text-muted-foreground">El envío de emails no está configurado (<code>RESEND_API_KEY</code> y <code>EMAIL_FROM</code> en Convex): tus respuestas solo aparecen en el chat de la página de soporte, que el comprador ve si vuelve desde el mismo navegador.</p>}
    </div>

    <div className="flex flex-wrap gap-2" role="group" aria-label="Filtrar consultas">
      {FILTERS.map(({ id, label }) => <Button key={id} variant={filter === id ? 'default' : 'outline'} aria-pressed={filter === id} onClick={() => onFilter(id)}>
        {label}{total && <span className={cn('rounded-full px-2 text-xs', filter === id ? 'bg-primary-foreground/20' : 'bg-muted')}>{countLabel(total[id], counts.limit)}</span>}
      </Button>)}
    </div>

    {requests === undefined && <PageSkeleton label="Cargando consultas" />}
    {requests?.length === 0 && <EmptyState title={emptyTitle}><p>{emptyText}</p></EmptyState>}
    {requests?.length > 0 && <ul className="space-y-4">{requests.map((request, index) => <Request key={request._id} initiallyVisible={index === 0} request={request} ordersPath={ordersPath} canReply={Boolean(canReply)} />)}</ul>}
  </div>;
}
