import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { AppWindow, ArrowDown, ArrowLeft, ArrowUp, BookOpen, Gift, Pencil, Plus, Sparkles, Tag, Trash2 } from 'lucide-react';
import { api } from '@/lib/api.js';
import { errorText } from '@/lib/format.js';
import { offerPath, productsPath, offerLanguagesPath } from '@/lib/panel-routes.js';
import { findLanguage } from '../../shared/languages.js';
import { Button } from '@/components/ui/button';
import { EmptyState, ErrorAlert, PageSkeleton } from '@/components/Field.jsx';
import { CoverArt } from './ProductParts.jsx';

export const PRODUCT_ROLES = [
  { role: 'main', label: 'Producto principal', one: 'producto principal', icon: BookOpen, limit: 1, description: 'Lo que vende la oferta. Cada tienda le pone su precio.', empty: 'Falta el producto principal.' },
  { role: 'bonus', label: 'Bonos gratis', one: 'bono', icon: Gift, limit: 20, description: 'Se entregan sin costo con el producto principal.', empty: 'Sin bonos.' },
  { role: 'upsell', label: 'Extras en el checkout', one: 'extra', icon: Tag, limit: 10, description: 'Opcionales con precio propio. El comprador los suma al mismo pago, en este orden.', empty: 'Sin extras.' },
  { role: 'post_purchase', label: 'Oferta post-compra', one: 'producto de post-compra', icon: Sparkles, limit: 1, description: 'Se ofrece después del primer pago, con un segundo cobro.', empty: 'Sin producto de post-compra.' },
];

// The languages an offer sells in: the one it is written in and the ones of its stores.
export const offerLanguages = (offer, stores) => [...new Set([offer.sourceLanguage, ...stores.map(store => store.language)])];

// What a buyer of each language receives: an app's link works for every language; an e-book
// needs its file in each one.
function Delivery({ product, languages }) {
  if (product.type === 'app') return <p className="text-xs text-muted-foreground">Un link para todos los idiomas</p>;
  return <ul className="flex flex-wrap gap-1.5 text-xs">{languages.map(code => {
    const language = findLanguage(code);
    const has = product.files?.some(entry => entry.language === code && entry.deliverables.length > 0);
    return <li key={code} className="product-chip">
      <span aria-hidden="true">{language?.flag}</span>{language?.name ?? code}: {has ? 'archivo cargado' : <strong className="text-destructive">falta el archivo</strong>}
    </li>;
  })}</ul>;
}

// The products of one offer, by role. A product belongs to this offer only.
export default function ProductsPage() {
  const { offerId } = useParams();
  const offer = useQuery(api.offers.get, { id: offerId });
  const products = useQuery(api.products.list, { offerId, includePending: true });
  const stores = useQuery(api.stores.list, {})?.filter(store => store.offerId === offerId);
  const reorder = useMutation(api.products.reorder);
  const remove = useMutation(api.products.remove);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (offer === undefined || products === undefined || stores === undefined) return <PageSkeleton label="Cargando productos" />;
  if (!offer) return <EmptyState title="Esta oferta ya no existe" />;
  const languages = offerLanguages(offer, stores);
  const run = async action => {
    if (busy) return;
    setBusy(true); setError('');
    try { await action(); } catch (failure) { setError(errorText(failure, 'No se pudo guardar el cambio. Volvé a intentar.')); } finally { setBusy(false); }
  };
  const move = (items, index, step) => {
    const ids = items.map(product => product._id);
    [ids[index], ids[index + step]] = [ids[index + step], ids[index]];
    return run(() => reorder({ offerId, role: items[0].role, ids }));
  };

  return <section className="mx-auto max-w-4xl space-y-6" aria-labelledby="products-title">
    <div className="space-y-3">
      <Button asChild variant="ghost" className="-ml-3"><Link to={offerPath(offerId)}><ArrowLeft aria-hidden="true" />Inicio de la oferta</Link></Button>
      <h1 id="products-title" className="text-3xl font-semibold tracking-tight">Productos</h1>
      <p className="text-sm leading-6 text-muted-foreground">Los productos de «{offer.name}». Se cargan una vez para todas sus tiendas: cada e-book lleva un archivo por idioma, y el precio se define en cada tienda.</p>
    </div>
    <ErrorAlert>{error}</ErrorAlert>
    {PRODUCT_ROLES.map(({ role, label, one, icon: Icon, limit, description }) => {
      const items = products.filter(product => product.role === role);
      return <section key={role} className="product-panel" aria-labelledby={`role-${role}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h2 id={`role-${role}`} className="flex items-center gap-2 text-lg font-semibold tracking-tight"><Icon className="size-5 shrink-0 text-primary" aria-hidden="true" />{label}</h2>
            <p className="text-sm leading-6 text-muted-foreground">{description}</p>
          </div>
          {items.length < limit && <Button asChild variant={items.length ? 'outline' : 'default'}><Link to={`${productsPath(offerId)}/nuevo?rol=${role}`}><Plus aria-hidden="true" />Agregar {one}</Link></Button>}
        </div>
        {items.length === 0 ? <p className="text-sm text-muted-foreground">{role === 'main' ? 'Todavía no cargaste el producto principal: sin él la oferta no se puede vender.' : 'Ninguno.'}</p>
          : <ul className="space-y-3">{items.map((product, index) => <li key={product._id} className="flex flex-wrap items-center gap-4 rounded-xl border p-3">
            <CoverArt src={product.coverUrl} title={product.name} variant={product.type === 'app' ? 'tool' : 'book'} className="w-24 shrink-0 rounded-lg" />
            <div className="min-w-0 flex-1 space-y-2">
              <p className="flex flex-wrap items-center gap-2 font-medium break-words">{product.name}{product.type === 'app' && <span className="product-chip"><AppWindow className="size-3.5" aria-hidden="true" />App</span>}</p>
              <Delivery product={product} languages={languages} />
              {product.pendingLanguages?.map(code =>
                <Link className="block text-sm underline underline-offset-4" key={code} to={offerLanguagesPath(offerId, code)}>
                  Traducción pendiente en {findLanguage(code)?.name.toLowerCase()} · Revisar o reintentar
                </Link>)}

            </div>
            <div className="flex shrink-0 items-center gap-1">
              {items.length > 1 && <>
                <Button type="button" variant="ghost" size="icon" disabled={busy || index === 0} aria-label={`Subir ${product.name}`} onClick={() => move(items, index, -1)}><ArrowUp aria-hidden="true" /></Button>
                <Button type="button" variant="ghost" size="icon" disabled={busy || index === items.length - 1} aria-label={`Bajar ${product.name}`} onClick={() => move(items, index, 1)}><ArrowDown aria-hidden="true" /></Button>
              </>}
              <Button asChild variant="outline"><Link to={`${productsPath(offerId)}/${product._id}`}><Pencil aria-hidden="true" />Editar<span className="sr-only"> {product.name}</span></Link></Button>
              <Button type="button" variant="ghost" size="icon" className="text-muted-foreground hover:text-destructive" disabled={busy} aria-label={`Quitar ${product.name}`}
                onClick={() => { if (window.confirm(`¿Quitar «${product.name}» de la oferta? También se borran sus precios en cada tienda.`)) run(() => remove({ id: product._id })); }}><Trash2 aria-hidden="true" /></Button>
            </div>
          </li>)}</ul>}
      </section>;
    })}
  </section>;
}
