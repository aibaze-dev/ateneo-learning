import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { AppWindow, ArrowDown, ArrowLeft, ArrowUp, Check, Copy, Pencil, Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api.js';
import { errorText } from '@/lib/format.js';
import { newProductPath, offerLanguagesPath, offerPath, productPath } from '@/lib/panel-routes.js';
import { findLanguage, languageLabel } from '../../../shared/languages.js';
import { storeProductDeliverables } from '../../../shared/product-copy.js';
import { IMPORT_FOLDER_MAX, importFolderError, importPath, productImportPrompt } from '../../../shared/product-import.js';
import { usePromptCopy } from '../media/usePromptCopy.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { EmptyState, ErrorAlert, Field, PageSkeleton } from '@/components/Field.jsx';
import { CoverArt } from './ProductParts.jsx';
import { PRODUCT_ROLES } from './product-roles.js';

// The languages an offer sells in: the one it is written in and the ones of its stores.
export const offerLanguages = (offer, stores) => [...new Set([offer.sourceLanguage, ...stores.map(store => store.language)])];

// Whether a buyer of that language has something to receive from the product.
const hasFile = (product, language) => storeProductDeliverables(product, language).length > 0;

// What a buyer of each language receives: an app's link works for every language; an e-book
// needs its file in each one.
function Delivery({ product, languages }) {
  if (product.type === 'app') return <p className="text-xs text-muted-foreground">Un link para todos los idiomas</p>;
  return <ul className="flex flex-wrap gap-1.5 text-xs">{languages.map(code => {
    const language = findLanguage(code);
    const has = hasFile(product, code);
    return <li key={code} className="product-chip">
      <span aria-hidden="true">{language?.flag}</span>{language?.name ?? code}: {has ? 'archivo cargado' : <strong className="text-destructive">falta el archivo</strong>}
    </li>;
  })}</ul>;
}

// The markets a prompt can load products in, the original one first, with what each still lacks.
// The original market creates the products; any other adds its language to the ones that exist,
// so it has nothing to load while the offer has no products or once every e-book has its file.
export function importMarkets(offer, stores, products) {
  const ebooks = products.filter(product => product.type !== 'app');
  return stores.map(store => {
    const original = store.language === offer.sourceLanguage;
    const loaded = ebooks.filter(product => hasFile(product, store.language)).length;
    const pending = ebooks.length - loaded;
    const status = original ? (products.length ? `${products.length} ${products.length === 1 ? 'cargado' : 'cargados'}` : 'sin productos')
      : !ebooks.length ? 'primero cargá el original' : pending ? `${pending === 1 ? 'falta' : 'faltan'} ${pending} de ${ebooks.length}` : 'completo';
    return { storeId: store._id, language: store.language, original, loaded, pending, disabled: !original && (!ebooks.length || !pending), status };
  }).sort((a, b) => Number(b.original) - Number(a.original));
}

// What the seller tells the prompt before copying it: the market whose language the agent loads
// and the offer's folder in the agent's project, which the offer remembers.
export function ProductImportForm({ offer, markets, products, onSaveFolder }) {
  const prompts = usePromptCopy();
  // The first load while there are no products; after that, the first language still to load.
  const [storeId, setStoreId] = useState(() => ((products.length && markets.find(market => !market.original && !market.disabled)) || markets[0]).storeId);
  const [folder, setFolder] = useState(offer.importFolder ?? offer.name);
  const [error, setError] = useState('');
  const market = markets.find(item => item.storeId === storeId) ?? markets[0];
  const language = languageLabel(market.language);
  const invalid = importFolderError(folder);
  const label = item => `${findLanguage(item.language)?.flag ?? ''} ${findLanguage(item.language)?.name ?? item.language}${item.original ? ' · original' : ''} · ${item.status}`;
  function copy() {
    setError('');
    // The copy starts with the click; the folder is saved alongside it.
    prompts.copy('import', upload => productImportPrompt({ upload, storeId: market.storeId, offerName: offer.name, folder, language: market.language, original: offer.sourceLanguage,
      // An app has no file to load: only the first load lists it, among what the offer already has.
      products: products.filter(product => market.original || product.type !== 'app').map(product => ({ id: product._id, role: product.role, name: product.name,
        hasFile: hasFile(product, market.language) })) }));
    if (folder.trim() !== (offer.importFolder ?? '')) onSaveFolder(folder.trim()).catch(failure => setError(errorText(failure, 'No se pudo guardar la carpeta en la oferta.')));
  }
  return <div className="grid gap-5">
    <div className="grid gap-2 pr-8">
      <DialogTitle className="text-xl">Importar productos</DialogTitle>
      <DialogDescription className="text-sm leading-6">Elegí qué idioma cargar y de qué carpeta. El prompt se copia para pegarlo en el agente que tiene los archivos de la oferta.</DialogDescription>
    </div>
    <Field label="Idioma" hint={market.original
      ? (products.length ? `Crea en ${language} los productos que falten. Los ${products.length} que ya están no se duplican.` : `Crea los productos de la oferta en ${language}, su idioma original.`)
      : `Agrega a cada producto su PDF, su imagen, su nombre y su descripción en ${language}.${market.loaded ? ` ${market.loaded === 1 ? 'El que ya tiene' : `Los ${market.loaded} que ya tienen`} archivo en ${language} no se ${market.loaded === 1 ? 'toca' : 'tocan'}.` : ''}`}>
      {props => <NativeSelect {...props} value={market.storeId} onChange={event => setStoreId(event.target.value)} disabled={Boolean(prompts.copying)}>
        {markets.map(item => <option key={item.storeId} value={item.storeId} disabled={item.disabled}>{label(item)}</option>)}
      </NativeSelect>}
    </Field>
    <Field label="Carpeta de la oferta en el cerebro" error={folder.trim() ? invalid : ''} hint={invalid ? 'El nombre de la carpeta de esta oferta en el proyecto del agente.' : `El agente lee ${importPath(folder, market.language)}. Queda guardada en la oferta.`}>
      {props => <Input {...props} value={folder} onChange={event => setFolder(event.target.value)} maxLength={IMPORT_FOLDER_MAX} placeholder="nombre-de-la-oferta" disabled={Boolean(prompts.copying)} />}
    </Field>
    <ErrorAlert>{prompts.error || error}</ErrorAlert>
    <Button type="button" onClick={copy} disabled={Boolean(prompts.copying) || Boolean(invalid) || market.disabled}>
      {prompts.copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{prompts.copying ? 'Preparando prompt…' : prompts.copied ? 'Prompt copiado' : 'Copiar prompt'}
    </Button>
  </div>;
}

// Loading the products of the offer with the seller's agent (shared/product-import.js): the
// prompt goes to the agent that has the files, and the products appear here once it is done.
// It needs the original market, whose language the products are written in.
export function ProductImport({ offer, stores, products, onSaveFolder }) {
  const [open, setOpen] = useState(false);
  const markets = importMarkets(offer, stores, products);
  const ready = markets[0]?.original;
  const language = languageLabel(offer.sourceLanguage);
  return <section className="product-panel gap-4" aria-labelledby="products-import">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div className="w-full space-y-1 sm:w-auto sm:min-w-0 sm:flex-1">
        <h2 id="products-import" className="text-lg font-semibold tracking-tight">Importar productos</h2>
        <p className="text-sm leading-6 text-muted-foreground">{ready
          ? 'Para cargar todos de una vez, o sumarles otro idioma, copiá el prompt y pegalo en el agente que tiene los archivos de la oferta: sube cada PDF con su imagen y los deja acá. Lo que ya está no se duplica ni se pisa, y los precios se cargan después en cada mercado.'
          : `Para cargar los productos con un prompt, abrí primero el mercado en ${language}, el idioma original de la oferta.`}</p>
      </div>
      {ready && <Button type="button" variant="outline" onClick={() => setOpen(true)}><Copy aria-hidden="true" />Importar con un prompt</Button>}
    </div>
    {ready && <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent>{open && <ProductImportForm offer={offer} markets={markets} products={products} onSaveFolder={onSaveFolder} />}</DialogContent>
    </Dialog>}
  </section>;
}

// The products of one offer, by role. A product belongs to this offer only.
export default function ProductsPage() {
  const { offerId } = useParams();
  const offer = useQuery(api.offers.get, { id: offerId });
  const products = useQuery(api.products.list, { offerId, includePending: true });
  const stores = useQuery(api.stores.list, {})?.filter(store => store.offerId === offerId);
  const reorder = useMutation(api.products.reorder);
  const remove = useMutation(api.products.remove);
  const saveOffer = useMutation(api.offers.update);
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
      <p className="text-sm leading-6 text-muted-foreground">Los productos de «{offer.name}». Se cargan una vez para todos sus mercados: cada uno tiene su portada, su nombre y su descripción por idioma, los e-books también su archivo, y el precio se define en cada mercado.</p>
    </div>
    <ErrorAlert>{error}</ErrorAlert>
    <ProductImport offer={offer} stores={stores} products={products} onSaveFolder={importFolder => saveOffer({ id: offerId, importFolder })} />
    {PRODUCT_ROLES.map(({ role, title, singular, icon: Icon, limit, description }) => {
      const items = products.filter(product => product.role === role);
      return <section key={role} className="product-panel" aria-labelledby={`role-${role}`}>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h2 id={`role-${role}`} className="flex items-center gap-2 text-lg font-semibold tracking-tight"><Icon className="size-5 shrink-0 text-primary" aria-hidden="true" />{title}</h2>
            <p className="text-sm leading-6 text-muted-foreground">{description}</p>
          </div>
          {items.length < limit && <Button asChild variant={items.length ? 'outline' : 'default'}><Link to={newProductPath(offerId, role)}><Plus aria-hidden="true" />Agregar {singular}</Link></Button>}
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
              <Button asChild variant="outline"><Link to={productPath(offerId, product._id)}><Pencil aria-hidden="true" />Editar<span className="sr-only"> {product.name}</span></Link></Button>
              <Button type="button" variant="ghost" size="icon" className="text-muted-foreground hover:text-destructive" disabled={busy} aria-label={`Quitar ${product.name}`}
                onClick={() => { if (window.confirm(`¿Quitar «${product.name}» de la oferta? También se borran sus precios en cada mercado.`)) run(() => remove({ id: product._id })); }}><Trash2 aria-hidden="true" /></Button>
            </div>
          </li>)}</ul>}
      </section>;
    })}
  </section>;
}
