import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from 'convex/react';
import { ArrowRight, BookOpen, Check, CircleCheck, CircleDashed, Copy, ExternalLink, Gift, Globe, Link2, ListChecks, ShoppingCart, Sparkles, Tag } from 'lucide-react';
import { MarketLabel } from './StoreWorkspace.jsx';
import { api } from '@/lib/api.js';
import { landingUrls } from '@/lib/site.js';
import { offerPath, offersPath, storePath } from '@/lib/panel-routes.js';
import { formatDate, formatMoney } from '@/lib/format.js';
import { Button } from '@/components/ui/button';
import OrderStatusBadge from '@/components/OrderStatusBadge.jsx';
import { Badge } from '@/components/ui/badge';
import { EmptyState, PageSkeleton } from '@/components/Field.jsx';
import StoreOfferSummary, { LandingContentSummary } from './StoreOfferSummary.jsx';
import { useStoreWorkspace } from './StoreWorkspace.jsx';
import { pixelIds } from '../../shared/pixels.js';

// `enabled`: what the link leads to is live. Without an address there is no link to share yet.
export function ShareLink({ label, url, icon: Icon, enabled: live }) {
  const enabled = live && Boolean(url);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true); setError('');
    } catch {
      setError('No se pudo copiar. Seleccioná y copiá el link de arriba.');
    }
  }
  return <div className="dashboard-share-row">
    <span className="dashboard-icon"><Icon aria-hidden="true" /></span>
    <div className="min-w-0 flex-1 space-y-1">
      <p className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">{label}</p>
      <p className="select-all text-sm leading-6 font-medium break-all sm:text-base">{url || 'Definí el subdominio de la tienda en Configuración para generar este link.'}</p>
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    </div>
    <div className="flex shrink-0 gap-2">
      <Button variant="outline" onClick={copy} disabled={!enabled} aria-label={`Copiar link de ${label.toLowerCase()}`}>
        {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}<span aria-live="polite">{copied ? 'Copiado' : 'Copiar'}</span>
      </Button>
      {enabled
        ? <Button asChild><a href={url} target="_blank" rel="noreferrer" aria-label={`Abrir ${label.toLowerCase()}`}><ExternalLink aria-hidden="true" />Abrir</a></Button>
        : <Button disabled><ExternalLink aria-hidden="true" />Abrir</Button>}
    </div>
  </div>;
}

