import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAction, useMutation, useQuery } from 'convex/react';
import { ArrowRight, CircleCheck, CircleDashed, Languages, LoaderCircle, Plus } from 'lucide-react';
import { api } from '@/lib/api.js';
import { errorText } from '@/lib/format.js';
import { OFFER_SECTIONS, STORE_SECTIONS, marketEntryPath, offerPath, offerSectionPath, offersPath, productPath, productsPath, storePath, storeSectionPath } from '@/lib/panel-routes.js';
import { STORE_LANGUAGES, languageLabel } from '../../../shared/languages.js';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ErrorAlert, PageSkeleton } from '@/components/Field.jsx';
import { MarketChecklist } from './MarketChecklist.jsx';
import { marketStatus, taskSummary } from './market-status.js';
import { MarketLabel } from '../PanelContext.jsx';
import { MarketFields, marketArgs } from './MarketFields.jsx';
import { PRODUCT_ROLES } from '../products/product-roles.js';
import OpenMarketDialog from './OpenMarketDialog.jsx';

// Opening a market: the offer in a language it does not sell in yet, which does not change
// afterwards. Its prices are in the base currency, and it starts with the ones of the offer's
// original market (stores.create).
// Once it is created, a dialog takes over: it translates the offer into a language it does not
// speak yet and asks for the price and the texts of the main product (OpenMarketDialog).
function OpenMarket({ offer, markets, products }) {
  const create = useMutation(api.stores.create);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [opened, setOpened] = useState(null);
  const taken = markets.map(market => market.language);
  const free = STORE_LANGUAGES.find(item => !taken.includes(item.code));
  const dialog = opened && <OpenMarketDialog key={opened.storeId} offer={offer} market={opened} products={products} onClose={() => setOpened(null)} />;
  if (!form) return <>
    {free && <Button type="button" onClick={() => { setError(''); setForm({ language: taken.includes(offer.sourceLanguage) ? free.code : offer.sourceLanguage, subdomain: '' }); }}><Plus aria-hidden="true" />Abrir un mercado</Button>}
    {dialog}
  </>;
  // The offer is already written in its own language: nothing is translated there.
  const known = form.language === offer.sourceLanguage;
  const name = languageLabel(form.language);
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setError(''); setBusy(true);
    try {
      const market = marketArgs(form);
      const storeId = await create({ offerId: offer._id, ...market });
      setOpened({ storeId, language: market.language, known });
      setForm(null);
    } catch (failure) { setError(errorText(failure, 'No se pudo abrir el mercado. Volvé a intentar.')); }
    finally { setBusy(false); }
  }
  return <form onSubmit={submit} className="grid gap-4 rounded-xl border p-4 sm:grid-cols-2" aria-busy={busy}>
    <h3 className="text-sm font-semibold sm:col-span-2">Abrir un mercado</h3>
    <MarketFields market={form} onChange={change => setForm(current => ({ ...current, ...change }))} taken={taken} disabled={busy} />
    <p className="text-sm leading-6 text-muted-foreground sm:col-span-2">{known
      ? `La oferta ya está en ${name}: este mercado usa los mismos textos y archivos. Al abrirlo te pedimos su precio.`
      : `Al abrirlo se traducen a ${name} el checkout y los productos, y el mercado recibe su propio quiz, traducido desde el original. ${markets.some(market => market.source) ? 'El checkout es compartido y los precios iniciales se copian del mercado original. Mientras se traduce, revisás el precio y los textos del producto principal.' : 'Mientras se traduce, cargás el precio y los textos del producto principal.'}`}</p>
    <div className="sm:col-span-2"><ErrorAlert>{error}</ErrorAlert></div>
    <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
      <Button type="submit" disabled={busy}>{busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}{busy ? 'Abriendo…' : 'Abrir mercado'}</Button>
      <Button type="button" variant="ghost" disabled={busy} onClick={() => setForm(null)}>Cancelar</Button>
    </div>
  </form>;
}

// One market of the offer with what it still needs before it sells well.
function MarketRow({ market, offerId }) {
  const translate = useAction(api.translations.translatePending);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const tasks = marketStatus(market, offerId);
  async function translatePending() {
    setBusy(true); setError('');
    try { await translate({ offerId, language: market.language }); } catch (failure) { setError(errorText(failure, 'No se pudo traducir. Volvé a intentar.')); } finally { setBusy(false); }
  }
  return <li className="space-y-3 py-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0">
        <p className="flex flex-wrap items-center gap-2 font-medium"><MarketLabel store={market} />{market.source && <Badge variant="outline">Original</Badge>}</p>
        <p className="mt-1 text-sm text-muted-foreground">{market.subdomain || 'Sin dirección'}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={tasks.selling ? 'secondary' : 'outline'}>{taskSummary(tasks)}</Badge>
        <Button asChild variant="outline"><Link to={storeSectionPath(market.storeId, STORE_SECTIONS.prices)}>Precios</Link></Button>
        <Button asChild><Link to={marketEntryPath(market.storeId)}>Entrar<ArrowRight aria-hidden="true" /></Link></Button>
      </div>
    </div>
    <MarketChecklist tasks={tasks} />
    {market.pendingTexts > 0 && <Button type="button" variant="outline" disabled={busy} onClick={translatePending}>
      {busy ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Languages aria-hidden="true" />}
      {busy ? 'Traduciendo…' : 'Traducir ahora'}
    </Button>}
    {error && <p className="text-sm text-destructive" role="alert">{error}</p>}
  </li>;
}

