import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { ArrowLeft, Check, ExternalLink, LoaderCircle, Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api.js';
import { errorText } from '@/lib/format.js';
import { OFFER_SECTIONS, newProductPath, offerCheckoutPath, offerPath, offerSectionPath, offersPath, productPath, productsPath } from '@/lib/panel-routes.js';
import { findLanguage } from '../../../shared/languages.js';
import { MAX_PIXELS } from '../../../shared/pixels.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { UploadContext, VideoField, useMediaUpload } from '../media/ImageField.jsx';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState, ErrorAlert, Field, PageSkeleton } from '@/components/Field.jsx';
import { MarketFields, marketArgs } from './MarketFields.jsx';
import { AppSaleCard } from './AppSaleCard.jsx';
import { usePanelContext } from '../PanelContext.jsx';
import { POST_EMAIL_DESCRIPTION, POST_FINAL_DELAY } from '../../../shared/purchase-copy.js';
import { MAX_DISCOUNT_PERCENT } from '../../../shared/limits.js';

const TITLES = { settings: 'Configuración de la oferta', post: 'Oferta post-compra', downsell: 'Downsell' };

// A discount as the server takes it: a whole percentage from 1 to MAX_DISCOUNT_PERCENT, or NaN.
const PERCENT_RANGE = `Entero entre 1 y ${MAX_DISCOUNT_PERCENT}`;
const PERCENT_DIGITS = String(MAX_DISCOUNT_PERCENT).length;
function percentOf(text) {
  const value = String(text).trim();
  return /^\d+$/.test(value) && value.length <= PERCENT_DIGITS && Number(value) >= 1 && Number(value) <= MAX_DISCOUNT_PERCENT ? Number(value) : NaN;
}

function fromOffer(offer) {
  return {
    name: offer.name, sourceLanguage: offer.sourceLanguage, metaPixelIds: offer.tracking.metaPixelIds,
    postEnabled: offer.postPurchase.enabled, postDownPercent: offer.postPurchase.downsellPercent ? String(offer.postPurchase.downsellPercent) : '',
    downEnabled: Boolean(offer.downsell?.enabled), downPercent: offer.downsell?.percent ? String(offer.downsell.percent) : '',
    downVideoUrl: offer.downsell?.videoUrl ?? '',
  };
}

// The part of the offer each screen saves. Throws a message describing what is missing.
// `hasPost`: the offer has a post-purchase product; without one the offer cannot be shown.
function toArgs(form, section, hasPost) {
  const percent = (text, label) => {
    const value = percentOf(text);
    if (Number.isNaN(value)) throw new Error(`${label}: ingresá un porcentaje entero entre 1 y ${MAX_DISCOUNT_PERCENT}.`);
    return value;
  };
  if (section === 'settings') return { name: form.name, tracking: { metaPixelIds: form.metaPixelIds.map(id => id.trim()).filter(Boolean) } };
  if (section === 'post') return { postPurchase: { enabled: form.postEnabled, ...(form.postDownPercent.trim() ? { downsellPercent: percent(form.postDownPercent, 'Descuento del downsell post-compra') } : {}) } };
  return {
    downsell: {
      enabled: form.downEnabled,
      percent: form.downEnabled ? percent(form.downPercent, 'Descuento del downsell') : percentOf(form.downPercent) || 0,
      ...(form.downVideoUrl.trim() ? { videoUrl: form.downVideoUrl.trim() } : {}),
    },
    postPurchase: { enabled: form.postEnabled && hasPost, ...(form.postDownPercent.trim() ? { downsellPercent: percent(form.postDownPercent, 'Descuento del downsell post-compra') } : {}) },
  };
}

// New offer (no offerId): its name and its first market, the store where it is written. With
// one, each section saves its own part.
export default function OfferFormPage({ section = 'settings' }) {
  const { offerId } = useParams();
  const navigate = useNavigate();
  const existing = useQuery(api.offers.get, offerId ? { id: offerId } : 'skip');
  const products = useQuery(api.products.list, offerId ? { offerId } : 'skip');
  const open = useMutation(api.offers.open);
  const update = useMutation(api.offers.update);
  const remove = useMutation(api.offers.remove);
  // The offer as the panel lists it, with its stores.
  const { offer: listed } = usePanelContext();
  const [form, setForm] = useState(offerId ? null : { name: '', language: '', subdomain: '' });
  const [removing, setRemoving] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const upload = useMediaUpload();

  useEffect(() => { if (existing && !form) setForm(fromOffer(existing)); }, [existing, form]);

  if (offerId && existing === null) return <EmptyState title="Esta oferta ya no existe"><Button asChild variant="outline"><Link to={offersPath}>Volver a ofertas</Link></Button></EmptyState>;
  if (!form || (offerId && products === undefined)) return <PageSkeleton label="Cargando oferta" />;

  const set = change => { setSaved(false); setForm(current => ({ ...current, ...change })); };
  const postProduct = products?.find(product => product.role === 'post_purchase');
  const percentInput = (props, value, onChange) => <Input {...props} inputMode="numeric" placeholder="25" maxLength={PERCENT_DIGITS} value={value} onChange={event => onChange(event.target.value)} disabled={busy} />;

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setError(''); setSaved(false);
    if (!offerId) {
      setBusy(true);
      try {
        const created = await open({ name: form.name, ...marketArgs(form) });
        navigate(productsPath(created.offerId));
      }
      catch (failure) { setError(errorText(failure, 'No se pudo crear la oferta. Volvé a intentar.')); setBusy(false); }
      return;
    }
    let args;
    try { args = toArgs(form, section, Boolean(postProduct)); } catch (invalid) { setError(invalid.message); return; }
    setBusy(true);
    try {
      await update({ id: offerId, ...args });
      // The server drops empty and repeated pixels: show what was saved.
      if (args.tracking) setForm(current => ({ ...current, metaPixelIds: [...new Set(args.tracking.metaPixelIds)] }));
      setSaved(true);
    } catch (failure) { setError(errorText(failure, 'No se pudo guardar la oferta. Volvé a intentar.')); }
    finally { setBusy(false); }
  }

  const original = findLanguage(form.sourceLanguage);
  async function removeOffer() {
    setRemoving('busy'); setError('');
    try { await remove({ id: offerId }); navigate(offersPath); }
    catch (failure) { setError(errorText(failure, 'No se pudo eliminar la oferta. Volvé a intentar.')); setRemoving(''); }
  }

  return <UploadContext.Provider value={upload}><form onSubmit={submit} className="mx-auto max-w-3xl space-y-6" aria-busy={busy}>
    <div className="space-y-3">
      <Button asChild variant="ghost" className="-ml-3"><Link to={offerId ? offerPath(offerId) : offersPath}><ArrowLeft aria-hidden="true" />{offerId ? 'Inicio de la oferta' : 'Ofertas'}</Link></Button>
      <h1 className="text-3xl font-semibold tracking-tight">{offerId ? TITLES[section] : 'Nueva oferta'}</h1>
    </div>

    {!offerId && <>
      <Card>
        <CardHeader><CardTitle>Oferta</CardTitle><CardDescription>Armá la oferta una sola vez y abrí un mercado por cada idioma en el que quieras venderla.</CardDescription></CardHeader>
        <CardContent><Field label="Nombre interno" hint="Usalo para identificar la oferta en el panel. Tus compradores no lo verán.">{props => <Input {...props} value={form.name} onChange={event => set({ name: event.target.value })} maxLength={120} required disabled={busy} />}</Field></CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>Abrí tu primer mercado</CardTitle>
          <CardDescription>Cada mercado nuevo toma los precios iniciales del primero y recibe una copia traducida de su quiz, si lo tiene. Todos comparten el checkout. Los textos del checkout y de los productos se traducen a cada idioma.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-5 sm:grid-cols-2">
          <MarketFields baseMarket market={form} onChange={set} disabled={busy} />
        </CardContent>
      </Card>
    </>}

    {offerId && section === 'settings' && <Card>
      <CardHeader><CardTitle>Oferta</CardTitle><CardDescription>Lo que vendés, armado una sola vez. Cada mercado la vende en su idioma.</CardDescription></CardHeader>
      <CardContent className="grid gap-5">
        <Field label="Nombre interno" hint="Usalo para identificar la oferta en el panel. Tus compradores no lo verán.">{props => <Input {...props} value={form.name} onChange={event => set({ name: event.target.value })} maxLength={120} required disabled={busy} />}</Field>
        <p className="text-sm leading-6 text-muted-foreground">Idioma original: <span className="font-medium text-foreground">{original?.flag} {original?.name}</span>. Es el de su primer mercado: en él se escriben los productos y el checkout, y no se cambia.</p>
      </CardContent>
    </Card>}

    {offerId && section === 'settings' && <Card>
      <CardHeader><CardTitle>Seguimiento</CardTitle><CardDescription>Cada píxel recibe PageView, ViewContent, InitiateCheckout, AddPaymentInfo y Purchase en todos los mercados de la oferta. Si varios portafolios comerciales la anuncian, cargá el píxel de cada uno.</CardDescription></CardHeader>
      <CardContent className="space-y-4">
        {form.metaPixelIds.length === 0 && <p className="text-sm text-muted-foreground">Esta oferta no usa pixel.</p>}
        {form.metaPixelIds.map((pixelId, index) => <div key={index} className="grid grid-cols-[1fr_auto] items-end gap-3">
          <Field label={`ID de Meta Pixel ${index + 1}`} hint={index === 0 ? 'Solo el número.' : undefined}>{props => <Input {...props} inputMode="numeric" value={pixelId} onChange={event => set({ metaPixelIds: form.metaPixelIds.map((id, i) => (i === index ? event.target.value : id)) })} maxLength={20} disabled={busy} />}</Field>
          <Button type="button" variant="outline" size="icon" disabled={busy} aria-label={`Quitar pixel ${index + 1}`} onClick={() => set({ metaPixelIds: form.metaPixelIds.filter((_, i) => i !== index) })}><Trash2 aria-hidden="true" /></Button>
        </div>)}
        <Button type="button" variant="outline" disabled={busy || form.metaPixelIds.length >= MAX_PIXELS} onClick={() => set({ metaPixelIds: [...form.metaPixelIds, ''] })}><Plus aria-hidden="true" />Agregar pixel</Button>
      </CardContent>
    </Card>}

    {offerId && section === 'settings' && <AppSaleCard offer={existing} products={products} />}

    {offerId && section === 'settings' && <Card>
      <CardHeader><CardTitle>Eliminar la oferta</CardTitle><CardDescription>Se eliminan sus productos, su landing, su quiz, su checkout y sus traducciones. No se puede deshacer.</CardDescription></CardHeader>
      <CardContent className="space-y-3">
        {listed?.stores.length ? <p className="text-sm leading-6 text-muted-foreground">Esta oferta tiene {listed.stores.length} {listed.stores.length === 1 ? 'mercado abierto' : 'mercados abiertos'}. Eliminá primero cada uno desde su configuración.</p>
          : removing ? <div className="flex flex-wrap items-center gap-2" role="alertdialog" aria-label="Confirmar la eliminación">
            <p className="basis-full text-sm leading-6">¿Eliminar «{existing.name}» con todo su contenido?</p>
            <Button type="button" variant="destructive" disabled={removing === 'busy'} onClick={removeOffer}>{removing === 'busy' && <LoaderCircle className="animate-spin" aria-hidden="true" />}{removing === 'busy' ? 'Eliminando…' : 'Sí, eliminar'}</Button>
            <Button type="button" variant="outline" disabled={removing === 'busy'} onClick={() => setRemoving('')}>Cancelar</Button>
          </div>
          : <Button type="button" variant="outline" disabled={busy} onClick={() => setRemoving('confirm')}><Trash2 aria-hidden="true" />Eliminar oferta</Button>}
      </CardContent>
    </Card>}

    {offerId && section === 'post' && <Card>
      <CardHeader><CardTitle>Oferta post-compra</CardTitle><CardDescription>El adicional se cobra por separado. Con tarjeta guardada se puede comprar en un clic. Si el comprador lo rechaza, conserva sus accesos y puede girar la ruleta si está activa.</CardDescription></CardHeader>
      <CardContent className="space-y-5">
        {postProduct
          ? <p className="text-sm leading-6">Producto: <Link className="underline underline-offset-4" to={productPath(offerId, postProduct._id)}>{postProduct.name}</Link>. Su precio se carga en cada mercado; un mercado sin precio no la ofrece.</p>
          : <p className="text-sm leading-6 text-muted-foreground">Esta oferta todavía no tiene un producto de post-compra. <Link className="underline underline-offset-4" to={newProductPath(offerId, 'post_purchase')}>Agregarlo</Link></p>}
        <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
          <input type="checkbox" className="size-5 accent-primary" checked={form.postEnabled} onChange={event => set({ postEnabled: event.target.checked })} disabled={busy || (!postProduct && !form.postEnabled)} />
          Ofrecer un producto después de la compra
        </label>
        <p className="text-sm leading-6 text-muted-foreground">El nombre y la descripción se toman del producto. Los beneficios y el video se configuran en Post-compra del checkout. El descuento que se ofrece si el comprador responde «No, gracias» {form.postDownPercent ? `(hoy ${form.postDownPercent}%) ` : ''}se configura en <Link to={offerSectionPath(offerId, OFFER_SECTIONS.downsell)} className="underline">Downsell</Link>.</p>
        <Button asChild variant="outline" className="h-auto min-h-11 w-full whitespace-normal text-center sm:w-auto">
          <Link to={offerCheckoutPath(offerId, undefined, '#postPurchaseBenefits')} target="_blank" rel="noreferrer">
            Configurar detalles post compra <ExternalLink aria-hidden="true" />
            <span className="sr-only"> (se abre en otra pestaña)</span>
          </Link>
        </Button>
      </CardContent>
    </Card>}

    {offerId && section === 'downsell' && <>
      <Card>
        <CardHeader><CardTitle>Downsell del producto principal</CardTitle><CardDescription>Al intentar salir del checkout, el comprador puede pedir un descuento para el producto principal y sus bonos, sin extras. El aviso aparece hasta dos veces por pestaña y mercado.</CardDescription></CardHeader>
        <CardContent className="space-y-5">
          <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
            <input type="checkbox" className="size-5 accent-primary" checked={form.downEnabled} onChange={event => set({ downEnabled: event.target.checked })} disabled={busy} />
            Ofrecer un descuento al intentar salir
          </label>
          {form.downEnabled && <div className="grid gap-5">
            <Field label="Descuento %" hint={`${PERCENT_RANGE}, sobre el precio del producto principal de cada mercado.`}>{props => percentInput(props, form.downPercent, downPercent => set({ downPercent }))}</Field>
            <p className="text-sm leading-6">El popup y su página usan el idioma del mercado. Podés verlos en la pestaña Popups del checkout.</p>
            <VideoField label="Video VSL de la oferta (opcional)" hint="Se muestra en la página de la oferta con descuento. Vacío: sin video." value={form.downVideoUrl} onChange={downVideoUrl => set({ downVideoUrl })} disabled={busy} />
          </div>}
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle>Ruleta y descuentos de la oferta post-compra</CardTitle><CardDescription>Si el comprador responde «No, gracias», la página le muestra una ruleta que siempre cae en este descuento, el más alto de la rueda. El precio queda guardado en su compra. {POST_EMAIL_DESCRIPTION} Con los emails y el último descuento activos, a las {POST_FINAL_DELAY} se suman 10 puntos de descuento (10% si no había descuento).</CardDescription></CardHeader>
        <CardContent className="space-y-5">
          {form.postEnabled
            ? <Field label="Descuento % (opcional)" hint={`${PERCENT_RANGE}, sobre el precio de la oferta post-compra de cada mercado. Vacío: sin ruleta.`}>{props => percentInput(props, form.postDownPercent, postDownPercent => set({ postDownPercent }))}</Field>
            : <p className="text-sm leading-6 text-muted-foreground">Esta oferta no tiene la post-compra activa. Activala en <Link to={offerSectionPath(offerId, OFFER_SECTIONS.postPurchase)} className="underline">Oferta post-compra</Link> para configurar su downsell.</p>}
        </CardContent>
      </Card>
    </>}

    <ErrorAlert>{error}</ErrorAlert>
    <div className="flex flex-wrap items-center gap-3">
      <Button type="submit" size="lg" disabled={busy}>{busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}{busy ? 'Guardando…' : offerId ? 'Guardar cambios' : 'Crear oferta y cargar productos'}</Button>
      <p className="text-sm text-muted-foreground" role="status">{saved && <span className="inline-flex items-center gap-2"><Check className="size-4" aria-hidden="true" />Cambios guardados.</span>}</p>
    </div>
  </form></UploadContext.Provider>;
}