// `store` carries what it sells (`offer`, from the offer and this store's prices) once it has a
// main product with a price; until then `problems` says what is missing.
export function StoreDashboardView({ store, summary, landing, custom = null, quiz, orders, products }) {
  const basePath = storePath(store._id);
  const address = store.subdomain;
  const publicUrl = address ? landingUrls(address).path : '';
  const active = store.status === 'active';
  const published = Boolean(landing?.published);
  const customPublished = Boolean(custom?.customPublicationId);
  const quizPublished = Boolean(quiz?.publicationId);
  // The store sells through its landing, its custom landing, its quiz or a checkout opened on its own.
  const selling = published || customPublished || quizPublished || Boolean(store.directCheckout && (landing || quiz));
  // Without an address nobody reaches the store, and one that still lacks something (a price,
  // a file) is not public, whatever it has published.
  const complete = (store.problems ?? []).length === 0;
  const available = selling && active && complete && Boolean(address);
  // The classic and the custom landing share the store's address: one link, whichever is live.
  const landingAvailable = (published || customPublished) && active && complete;
  const quizUrl = publicUrl ? `${publicUrl}/quiz` : '';
  const quizAvailable = quizPublished && active && complete;
  const pendingChanges = (published && JSON.stringify(landing.draft) !== JSON.stringify(landing.published)) || (customPublished && custom.customDraftId !== custom.customPublicationId);
  const live = customPublished ? 'Tu landing custom ya está publicada.' : published ? 'Tu landing ya está publicada.' : quizPublished ? 'Tu quiz ya está publicado.' : 'Tu checkout ya está abierto.';
  const edit = customPublished ? ['custom', 'Editar landing custom'] : published ? ['landing', 'Editar landing'] : quizPublished ? ['quiz', 'Editar quiz'] : ['landings', 'Preparar landing o quiz'];
  const checks = [
    { label: 'Producto principal con precio', done: Boolean(store.offer), to: `${basePath}/precios` },
    { label: 'Landing, quiz o checkout publicado', done: selling, to: `${basePath}/landings` },
    { label: 'Tienda activa', done: active, to: `${basePath}/configuracion` },
    { label: 'Meta Pixel configurado', done: pixelIds(store.tracking).length > 0, optional: true, to: `${offerPath(store.offerId)}/configuracion` },
  ];

  return <div className="space-y-7">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="space-y-2">
        <p className="text-xs font-semibold tracking-[0.16em] text-muted-foreground uppercase">Tu espacio de venta</p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{store.name}</h1>
        <p className="text-sm leading-6 text-muted-foreground"><MarketLabel store={store} /> · Los precios, los links y la actividad de esta tienda, en un solo lugar.</p>
      </div>
      <Badge variant={available ? 'secondary' : 'outline'} className="px-3 py-1.5">{available ? 'Tienda disponible' : 'En preparación'}</Badge>
    </div>

    <div className="dashboard-columns">
      <div className="space-y-6">
        <section className="dashboard-card overflow-hidden" aria-labelledby="share-heading">
          <div className="dashboard-welcome">
            <div className="max-w-xl space-y-4">
              <span className="inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-primary uppercase"><Sparkles className="size-4" aria-hidden="true" />Una campaña. Todo conectado.</span>
              <h2 className="text-2xl leading-tight font-semibold tracking-tight sm:text-3xl">{available ? live : 'Dale forma a tu próxima venta.'}</h2>
              <p className="max-w-lg text-sm leading-7 text-muted-foreground">{available ? 'Compartí tu landing, tu quiz o llevá a tus compradores directamente al checkout. Administrá todo desde esta tienda.' : 'Configurá tu oferta, publicá la landing o el quiz y activá la tienda para empezar a compartirla.'}</p>
              <Button asChild variant="outline"><Link to={`${basePath}/${edit[0]}`}>{edit[1]}<ArrowRight aria-hidden="true" /></Link></Button>
            </div>
            <div className="dashboard-product" aria-hidden="true"><BookOpen strokeWidth={1.2} /><span>Tu ebook</span></div>
          </div>
          <div className="space-y-4 p-5 sm:p-7">
            <h2 id="share-heading" className="flex items-center gap-2 text-sm font-semibold"><Link2 className="size-4 text-primary" aria-hidden="true" />Tus links para compartir</h2>
            <ShareLink key={`landing-${publicUrl}`} label="Landing de la tienda" url={publicUrl} icon={Globe} enabled={landingAvailable} />
            {landingAvailable && <p className="text-xs leading-6 text-muted-foreground">{customPublished ? 'Muestra tu landing custom: en este idioma va en lugar de la clásica.' : 'Muestra la landing clásica de la oferta. Una landing custom publicada en este idioma pasa a mostrarse en su lugar.'}</p>}
            <ShareLink key={`quiz-${quizUrl}`} label="Quiz" url={quizUrl} icon={ListChecks} enabled={quizAvailable} />
            <ShareLink key={`checkout-${publicUrl}`} label="Checkout" url={publicUrl ? `${publicUrl}/checkout` : ''} icon={ShoppingCart} enabled={available} />
            {publicUrl && <p className="text-xs leading-6 text-muted-foreground">Solo para vos: <a className="font-medium underline underline-offset-4" href={`${publicUrl}/gracias?session_id=preview`} target="_blank" rel="noreferrer">ver la página de gracias con una compra de prueba</a>. Muestra los textos publicados y los accesos reales de la oferta, sin crear una orden; funciona con tu sesión del panel abierta.</p>}
            {!address && <p className="text-xs leading-6 text-muted-foreground">Esta tienda todavía no tiene dirección pública. <Link to={`${basePath}/configuracion`} className="font-medium underline underline-offset-4">Definir el subdominio</Link></p>}
            {!active && <p className="text-xs leading-6 text-muted-foreground">Los links se habilitan cuando la tienda está activa. <Link to={`${basePath}/configuracion`} className="font-medium underline underline-offset-4">Activar tienda</Link></p>}
            {active && !selling && <p className="text-xs leading-6 text-muted-foreground">Publicá la landing o el quiz para habilitar sus links y el checkout. También podés abrir solo el checkout. <Link to={`${basePath}/landings`} className="font-medium underline underline-offset-4">Ver landings</Link> · <Link to={`${basePath}/checkout`} className="font-medium underline underline-offset-4">Abrir el checkout</Link></p>}
            {active && selling && !published && !customPublished && <p className="text-xs leading-6 text-muted-foreground">Sin landing publicada, la dirección de la tienda lleva {quizPublished ? 'al quiz' : 'al checkout'}.</p>}
            {active && selling && !quizPublished && <p className="text-xs leading-6 text-muted-foreground">El link del quiz se habilita cuando lo publicás. <Link to={`${basePath}/quiz`} className="font-medium underline underline-offset-4">Configurar quiz</Link></p>}
            {pendingChanges && <p className="text-xs leading-6 text-muted-foreground">Tenés cambios guardados sin publicar. Los links muestran la última versión publicada.</p>}
          </div>
        </section>

        {!store.offer && <section className="dashboard-card space-y-3 p-5 sm:p-7" aria-labelledby="missing-heading">
          <h2 id="missing-heading" className="text-lg font-semibold">Antes de vender</h2>
          <ul className="space-y-1 text-sm text-muted-foreground">{(store.problems ?? []).map(problem => <li key={problem} className="flex items-start gap-2"><CircleDashed className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{problem}</li>)}</ul>
          <div className="flex flex-wrap gap-2"><Button asChild><Link to={`${basePath}/precios`}>Cargar precios</Link></Button><Button asChild variant="outline"><Link to={`${offerPath(store.offerId)}/productos`}>Productos de la oferta</Link></Button></div>
        </section>}
        {store.offer && <section className="grid gap-4 sm:grid-cols-3" aria-label="Resumen de la oferta">
          {[
            { label: 'Producto principal', value: formatMoney(store.offer.price, store.currency), path: 'precios', detail: summary?.mainProductName || 'Ebook principal', icon: BookOpen },
            { label: 'Bonos incluidos', value: store.offer.bonuses.length, path: 'precios', detail: 'Sin costo adicional', icon: Gift },
            { label: 'Extras en checkout', value: store.offer.upsells.length, path: 'precios', detail: 'Opcionales para el comprador', icon: Tag },
          ].map(({ label, value, detail, icon: Icon, path }) => <Link key={label} to={`${basePath}/${path}`} className="dashboard-card space-y-4 p-5 transition-colors hover:border-ring">
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground"><span>{label}</span><Icon className="size-4" aria-hidden="true" /></div>
            <p className="text-2xl font-semibold tracking-tight">{value}</p>
            <p className="text-xs leading-5 text-muted-foreground">{detail}</p>
          </Link>)}
        </section>}
        {store.offer && <StoreOfferSummary store={store} products={products} />}
        <LandingContentSummary landing={landing} storeId={store._id} purchase={store.purchaseDraft} />
      </div>

      <div className="space-y-6">
        <section className="dashboard-card p-5 sm:p-6" aria-labelledby="activity-heading">
          <div className="flex items-center justify-between gap-3">
            <h2 id="activity-heading" className="text-base font-semibold">Actividad reciente</h2>
            <Link to={`${basePath}/cobros`} className="inline-flex min-h-11 items-center gap-1 text-xs font-medium text-primary">Ver todo<ArrowRight className="size-3.5" aria-hidden="true" /></Link>
          </div>
          {orders === undefined ? <div className="pt-4"><PageSkeleton label="Cargando actividad" /></div> : orders.length === 0 ? <div className="flex min-h-52 flex-col items-center justify-center gap-3 text-center">
            <span className="dashboard-icon"><ShoppingCart aria-hidden="true" /></span>
            <p className="text-sm font-medium">Todavía no hay compras</p>
            <p className="max-w-52 text-xs leading-6 text-muted-foreground">Las compras de esta tienda aparecerán acá.</p>
          </div> : <ul className="mt-4 space-y-3">{orders.slice(0, 5).map(order => <li key={order._id} className="order-status dashboard-order space-y-3" data-order-status={order.status}>
            <div className="flex items-start justify-between gap-3"><p className="min-w-0 truncate text-sm font-medium">{order.buyer?.name || order.buyer?.email || 'Compra iniciada'}</p><span className="shrink-0 text-sm font-semibold">{formatMoney(order.total, order.currency)}</span></div>
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{formatDate(order.createdAt)}</span><OrderStatusBadge status={order.status} /></div>
          </li>)}</ul>}
        </section>

        <section className="dashboard-card space-y-5 p-5 sm:p-6" aria-labelledby="setup-heading">
          <div><h2 id="setup-heading" className="text-base font-semibold">Tu tienda, paso a paso</h2><p className="mt-2 text-xs leading-6 text-muted-foreground">Los básicos de tu campaña.</p></div>
          <ul className="space-y-1">{checks.map(item => <li key={item.label}><Link to={item.to} className="flex min-h-12 items-center gap-3 rounded-lg px-2 text-sm hover:bg-accent">
            {item.done ? <CircleCheck className="size-5 shrink-0 text-primary" aria-hidden="true" /> : <CircleDashed className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />}
            <span className="flex-1">{item.label}{item.optional && <span className="block text-xs text-muted-foreground">Opcional</span>}</span>
            <span className="sr-only">{item.done ? 'Completado' : 'Pendiente'}</span><ArrowRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
          </Link></li>)}</ul>
        </section>
      </div>
    </div>
  </div>;
}

