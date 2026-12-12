import { useState } from 'react';
import { Link, useLocation, useParams } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { ShoppingCart } from 'lucide-react';
import { createQuizTemplate } from '../../shared/quiz.js';
import { api } from '@/lib/api.js';
import { landingUrls } from '@/lib/site.js';
import { errorText } from '@/lib/format.js';
import { Switch } from '@/components/ui/switch';
import { EmptyState, ErrorAlert, PageSkeleton } from '@/components/Field.jsx';
import { ShareLink } from './StoreDashboardPage.jsx';
import { EditedInOriginal, StoreNotReady, useStoreWorkspace, useTranslatePending } from './StoreWorkspace.jsx';
import { offerPath } from '@/lib/panel-routes.js';
import StoreOfferSummary from './StoreOfferSummary.jsx';
import { LandingConfigurator } from './LandingEditPage.jsx';
import { UploadContext, useMediaUpload } from './ImageField.jsx';

// The color the checkout takes without one of its own, as the server decides it for the draft:
// the published landing's, or the quiz's while no landing is published.
function automaticAccent(landings) {
  const classic = landings.find(landing => landing.template !== 'quiz' && landing.template !== 'custom' && landing.published);
  if (classic) return { landingAccent: classic.published.style.accentColor };
  const quiz = landings.find(landing => landing.template === 'quiz')?.quizDraft;
  return quiz ? { quizColor: quiz.identity?.color || createQuizTemplate('').identity.color } : {};
}

export default function StoreCheckoutPage() {
  const { storeId } = useParams();
  const { hash } = useLocation();
  const saved = useQuery(api.stores.get, { id: storeId });
  // The store with what it sells: null while its offer has no main product or it has no price for it.
  const store = useQuery(api.stores.sale, { id: storeId });
  const landings = useQuery(api.landings.list, { storeId });
  const products = useQuery(api.products.list, saved ? { offerId: saved.offerId } : 'skip');
  const setDirect = useMutation(api.stores.setDirectCheckout);
  const savePurchase = useMutation(api.landings.savePurchaseDraft);
  const publishTexts = useMutation(api.stores.publishCheckoutTexts);
  const content = useQuery(api.offers.get, saved ? { id: saved.offerId } : 'skip');
  const { offer } = useStoreWorkspace();
  const translatePending = useTranslatePending(saved?.offerId);
  const upload = useMediaUpload();
  if (saved === undefined || store === undefined || landings === undefined || (saved && (products === undefined || content === undefined))) return <PageSkeleton label="Cargando checkout" />;
  if (!saved || !content) return <EmptyState title="Esta tienda ya no está disponible" />;
  const original = saved.language === content.sourceLanguage;
  if (!store) return <StoreNotReady store={saved} />;
  const classic = landings.find(landing => landing.template !== 'quiz' && landing.template !== 'custom') ?? null;
  async function save(form, action) {
    await savePurchase({ storeId, content: form.content });
    if (action !== 'publish') return;
    // The other languages of the offer get what is new translated before it goes live.
    const note = await translatePending();
    await publishTexts({ id: storeId });
    return note;
  }
  return <div className="space-y-8">
    <StoreCheckoutView store={store} landings={landings} translated={!original} onDirect={enabled => setDirect({ id: storeId, enabled })} />
    {original ? <UploadContext.Provider value={upload}>
      <LandingConfigurator key={storeId} scope="purchase" landing={classic} store={{ ...store, purchaseDraft: content.purchaseDraft, purchasePublished: content.purchasePublished }} products={products} hash={hash} uploading={upload.pending}
        autoAccent={automaticAccent(landings)} onSave={save} />
    </UploadContext.Provider> : <EditedInOriginal store={saved} offer={offer} section="checkout" />}
    <div className="mx-auto max-w-5xl space-y-6">
      <StoreOfferSummary store={store} products={products} />
      <p className="text-sm leading-7 text-muted-foreground">El total se calcula con el producto principal y los extras elegidos. La oferta post-compra es opcional y se cobra en un segundo pago. Después de pagar, el comprador recibe sus entregables (documentos y enlaces) en pantalla.</p>
    </div>
  </div>;
}

// Presentational: receives the store and its actions, so it can be rendered without a backend.
// `translated`: the store is not in the offer's language, so its checkout texts are a translation.
export function StoreCheckoutView({ store, landings, translated = false, onDirect }) {
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const storeId = store._id;
  const active = store.status === 'active';
  // The checkout opens with a published landing (classic or custom) or quiz; without them, only if it was opened on its own.
  const published = landings.some(landing => landing.published || landing.customPublicationId || landing.publicationId);
  const direct = Boolean(store.directCheckout);
  // The checkout on its own needs a classic or quiz row for its orders, never the custom one.
  const address = store.subdomain;
  const available = active && Boolean(address) && (published || (direct && landings.some(landing => landing.template !== 'custom')));
  const url = address ? `${landingUrls(address).path}/checkout` : '';
  const run = async (key, action, done) => {
    setBusy(key); setError(''); setNotice('');
    try { await action(); setNotice(done); } catch (failure) { setError(errorText(failure, 'No se pudo cambiar el checkout. Volvé a intentar.')); } finally { setBusy(''); }
  };

  return <div className="mx-auto max-w-5xl space-y-6">
    <div className="space-y-2"><h1 className="text-3xl font-semibold tracking-tight">Checkout</h1><p className="text-sm leading-7 text-muted-foreground">El checkout de {store.name}. Incluye el producto principal y los bonos gratis; cada comprador elige sus extras.</p></div>
    <section className="dashboard-card space-y-4 p-5 sm:p-7">
      <ShareLink key={url} label="Checkout" url={url} icon={ShoppingCart} enabled={available} />
      {!available && <p className="text-sm text-muted-foreground">{!address
        ? <>Esta tienda todavía no tiene dirección pública. <Link to={`/panel/tiendas/${storeId}/configuracion`} className="underline underline-offset-4">Definir el subdominio</Link></>
        : !active
        ? <>El checkout se habilita cuando la tienda está activa. <Link to={`/panel/tiendas/${storeId}/configuracion`} className="underline underline-offset-4">Activar tienda</Link></>
        : <>Publicá <Link to={`/panel/tiendas/${storeId}/landings`} className="underline underline-offset-4">la landing o el quiz</Link>, o abrí el checkout sin ellos acá abajo.</>}</p>}
      <label className="flex min-h-11 items-start gap-3 text-sm">
        <Switch className="mt-0.5" aria-describedby="direct-checkout-hint" checked={direct} disabled={Boolean(busy)}
          onCheckedChange={enabled => run('direct', () => onDirect(enabled), enabled ? 'El checkout queda abierto sin landing ni quiz.' : 'El checkout vuelve a depender de la landing o el quiz.')} />
        <span><span className="font-medium">Abrir el checkout sin landing ni quiz</span>
          <span id="direct-checkout-hint" className="block leading-6 text-muted-foreground">Para vender solo con el link de checkout. Con la landing o el quiz publicados, el checkout ya está abierto y esta opción no cambia nada.</span></span>
      </label>
      <ErrorAlert>{error}</ErrorAlert>
      {notice && <p className="text-sm text-muted-foreground" role="status">{notice}</p>}
    </section>
    {translated && <p className="text-sm leading-7 text-muted-foreground">Esta tienda muestra el checkout de la oferta traducido a su idioma. Revisá o corregí la traducción en <Link to={`${offerPath(store.offerId)}/idiomas?idioma=${store.language}`} className="underline underline-offset-4">Idiomas</Link>.</p>}
  </div>;
}
