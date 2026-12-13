import { Link, Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { createQuizTemplate } from '../../shared/quiz.js';
import { customLandingColor } from '../../shared/purchase-content.js';
import { findLanguage } from '../../shared/languages.js';
import { api } from '@/lib/api.js';
import { EmptyState, Field, PageSkeleton } from '@/components/Field.jsx';
import { NativeSelect } from '@/components/ui/native-select';
import { useStoreWorkspace, useTranslatePending } from './StoreWorkspace.jsx';
import { offerPath, productsPath } from '@/lib/panel-routes.js';
import { LandingConfigurator } from './LandingEditPage.jsx';
import { UploadContext, useMediaUpload } from './ImageField.jsx';

// The color the checkout takes without one of its own, as the server decides it for the draft:
// the one sent with the custom landing the store shows, the published classic landing's, or the
// quiz's while no landing is published.
export function automaticAccent(landings) {
  const classic = landings.find(landing => landing.template !== 'quiz' && landing.template !== 'custom' && landing.published);
  const customColor = landings.filter(row => row.template === 'custom').map(row => customLandingColor(row, { draft: !row.customPublicationId, classicLive: Boolean(classic) })).find(Boolean) ?? null;
  if (classic) return { customColor, landingAccent: classic.published.style.accentColor };
  const quiz = landings.find(landing => landing.template === 'quiz')?.quizDraft;
  return { customColor, ...(quiz ? { quizColor: quiz.identity?.color || createQuizTemplate('').identity.color } : {}) };
}

export function CheckoutRedirect() {
  const { store } = useStoreWorkspace();
  const { hash } = useLocation();
  return <Navigate replace to={`${offerPath(store.offerId)}/checkout?mercado=${store._id}${hash}`} />;
}

export default function OfferCheckoutPage() {
  const { offerId } = useParams();
  const { hash, pathname } = useLocation();
  const [params] = useSearchParams();
  const { offer } = useStoreWorkspace();
  const markets = offer.stores;
  const market = markets.find(row => row._id === params.get('mercado'))
    ?? markets.find(row => row.language === offer.sourceLanguage) ?? markets[0];
  const saved = useQuery(api.offers.get, { id: offerId, withCheckout: true });
  const products = useQuery(api.products.list, { offerId });
  const preview = useQuery(api.landings.checkoutPreview, market ? { offerId, storeId: market._id } : 'skip');
  const saveDraft = useMutation(api.landings.savePurchaseDraft);
  const publish = useMutation(api.stores.publishCheckoutTexts);
  const translatePending = useTranslatePending(offerId);
  const upload = useMediaUpload();
  const navigate = useNavigate();
  if (saved === undefined || products === undefined) return <PageSkeleton label="Cargando checkout" />;
  if (!saved) return <EmptyState title="Esta oferta ya no está disponible" />;
  async function save(form, action) {
    await saveDraft({ offerId, content: form.content });
    if (action !== 'publish') return;
    const note = await translatePending(true);
    if (note) throw new Error('Se guardó el borrador. Revisá las traducciones pendientes en Idiomas y volvé a publicar.');
    await publish({ offerId });
  }
  const rows = preview?.landings ?? [];
  const store = {
    ...market, ...preview?.sale, offerId, sourceLanguage: saved.sourceLanguage,
    language: market?.language ?? saved.sourceLanguage,
    initialCheckout: saved.initialCheckout, purchaseDraft: saved.purchaseDraft, purchasePublished: saved.purchasePublished,
    offer: preview?.sale?.offer ?? { bonuses: [], upsells: [] }, postPurchase: preview?.sale?.postPurchase ?? {},
  };
  return <div className="space-y-6">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div className="space-y-1">
        <h1 className="text-3xl font-semibold tracking-tight">Checkout</h1>
        <p className="text-sm leading-6 text-muted-foreground">Los cambios se publican en todos los mercados de {offer.name}.</p>
        <Link to={productsPath(offerId)} className="text-sm underline underline-offset-4">Editar productos, bonos y extras</Link>
      </div>
      {market && <Field label="Mercado de la vista previa">{ids =>
        <NativeSelect {...ids} value={market._id} onChange={event => navigate({ pathname, search: '?mercado=' + event.target.value, hash }, { replace: true })}>
          {markets.map(row => <option key={row._id} value={row._id}>{findLanguage(row.language)?.name} · {row.subdomain || 'Sin dirección'}</option>)}
        </NativeSelect>}
      </Field>}
    </div>
    {!market ? <p className="text-sm">Podés preparar el diseño. <Link className="underline" to={offerPath(offerId)}>Abrí un mercado para ver la compra.</Link></p>
      : !preview ? <p role="status">Cargando vista previa…</p>
      : !preview.sale && <p className="text-sm" role="status">Para ver la compra, revisá el producto principal, su traducción y sus <Link className="underline" to={`/panel/tiendas/${market._id}/precios`}>precios en este mercado</Link>.</p>}
    <UploadContext.Provider value={upload}>
      <LandingConfigurator key={offerId} scope="purchase" landing={rows.find(row => row.template === 'classic')}
        store={store} products={products} hash={hash} uploading={upload.pending} loadingMarket={Boolean(market && !preview)}
        autoAccent={automaticAccent(rows)} translation={preview} onSave={save} />
    </UploadContext.Provider>
  </div>;
}
