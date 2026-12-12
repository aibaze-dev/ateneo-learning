import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAction, useMutation, useQuery } from 'convex/react';
import { ArrowRight, CircleCheck, CircleDashed, Languages, LoaderCircle, Plus } from 'lucide-react';
import { api } from '@/lib/api.js';
import { errorText } from '@/lib/format.js';
import { offerPath, offersPath, productsPath, storePath } from '@/lib/panel-routes.js';
import { STORE_LANGUAGES, findLanguage } from '../../shared/languages.js';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ErrorAlert, PageSkeleton } from '@/components/Field.jsx';
import { MarketLabel } from './StoreWorkspace.jsx';
import { MarketFields, marketArgs, marketCurrency, useMarketCurrencies } from './MarketFields.jsx';
import { PRODUCT_ROLES } from './ProductsPage.jsx';

// Opening a market: the offer in a language and a currency. In a language the offer does not
// speak yet, its landing, quiz and checkout are translated right away; in one it already has,
// only the prices are left. Language and currency do not change afterwards.
function OpenMarket({ offer, markets }) {
  const navigate = useNavigate();
  const create = useMutation(api.stores.create);
  const translate = useAction(api.translations.translatePending);
  const { ready, currencies, suggested } = useMarketCurrencies();
  const [form, setForm] = useState(null);
  const [phase, setPhase] = useState('');
  const [error, setError] = useState('');
  const [opened, setOpened] = useState(null);
  if (!ready) return null;
  if (!form) return <Button type="button" onClick={() => setForm({ language: STORE_LANGUAGES.find(item => !markets.some(market => market.language === item.code))?.code ?? offer.sourceLanguage, currency: '', subdomain: '' })}><Plus aria-hidden="true" />Abrir un mercado</Button>;
  const busy = Boolean(phase);
  const currency = marketCurrency(form, suggested);
  // The market this form just opened is in the list too: it is not one the offer already had.
  const others = markets.filter(market => market.storeId !== opened);
  const taken = others.some(market => market.language === form.language && market.currency === currency);
  const known = form.language === offer.sourceLanguage || others.some(market => market.language === form.language);
  const name = findLanguage(form.language)?.name.toLowerCase() ?? form.language;
  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setError('');
    let storeId = opened;
    try {
      if (!storeId) {
        setPhase('opening');
        storeId = await create({ offerId: offer._id, ...marketArgs(form, suggested) });
        setOpened(storeId);
      }
      // A language the offer already sells in has its translation: nothing is asked again.
      if (form.language !== offer.sourceLanguage) { setPhase('translating'); await translate({ offerId: offer._id, language: form.language }); }
      navigate(`${storePath(storeId)}/precios`);
    } catch (failure) {
      setError(storeId
        ? `El mercado quedó abierto, pero no se pudo traducir. ${errorText(failure, '')} Podés reintentar acá o desde Idiomas.`
        : errorText(failure, 'No se pudo abrir el mercado. Volvé a intentar.'));
      setPhase('');
    }
  }
  return <form onSubmit={submit} className="grid gap-4 rounded-xl border p-4 sm:grid-cols-2" aria-busy={busy}>
    <h3 className="text-sm font-semibold sm:col-span-2">Abrir un mercado</h3>
    <MarketFields market={form} onChange={change => setForm(current => ({ ...current, ...change }))} currencies={currencies} suggested={suggested} disabled={busy || Boolean(opened)} />
    <p className="text-sm leading-6 text-muted-foreground sm:col-span-2">{known
      ? `La oferta ya está en ${name}: este mercado usa los mismos textos y archivos. Solo vas a cargar sus precios.`
      : `Al abrirlo se traducen a ${name} la landing, el quiz, el checkout y los productos. Después cargás sus precios y el archivo de cada e-book en ${name}.`}</p>
    {taken && !opened && <p className="text-sm text-destructive sm:col-span-2" role="alert">Esta oferta ya tiene un mercado en ese idioma y esa moneda.</p>}
    <div className="sm:col-span-2"><ErrorAlert>{error}</ErrorAlert></div>
    <div className="flex flex-wrap items-center gap-2 sm:col-span-2">
      <Button type="submit" disabled={busy || (taken && !opened)}>{busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}{phase === 'opening' ? 'Abriendo…' : phase === 'translating' ? `Traduciendo a ${name}…` : opened ? 'Reintentar la traducción' : 'Abrir mercado'}</Button>
      {opened ? <Button asChild variant="outline"><Link to={`${storePath(opened)}/precios`}>Seguir sin traducir</Link></Button>
        : <Button type="button" variant="ghost" disabled={busy} onClick={() => setForm(null)}>Cancelar</Button>}
      {phase === 'translating' && <p className="text-sm text-muted-foreground" role="status">Puede tardar uno o dos minutos. No cierres esta página.</p>}
    </div>
  </form>;
}

