import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { findLanguage } from '../../shared/languages.js';
import { BASE_CURRENCY } from '../../shared/currencies.js';
import { api } from '@/lib/api.js';
import { EmptyState, Field, PageSkeleton } from '@/components/Field.jsx';
import { NativeSelect } from '@/components/ui/native-select';
import { useStoreWorkspace, useTranslatePending } from './StoreWorkspace.jsx';
import { offerPath, productsPath, storePath } from '@/lib/panel-routes.js';
import { CheckoutEditor } from './CheckoutEditor.jsx';
import { UploadContext, useMediaUpload } from './ImageField.jsx';

// The checkout of an offer: one for all its markets. `?mercado=` picks the market the preview
// shows it in (its language, its prices); what is saved and published is the offer's.
export default function OfferCheckoutPage() {
  const { offerId } = useParams();
  const { hash, pathname } = useLocation();
  const [params] = useSearchParams();
  const { offer } = useStoreWorkspace();
  const markets = offer.stores;
  const market = markets.find(row => row._id === params.get('mercado'))
    ?? markets.find(row => row.language === offer.sourceLanguage) ?? markets[0];
  const checkout = useQuery(api.offerCheckout.get, { offerId });
  const products = useQuery(api.products.list, { offerId });
  const preview = useQuery(api.offerCheckout.preview, market ? { offerId, storeId: market._id } : 'skip');
  const saveDraft = useMutation(api.offerCheckout.saveDraft);
  const publish = useMutation(api.offerCheckout.publish);
  const translatePending = useTranslatePending(offerId);
  const upload = useMediaUpload();
  const navigate = useNavigate();
  if (checkout === undefined || products === undefined) return <PageSkeleton label="Cargando checkout" />;
  if (!checkout) return <EmptyState title="Esta oferta ya no está disponible" />;
  async function save(content, action) {
    await saveDraft({ offerId, content });
    if (action !== 'publish') return;
    // The other languages of the offer get what is new translated before it goes live.
    const note = await translatePending(true);
    if (note) throw new Error('Se guardó el borrador. Revisá las traducciones pendientes en Idiomas y volvé a publicar.');
    await publish({ offerId });
  }
  // The market the preview shows, with what it sells (nothing until it has a product and a price).
  const store = {
    ...market, ...preview?.sale, currency: BASE_CURRENCY,
    language: market?.language ?? checkout.sourceLanguage,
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
      : !preview.sale && <p className="text-sm" role="status">Para ver la compra, revisá el producto principal, su traducción y sus <Link className="underline" to={`${storePath(market._id)}/precios`}>precios en este mercado</Link>.</p>}
    <UploadContext.Provider value={upload}>
      <CheckoutEditor key={offerId} offer={offer} checkout={checkout} store={store} products={products} hash={hash}
        uploading={upload.pending} loadingMarket={Boolean(market && !preview)} translation={preview} onSave={save} />
    </UploadContext.Provider>
  </div>;
}