export default function OfferDashboardPage() {
  const { offerId } = useParams();
  const offer = useQuery(api.offers.get, { id: offerId });
  const products = useQuery(api.products.list, { offerId });
  const markets = useQuery(api.offers.checklist, { id: offerId });
  if (offer === undefined || products === undefined || markets === undefined) return <PageSkeleton label="Cargando oferta" />;
  if (!offer || !markets) return <EmptyState title="Esta oferta ya no existe"><Button asChild variant="outline"><Link to={offersPath}>Ver ofertas</Link></Button></EmptyState>;
  const main = products.find(product => product.role === 'main');
  const original = markets.find(market => market.source);
  // The step leads to the first market that does not sell yet.
  const sells = market => marketStatus(market, offerId).selling;
  const pending = markets.find(market => !sells(market));
  const checks = [
    { label: 'Producto principal cargado', done: Boolean(main), to: productsPath(offerId) },
    { label: 'Precios en el primer mercado', done: Boolean(original?.priced), to: original ? storeSectionPath(original.storeId, STORE_SECTIONS.prices) : offerPath(offerId) },
    { label: 'Landing, quiz o checkout publicados', done: markets.some(market => market.published), to: original ? storeSectionPath(original.storeId, STORE_SECTIONS.landings) : offerPath(offerId) },
    { label: 'Un mercado vendiendo', done: markets.some(sells), to: pending ? storePath(pending.storeId) : offerPath(offerId) },
    { label: 'Meta Pixel configurado', done: offer.tracking.metaPixelIds.length > 0, optional: true, to: offerSectionPath(offerId, OFFER_SECTIONS.settings) },
  ];
  return <div className="space-y-7">
    <div className="space-y-2">
      <p className="text-xs font-semibold tracking-[0.16em] text-muted-foreground uppercase">Oferta</p>
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{offer.name}</h1>
      <p className="text-sm leading-6 text-muted-foreground">Los productos y el checkout se arman una vez y se traducen solos. Cada mercado que abrís la vende en su idioma, con su propio quiz, su landing, sus precios y su dirección.</p>
    </div>
    <div className="dashboard-columns">
      <div className="space-y-6">
        <section className="dashboard-card space-y-4 p-5 sm:p-7" aria-labelledby="markets-heading">
          <h2 id="markets-heading" className="text-lg font-semibold">Mercados</h2>
          {markets.length === 0
            ? <p className="text-sm leading-6 text-muted-foreground">Todavía no abriste ningún mercado. Un mercado es la oferta en un idioma, con su dirección y sus precios.</p>
            : <ul className="divide-y border-y">{markets.map(market => <MarketRow key={market.storeId} market={market} offerId={offerId} />)}</ul>}
          <OpenMarket offer={offer} markets={markets} products={products} />
        </section>
        <section className="dashboard-card p-5 sm:p-7" aria-labelledby="products-heading">
          <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="products-heading" className="text-lg font-semibold">Productos</h2><Button asChild variant="outline"><Link to={productsPath(offerId)}>Gestionar productos</Link></Button></div>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">{PRODUCT_ROLES.map(({ role, title, icon: Icon, empty }) => {
            const items = products.filter(product => product.role === role);
            return <div key={role} className="min-w-0 rounded-xl border p-4">
              <p className="flex items-center gap-2 text-sm font-semibold"><Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />{title}</p>
              {items.length ? <ul className="mt-2 divide-y">{items.map(product => <li key={product._id} className="py-2 text-sm"><Link className="break-words underline decoration-border underline-offset-4 hover:text-primary" to={productPath(offerId, product._id)}>{product.name}</Link></li>)}</ul> : <p className="py-2 text-sm text-muted-foreground">{empty}</p>}
            </div>;
          })}</div>
        </section>
      </div>
      <section className="dashboard-card space-y-5 self-start p-5 sm:p-6" aria-labelledby="setup-heading">
        <div><h2 id="setup-heading" className="text-base font-semibold">La oferta, paso a paso</h2><p className="mt-2 text-xs leading-6 text-muted-foreground">Lo básico para empezar a vender.</p></div>
        <ul className="space-y-1">{checks.map(item => <li key={item.label}><Link to={item.to} className="flex min-h-12 items-center gap-3 rounded-lg px-2 text-sm hover:bg-accent">
          {item.done ? <CircleCheck className="size-5 shrink-0 text-primary" aria-hidden="true" /> : <CircleDashed className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />}
          <span className="flex-1">{item.label}{item.optional && <span className="block text-xs text-muted-foreground">Opcional</span>}</span>
          <span className="sr-only">{item.done ? 'Completado' : 'Pendiente'}</span><ArrowRight className="size-3.5 text-muted-foreground" aria-hidden="true" />
        </Link></li>)}</ul>
      </section>
    </div>
  </div>;
}
