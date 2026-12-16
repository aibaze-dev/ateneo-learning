import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { ArrowRight, BookOpen, Check, CircleCheck, CircleDashed, Copy, ExternalLink, Globe, Link2, ListChecks, ShoppingCart, Sparkles } from 'lucide-react';
import { MarketChecklist } from '../offer/MarketChecklist.jsx';
import { marketStatus } from '../offer/market-status.js';
import { PRODUCT_ROLE } from '../products/product-roles.js';
import { MarketLabel } from '../PanelContext.jsx';
import { api } from '@/lib/api.js';
import { customPending } from '../../../shared/custom-landing.js';
import { isLive } from '../../../shared/landing-rows.js';
import { landingUrls } from '@/lib/site.js';
import { DIRECT_CHECKOUT_ID, OFFER_SECTIONS, STORE_SECTIONS, offerCheckoutPath, offerSectionPath, offersPath, storeSectionPath } from '@/lib/panel-routes.js';
import { Switch } from '@/components/ui/switch';
import { errorText, formatDate, formatMoney } from '@/lib/format.js';
import { Button } from '@/components/ui/button';
import OrderStatusBadge from '@/components/OrderStatusBadge.jsx';
import { Badge } from '@/components/ui/badge';
import { EmptyState, PageSkeleton } from '@/components/Field.jsx';
import MarketPricesSummary from './MarketPricesSummary.jsx';
import { usePanelContext } from '../PanelContext.jsx';
import { pixelIds } from '../../../shared/pixels.js';
import { BASE_CURRENCY } from '../../../shared/currencies.js';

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
      <p className="select-all text-sm leading-6 font-medium break-all sm:text-base">{url || 'Definí el subdominio del mercado en Configuración para generar este link.'}</p>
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
// main product with a price.
export function DirectCheckout({ store, onDirect }) {
  const { hash, key } = useLocation();
  const section = useRef(null);
  useEffect(() => {
    if (hash === `#${DIRECT_CHECKOUT_ID}`) {
      section.current?.focus({ preventScroll: true });
      section.current?.scrollIntoView({ block: 'center' });
    }
  }, [hash, key]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function change(enabled) {
    setBusy(true);
    setError('');
    try { await onDirect({ id: store._id, enabled }); }
    catch (failure) { setError(errorText(failure, 'No se pudo cambiar el acceso. Volvé a intentar.')); }
    finally { setBusy(false); }
  }
  return <div ref={section} id={DIRECT_CHECKOUT_ID} tabIndex={-1} className="space-y-2 rounded-lg text-sm target:ring-2 target:ring-ring target:ring-offset-4">
    <label className="flex min-h-11 items-center gap-3 font-medium">
      <Switch checked={Boolean(store.directCheckout)} disabled={busy || (!store.subdomain && !store.directCheckout)} onCheckedChange={change} />
      Abrir el checkout sin landing ni quiz
    </label>
    <p className="text-muted-foreground">Con una landing o un quiz publicado, el checkout ya está disponible.</p>
    <Link className="inline-block underline underline-offset-4" to={offerCheckoutPath(store.offerId, store._id)}>Ver checkout de la oferta</Link>
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </div>;
}

export function StoreDashboardView({ store, market, onDirect, summary, custom = null, quiz, orders, products }) {
  const sectionPath = name => storeSectionPath(store._id, name);
  const address = store.subdomain;
  const publicUrl = address ? landingUrls(address).path : '';
  const active = store.status === 'active';
  const customPublished = isLive(custom);
  const quizPublished = isLive(quiz);
  // Whether the market sells and what it lacks is decided once, from what the server says of it
  // (market-status.js). `market` is its row of offers.checklist: without it nothing counts as live.
  const tasks = market && marketStatus(market, store.offerId);
  const available = Boolean(tasks?.selling);
  // The store sells through its custom landing, its quiz or a checkout opened on its own.
  const published = Boolean(market?.published);
  const landingAvailable = customPublished && available;
  const quizUrl = publicUrl ? `${publicUrl}/quiz` : '';
  const quizAvailable = quizPublished && available;
  const pendingChanges = customPending(custom);
  const live = customPublished ? 'Tu landing custom ya está publicada.' : quizPublished ? 'Tu quiz ya está publicado.' : 'Tu checkout ya está abierto.';
  const edit = customPublished ? [STORE_SECTIONS.custom, 'Editar landing custom'] : quizPublished ? [STORE_SECTIONS.quiz, 'Editar quiz'] : [STORE_SECTIONS.landings, 'Preparar landing o quiz'];
  const pixel = pixelIds(store.tracking).length > 0;

  return <div className="space-y-7">
    <div className="flex flex-wrap items-start justify-between gap-4">
      <div className="space-y-2">
        <p className="text-xs font-semibold tracking-[0.16em] text-muted-foreground uppercase">Tu espacio de venta</p>
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{store.name}</h1>
        <p className="text-sm leading-6 text-muted-foreground"><MarketLabel store={store} /> · Los precios, los links y la actividad de este mercado, en un solo lugar.</p>
      </div>
      <Badge variant={available ? 'secondary' : 'outline'} className="px-3 py-1.5">{available ? 'Mercado disponible' : 'En preparación'}</Badge>
    </div>

    <div className="dashboard-columns">
      <div className="space-y-6">
        <section className="dashboard-card overflow-hidden" aria-labelledby="share-heading">
          <div className="dashboard-welcome">
            <div className="max-w-xl space-y-4">
              <span className="inline-flex items-center gap-2 text-xs font-semibold tracking-wide text-primary uppercase"><Sparkles className="size-4" aria-hidden="true" />Una campaña. Todo conectado.</span>
              <h2 className="text-2xl leading-tight font-semibold tracking-tight sm:text-3xl">{available ? live : 'Dale forma a tu próxima venta.'}</h2>
              <p className="max-w-lg text-sm leading-7 text-muted-foreground">{available ? 'Compartí tu landing, tu quiz o llevá a tus compradores directamente al checkout. Administrá todo desde este mercado.' : 'Configurá tu oferta, publicá la landing o el quiz y activá el mercado para empezar a compartirlo.'}</p>
              <Button asChild variant="outline"><Link to={sectionPath(edit[0])}>{edit[1]}<ArrowRight aria-hidden="true" /></Link></Button>
            </div>
            <div className="dashboard-product" aria-hidden="true"><BookOpen strokeWidth={1.2} /><span>Tu ebook</span></div>
          </div>
          <div className="space-y-4 p-5 sm:p-7">
            <h2 id="share-heading" className="flex items-center gap-2 text-sm font-semibold"><Link2 className="size-4 text-primary" aria-hidden="true" />Tus links para compartir</h2>
            <ShareLink key={`landing-${publicUrl}`} label="Landing del mercado" url={publicUrl} icon={Globe} enabled={landingAvailable} />
            <ShareLink key={`quiz-${quizUrl}`} label="Quiz" url={quizUrl} icon={ListChecks} enabled={quizAvailable} />
            <ShareLink key={`checkout-${publicUrl}`} label="Checkout" url={publicUrl ? `${publicUrl}/checkout` : ''} icon={ShoppingCart} enabled={available} />
            {onDirect && <DirectCheckout store={store} onDirect={onDirect} />}
            {publicUrl && <p className="text-xs leading-6 text-muted-foreground">Solo para vos: <a className="font-medium underline underline-offset-4" href={`${publicUrl}/post-purchase?session_id=preview`} target="_blank" rel="noreferrer">ver la página de gracias con una compra de prueba</a>. Muestra los textos publicados y los accesos reales de la oferta, sin crear una orden; funciona con tu sesión del panel abierta.</p>}
            {!address && <p className="text-xs leading-6 text-muted-foreground">Este mercado todavía no tiene dirección pública. <Link to={sectionPath(STORE_SECTIONS.settings)} className="font-medium underline underline-offset-4">Definir el subdominio</Link></p>}
            {!active && <p className="text-xs leading-6 text-muted-foreground">Los links se habilitan cuando el mercado está activo. <Link to={sectionPath(STORE_SECTIONS.settings)} className="font-medium underline underline-offset-4">Activar mercado</Link></p>}
            {active && !published && <p className="text-xs leading-6 text-muted-foreground">Publicá la landing o el quiz para habilitar sus links y el checkout. También podés abrir solo el checkout. <Link to={sectionPath(STORE_SECTIONS.landings)} className="font-medium underline underline-offset-4">Ver landings</Link></p>}
            {active && published && !customPublished && <p className="text-xs leading-6 text-muted-foreground">Sin landing custom publicada, la dirección del mercado lleva {quizPublished ? 'al quiz' : 'al checkout'}.</p>}
            {active && published && !quizPublished && <p className="text-xs leading-6 text-muted-foreground">El link del quiz se habilita cuando lo publicás. <Link to={sectionPath(STORE_SECTIONS.quiz)} className="font-medium underline underline-offset-4">Configurar quiz</Link></p>}
            {pendingChanges && <p className="text-xs leading-6 text-muted-foreground">Tenés cambios guardados sin publicar. Los links muestran la última versión publicada.</p>}
          </div>
        </section>

        {store.offer && <section className="grid gap-4 sm:grid-cols-3" aria-label="Resumen de la oferta">
          {[
            { role: 'main', value: formatMoney(store.offer.price, BASE_CURRENCY), detail: summary?.mainProductName || 'Ebook principal' },
            { role: 'bonus', value: store.offer.bonuses.length, detail: 'Sin costo adicional' },
            { role: 'upsell', value: store.offer.upsells.length, detail: 'Opcionales para el comprador' },
          ].map(({ role, value, detail }) => {
            const { title, icon: Icon } = PRODUCT_ROLE[role];
            return <Link key={role} to={sectionPath(STORE_SECTIONS.prices)} className="dashboard-card space-y-4 p-5 transition-colors hover:border-ring">
              <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground"><span>{title}</span><Icon className="size-4" aria-hidden="true" /></div>
              <p className="text-2xl font-semibold tracking-tight">{value}</p>
              <p className="text-xs leading-5 text-muted-foreground">{detail}</p>
            </Link>;
          })}
        </section>}
        {store.offer && <MarketPricesSummary store={store} products={products} />}
      </div>

      <div className="contents xl:block xl:space-y-6">
        {tasks && <section className="order-first dashboard-card space-y-4 p-5 sm:p-6" aria-labelledby="setup-heading">
          <h2 id="setup-heading" className="text-lg font-semibold">Estado del mercado</h2>
          <MarketChecklist tasks={tasks} />
          <Link to={offerSectionPath(store.offerId, OFFER_SECTIONS.settings)} className="flex min-h-11 items-center gap-2 border-t pt-3 text-sm hover:underline">
            {pixel ? <CircleCheck className="size-4 shrink-0 text-primary" aria-hidden="true" /> : <CircleDashed className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />}
            {pixel ? 'Meta Pixel configurado' : 'Meta Pixel (opcional)'}<ArrowRight className="ml-auto size-4 shrink-0" aria-hidden="true" />
          </Link>
        </section>}
        <section className="dashboard-card p-5 sm:p-6" aria-labelledby="activity-heading">
          <div className="flex items-center justify-between gap-3">
            <h2 id="activity-heading" className="text-base font-semibold">Actividad reciente</h2>
            <Link to={sectionPath(STORE_SECTIONS.orders)} className="inline-flex min-h-11 items-center gap-1 text-xs font-medium text-primary">Ver todo<ArrowRight className="size-3.5" aria-hidden="true" /></Link>
          </div>
          {orders === undefined ? <div className="pt-4"><PageSkeleton label="Cargando actividad" /></div> : orders.length === 0 ? <div className="flex min-h-52 flex-col items-center justify-center gap-3 text-center">
            <span className="dashboard-icon"><ShoppingCart aria-hidden="true" /></span>
            <p className="text-sm font-medium">Todavía no hay compras</p>
            <p className="max-w-52 text-xs leading-6 text-muted-foreground">Las compras de este mercado aparecerán acá.</p>
          </div> : <ul className="mt-4 space-y-3">{orders.slice(0, 5).map(order => <li key={order._id} className="order-status dashboard-order space-y-3" data-order-status={order.status}>
            <div className="flex items-start justify-between gap-3"><p className="min-w-0 truncate text-sm font-medium">{order.buyer?.name || order.buyer?.email || 'Compra iniciada'}</p><span className="shrink-0 text-sm font-semibold">{formatMoney(order.total, order.currency)}</span></div>
            <div className="flex flex-wrap items-center justify-between gap-2"><span className="text-xs text-muted-foreground">{formatDate(order.createdAt)}</span><OrderStatusBadge status={order.status} /></div>
          </li>)}</ul>}
        </section>
      </div>
    </div>
  </div>;
}

export default function StoreDashboardPage() {
  const { storeId } = useParams();
  const onDirect = useMutation(api.stores.setDirectCheckout);
  const { store: summary } = usePanelContext();
  const markets = useQuery(api.offers.checklist, summary ? { id: summary.offerId } : 'skip');
  const market = markets?.find(row => row.storeId === storeId);
  const saved = useQuery(api.stores.get, { id: storeId });
  const sale = useQuery(api.stores.sale, { id: storeId });
  const offer = useQuery(api.offers.get, saved ? { id: saved.offerId } : 'skip');
  const quiz = useQuery(api.landings.getForStore, { storeId, kind: 'quiz' });
  const custom = useQuery(api.landings.getForStore, { storeId, kind: 'custom' });
  const products = useQuery(api.products.list, saved ? { offerId: saved.offerId } : 'skip');
  const orders = useQuery(api.orders.list, { storeId });
  if ((summary && markets === undefined) || saved === undefined || sale === undefined || quiz === undefined || custom === undefined || (saved && (products === undefined || offer === undefined))) return <PageSkeleton label="Cargando inicio del mercado" />;
  if (!saved) return <EmptyState title="Este mercado ya no está disponible"><Link to={offersPath}>Ver ofertas</Link></EmptyState>;
  const store = { ...saved, ...(sale ?? {}), tracking: offer?.tracking };
  return <StoreDashboardView key={storeId} market={market} onDirect={onDirect} store={store} summary={summary} custom={custom} quiz={quiz} orders={orders} products={products} />;
}