// One market of the offer with what it still needs before it sells well.
function MarketRow({ market, offerId }) {
  const translate = useAction(api.translations.translatePending);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const language = findLanguage(market.language)?.name.toLowerCase() ?? market.language;
  // Without an address nobody can reach the store, whatever else it has.
  const ready = market.problems.length === 0 && market.pendingTexts === 0 && Boolean(market.subdomain);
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
        <Badge variant={market.status === 'active' ? 'secondary' : 'outline'}>{market.status === 'active' ? 'Activa' : 'Borrador'}</Badge>
        <Button asChild variant="outline"><Link to={`${storePath(market.storeId)}/precios`}>Precios</Link></Button>
        <Button asChild><Link to={storePath(market.storeId)}>Entrar<ArrowRight aria-hidden="true" /></Link></Button>
      </div>
    </div>
    {ready ? <p className="flex items-center gap-2 text-sm text-muted-foreground"><CircleCheck className="size-4 shrink-0 text-primary" aria-hidden="true" />{market.status === 'active' ? 'Lista y vendiendo.' : 'No le falta nada: activala desde su configuración.'}</p>
      : <ul className="space-y-1.5 text-sm text-muted-foreground">
        {market.problems.map((problem, index) => <li key={index} className="flex items-start gap-2"><CircleDashed className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{problem}</li>)}
        {!market.subdomain && <li className="flex items-start gap-2"><CircleDashed className="mt-0.5 size-4 shrink-0" aria-hidden="true" /><span>Falta su dirección pública. <Link className="underline underline-offset-4" to={`${storePath(market.storeId)}/configuracion`}>Definir el subdominio</Link></span></li>}
        {market.pendingTexts > 0 && <li className="flex flex-wrap items-center gap-2"><Languages className="size-4 shrink-0" aria-hidden="true" />
          <span>{market.pendingTexts} {market.pendingTexts === 1 ? 'texto sin traducir' : 'textos sin traducir'} a {language}: se {market.pendingTexts === 1 ? 'muestra' : 'muestran'} en el idioma original.</span>
          <Button type="button" size="sm" variant="outline" disabled={busy} onClick={translatePending}>{busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}{busy ? 'Traduciendo…' : 'Traducir ahora'}</Button>
          <Link className="underline underline-offset-4" to={`${offerPath(offerId)}/idiomas?idioma=${market.language}`}>Revisar</Link>
        </li>}
      </ul>}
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
  // Where a market is activated: the first one that is not active yet.
  const inactive = markets.find(market => market.status !== 'active') ?? original;
  const checks = [
    { label: 'Producto principal cargado', done: Boolean(main), to: productsPath(offerId) },
    { label: 'Precios en el primer mercado', done: Boolean(original?.priced), to: original ? `${storePath(original.storeId)}/precios` : offerPath(offerId) },
    { label: 'Landing, quiz o checkout publicados', done: markets.some(market => market.published), to: original ? `${storePath(original.storeId)}/landings` : offerPath(offerId) },
    { label: 'Un mercado activo', done: markets.some(market => market.status === 'active'), to: inactive ? `${storePath(inactive.storeId)}/configuracion` : offerPath(offerId) },
    { label: 'Meta Pixel configurado', done: offer.tracking.metaPixelIds.length > 0, optional: true, to: `${offerPath(offerId)}/configuracion` },
  ];
  return <div className="space-y-7">
    <div className="space-y-2">
      <p className="text-xs font-semibold tracking-[0.16em] text-muted-foreground uppercase">Oferta</p>
      <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">{offer.name}</h1>
      <p className="text-sm leading-6 text-muted-foreground">Se arma una vez, en su primer mercado. Cada mercado que abrís la vende en su idioma y su moneda, con la landing, el quiz y el checkout ya traducidos.</p>
    </div>
    <div className="dashboard-columns">
      <div className="space-y-6">
        <section className="dashboard-card space-y-4 p-5 sm:p-7" aria-labelledby="markets-heading">
          <h2 id="markets-heading" className="text-lg font-semibold">Mercados</h2>
          {markets.length === 0
            ? <p className="text-sm leading-6 text-muted-foreground">Todavía no abriste ningún mercado. Un mercado es la oferta en un idioma y una moneda, con su dirección y sus precios.</p>
            : <ul className="divide-y border-y">{markets.map(market => <MarketRow key={market.storeId} market={market} offerId={offerId} />)}</ul>}
          <OpenMarket offer={offer} markets={markets} />
        </section>
        <section className="dashboard-card p-5 sm:p-7" aria-labelledby="products-heading">
          <div className="flex flex-wrap items-center justify-between gap-3"><h2 id="products-heading" className="text-lg font-semibold">Productos</h2><Button asChild variant="outline"><Link to={productsPath(offerId)}>Gestionar productos</Link></Button></div>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">{PRODUCT_ROLES.map(({ role, label, icon: Icon, empty }) => {
            const items = products.filter(product => product.role === role);
            return <div key={role} className="min-w-0 rounded-xl border p-4">
              <p className="flex items-center gap-2 text-sm font-semibold"><Icon className="size-4 shrink-0 text-primary" aria-hidden="true" />{label}</p>
              {items.length ? <ul className="mt-2 divide-y">{items.map(product => <li key={product._id} className="py-2 text-sm"><Link className="break-words underline decoration-border underline-offset-4 hover:text-primary" to={`${productsPath(offerId)}/${product._id}`}>{product.name}</Link></li>)}</ul> : <p className="py-2 text-sm text-muted-foreground">{empty}</p>}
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