export default function StoreDashboardPage() {
  const { storeId } = useParams();
  const { store: summary } = useStoreWorkspace();
  const saved = useQuery(api.stores.get, { id: storeId });
  const sale = useQuery(api.stores.sale, { id: storeId });
  const offer = useQuery(api.offers.get, saved ? { id: saved.offerId } : 'skip');
  const landing = useQuery(api.landings.getForStore, { storeId });
  const quiz = useQuery(api.landings.getForStore, { storeId, type: 'quiz' });
  const custom = useQuery(api.landings.getForStore, { storeId, type: 'custom' });
  const products = useQuery(api.products.list, saved ? { offerId: saved.offerId } : 'skip');
  const orders = useQuery(api.orders.list, { storeId });
  if (saved === undefined || sale === undefined || landing === undefined || quiz === undefined || custom === undefined || (saved && (products === undefined || offer === undefined))) return <PageSkeleton label="Cargando inicio de la tienda" />;
  if (!saved) return <EmptyState title="Esta tienda ya no está disponible"><Link to={offersPath}>Ver ofertas</Link></EmptyState>;
  // The checkout texts belong to the offer; the summary below reads them next to the store.
  const store = { ...saved, ...(sale ?? {}), problems: saved.problems, tracking: offer?.tracking, purchaseDraft: offer?.purchaseDraft };
  return <StoreDashboardView key={storeId} store={store} summary={summary} landing={landing} custom={custom} quiz={quiz} orders={orders} products={products} />;
}
