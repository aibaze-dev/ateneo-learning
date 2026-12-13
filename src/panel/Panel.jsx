const LandingsPage = lazy(() => import('./LandingsPage.jsx'));
const QuizEditor = lazy(() => import('./QuizEditor.jsx'));
const CustomLandingPage = lazy(() => import('./CustomLandingPage.jsx'));
const QuizContacts = lazy(() => import('./QuizContacts.jsx'));
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, matchPath, useLocation, useNavigate } from 'react-router-dom';
import { useConvexAuth, useQuery } from 'convex/react';
import { DropdownMenu } from 'radix-ui';
import { ArrowUpRight, BadgePercent, Bell, CircleAlert, LifeBuoy, BarChart3, BookOpen, Check, ChevronDown, CreditCard, LayoutDashboard, Globe, Languages, LayoutGrid, LoaderCircle, LogOut, Menu, MailX, PanelTop, Plus, Settings2, ShoppingBag, ShoppingCart, Sparkles, Tag, X } from 'lucide-react';
import brand from '@/config/brandData.json';
import { api } from '@/lib/api.js';
import { authClient } from '@/lib/auth-client.js';
import { offerPath, offersPath, storePath, storeSwitchPath } from '@/lib/panel-routes.js';
import { findLanguage } from '../../shared/languages.js';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import ErrorBoundary from '@/components/ErrorBoundary.jsx';
import { InternalTheme, ThemeToggle } from '@/components/InternalTheme.jsx';
import { EmptyState, ErrorAlert, PageSkeleton } from '@/components/Field.jsx';
import { StoreWorkspaceContext } from './StoreWorkspace.jsx';
import OfferLanguagesPage from './OfferLanguagesPage.jsx';
import GlobalResourcesPage, { globalResources } from './GlobalResourcesPage.jsx';
import ProductsPage from './ProductsPage.jsx';
import LanguagesPage from './LanguagesPage.jsx';
import ProductFormPage from './ProductFormPage.jsx';
import OffersPage from './OffersPage.jsx';
import OfferFormPage from './OfferFormPage.jsx';
import OfferDashboardPage from './OfferDashboardPage.jsx';
import StorePricesPage from './StorePricesPage.jsx';
import StoreSettingsPage from './StoreSettingsPage.jsx';
import LandingEditPage from './LandingEditPage.jsx';
import LandingPreviewPage from './LandingPreviewPage.jsx';
import OrdersPage from './OrdersPage.jsx';
import StoreDashboardPage from './StoreDashboardPage.jsx';
import StoreCheckoutPage from './StoreCheckoutPage.jsx';
import ChangePasswordDialog from './ChangePasswordDialog.jsx';
const StoreAnalyticsPage = lazy(() => import('./StoreAnalyticsPage.jsx'));
const SupportInboxPage = lazy(() => import('./SupportInboxPage.jsx'));
const FailedCheckoutsPage = lazy(() => import('./FailedCheckoutsPage.jsx'));

// The offer: what is sold, once. Its sections live under /panel/ofertas/:offerId. The landing,
// the quiz and the checkout are not here: they belong to each market, under its own sections.
const OFFER_NAV = { id: 'offer', label: 'Oferta', items: [
  { path: '', label: 'Inicio y mercados', icon: LayoutDashboard },
  { path: 'productos', label: 'Productos', icon: BookOpen },
  { path: 'idiomas', label: 'Idiomas', icon: Languages, badge: 'languages' },
  { path: 'post-compra', label: 'Oferta post-compra', icon: Sparkles },
  { path: 'downsell', label: 'Downsell', icon: BadgePercent },
  { path: 'configuracion', label: 'Configuración', icon: Settings2 },
] };
// One store of the offer: a market, with its prices, its links and its sales.
const NAV_GROUPS = [
  { id: 'overview', label: 'Tienda', items: [
    { path: '', label: 'Inicio', icon: LayoutDashboard },
    { path: 'precios', label: 'Precios', icon: Tag },
    { path: 'analiticas', label: 'Analíticas', icon: BarChart3 },
  ] },
  { id: 'experience', label: 'Experiencia de compra', items: [
    { path: 'landings', label: 'Landings', icon: PanelTop },
    { path: 'checkout', label: 'Checkout', icon: CreditCard },
  ] },
  { id: 'management', label: 'Gestión', items: [
    { path: 'contactos', label: 'Contactos y respuestas', icon: BookOpen },
    { path: 'cobros', label: 'Cobros y entregas', icon: ShoppingCart },
    { path: 'fallidos', label: 'Checkouts fallidos', icon: MailX },
    { path: 'soporte', label: 'Soporte', icon: LifeBuoy, badge: 'support' },
    { path: 'configuracion', label: 'Configuración', icon: Settings2 },
  ] },
];
const SECTIONS = NAV_GROUPS.flatMap(group => group.items);
const BADGE_LABELS = { support: 'abiertas', languages: 'textos sin traducir' };

function SignOutButton() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function signOut() {
    setBusy(true); setError('');
    try {
      const result = await authClient.signOut();
      if (result.error) setError('No se pudo cerrar la sesión. Volvé a intentar.');
    } catch { setError('No se pudo conectar. Volvé a intentar.'); }
    finally { setBusy(false); }
  }
  return <>
    <Button variant="ghost" onClick={signOut} disabled={busy} aria-label="Cerrar sesión">
      {busy ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <LogOut aria-hidden="true" />}<span className="hidden sm:inline">{busy ? 'Cerrando…' : 'Salir'}</span>
    </Button>
    {error && <div className="basis-full"><ErrorAlert>{error}</ErrorAlert></div>}
  </>;
}

// Pending work across every store, so nothing waiting in another store is missed: open support
// requests. Recovery emails go out on their own, so they are never counted here; the bell only
// flags, without a number, the stores where some failed to go out.
function NotificationsBell() {
  const navigate = useNavigate();
  const support = useQuery(api.contactRequests.openByStore, {});
  const failures = useQuery(api.recovery.errorsByStore, {})?.stores || [];
  const rows = support?.stores || [];
  // A store's count stops past the limit, so a total that includes one is only a minimum.
  const capped = count => count > support.limit ? `${support.limit}+` : String(count);
  const total = rows.reduce((sum, row) => sum + Math.min(row.open, support.limit), 0);
  const messages = total ? `soporte abierto: ${total}${rows.some(row => row.open > support.limit) ? '+' : ''} ${total === 1 ? 'mensaje' : 'mensajes'}` : '';
  const summary = [messages, failures.length ? 'hay emails de recuperación que no salieron' : ''].filter(Boolean).join(', ');
  const label = summary ? `Notificaciones: ${summary}` : support === undefined ? 'Notificaciones: cargando' : 'Notificaciones: nada pendiente';
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild>
      <Button type="button" variant="outline" size="icon" className="relative" aria-label={label} title={label}>
        <Bell aria-hidden="true" />
        {total > 0 && <span className="absolute -top-1.5 -right-1.5 min-w-5 rounded-full bg-primary px-1 text-center text-[11px] leading-5 font-semibold text-primary-foreground" aria-hidden="true">{total > 99 ? '99+' : total}</span>}
        {failures.length > 0 && <span className="absolute -right-1 -bottom-1 size-3 rounded-full border-2 border-background bg-destructive" aria-hidden="true" />}
      </Button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Content className="workspace-store-menu workspace-support-menu" sideOffset={8} align="end" collisionPadding={12}>
      {support === undefined && <p className="flex items-center gap-2 px-3 py-3 text-sm text-muted-foreground"><LoaderCircle className="size-4 animate-spin" aria-hidden="true" />Cargando…</p>}
      {support && !rows.length && !failures.length && <p className="px-3 py-3 text-sm text-muted-foreground">No hay mensajes de soporte abiertos en ninguna tienda.</p>}
      {rows.length > 0 && <DropdownMenu.Group>
        <DropdownMenu.Label className="px-3 py-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Soporte abierto</DropdownMenu.Label>
        {rows.map(row => <DropdownMenu.Item key={row.storeId} className="workspace-store-item" onSelect={() => navigate(`${storePath(row.storeId)}/soporte`)}>
          <LifeBuoy className="size-4 shrink-0 text-primary" aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{row.name}</span>
          <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground" aria-label={`${capped(row.open)} ${row.open === 1 ? 'mensaje' : 'mensajes'}`}>{capped(row.open)}</span>
        </DropdownMenu.Item>)}
      </DropdownMenu.Group>}
      {failures.length > 0 && <DropdownMenu.Group>
        {rows.length > 0 && <DropdownMenu.Separator className="my-2 h-px bg-border" />}
        <DropdownMenu.Label className="px-3 py-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Emails que no salieron</DropdownMenu.Label>
        {failures.map(row => <DropdownMenu.Item key={row.storeId} className="workspace-store-item" onSelect={() => navigate(`${storePath(row.storeId)}/fallidos`)}>
          <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{row.name}</span>
        </DropdownMenu.Item>)}
      </DropdownMenu.Group>}
    </DropdownMenu.Content>
  </DropdownMenu.Root>;
}

// Flag of the store's language (its shopping bag without one) and its currency, so the seller
// sees at a glance which store they are editing: stores of the same book differ only in these.
function StoreMark({ store, className }) {
  const language = findLanguage(store?.language);
  return language
    ? <span className="workspace-store-flag" role="img" aria-label={language.name}>{language.flag}</span>
    : <ShoppingBag className={cn('shrink-0', className)} aria-hidden="true" />;
}
const StoreMeta = ({ store, fallback }) => <span className="workspace-store-meta">
  {store?.currency && <span className="workspace-store-currency">{store.currency}</span>}
  <span className="truncate">{store?.subdomain || fallback}</span>
</span>;

// The market the seller is working in, always in sight in the header: every screen of a store
// looks the same in every market, and only this tells them apart.
function CurrentMarket({ store }) {
  const language = findLanguage(store.language);
  const name = language?.name ?? store.language;
  return <p className="workspace-market" aria-label={`Estás en el mercado ${name}, ${store.currency}`}>
    <span className="workspace-market-flag" aria-hidden="true">{language?.flag ?? '🏳️'}</span>
    <span className="min-w-0"><span className="workspace-market-name">{name}</span><span className="workspace-market-currency">{store.currency}</span></span>
  </p>;
}

// Picks the offer; the stores of the selected one are listed right below it.
function OfferSwitcher({ offers, offer, onNavigate, onCloseAutoFocus }) {
  const navigate = useNavigate();
  const go = to => { navigate(to); onNavigate(); };
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger className="workspace-store-switch" aria-label={`Cambiar oferta: ${offer?.name || 'Seleccionar oferta'}`}>
      <span className="workspace-store-icon"><ShoppingBag aria-hidden="true" /></span>
      <span className="min-w-0 flex-1 text-left"><span className="block truncate text-sm font-semibold">{offer?.name || 'Tus ofertas'}</span><span className="mt-1 block truncate text-xs text-muted-foreground">{offer ? `${offer.stores.length} ${offer.stores.length === 1 ? 'tienda' : 'tiendas'}` : 'Elegí tu espacio de trabajo'}</span></span>
      <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </DropdownMenu.Trigger>
    <DropdownMenu.Content onCloseAutoFocus={onCloseAutoFocus} className="workspace-store-menu" sideOffset={8} align="start" collisionPadding={12}>
      <DropdownMenu.Item className="workspace-store-item" onSelect={() => go(offersPath)}><LayoutGrid className="size-4" aria-hidden="true" />Todas las ofertas</DropdownMenu.Item>
      <DropdownMenu.Separator className="my-2 h-px bg-border" />
      <DropdownMenu.Label className="px-3 py-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Mis ofertas</DropdownMenu.Label>
      {offers.length === 0 && <p className="px-3 py-3 text-sm text-muted-foreground">Todavía no hay ofertas.</p>}
      {offers.map(row => <DropdownMenu.Item key={row._id} className="workspace-store-item" onSelect={() => go(offerPath(row._id))}>
        <ShoppingBag className="size-4 shrink-0 text-primary" aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{row.name}</span>{offer?._id === row._id && <Check className="size-4" aria-label="Oferta actual" />}
      </DropdownMenu.Item>)}
      <DropdownMenu.Separator className="my-2 h-px bg-border" />
      <DropdownMenu.Item className="workspace-store-item text-primary" onSelect={() => go(`${offersPath}/nueva`)}><Plus className="size-4" aria-hidden="true" />Crear oferta</DropdownMenu.Item>
    </DropdownMenu.Content>
  </DropdownMenu.Root>;
}

export function WorkspaceLayout({ user, offers = [], offer = null, stores, selected, children }) {
  const [mobileOpen, setMobileOpen] = useState(false);
  const sidebarRef = useRef(null);
  const mobileToggleRef = useRef(null);
  useEffect(() => {
    if (mobileOpen) sidebarRef.current?.querySelector('a, button')?.focus();
  }, [mobileOpen]);
  const location = useLocation();
  const basePath = selected ? storePath(selected._id) : '/panel';
  const offerBase = offer ? offerPath(offer._id) : '';
  const offerStores = offer ? stores.filter(store => store.offerId === offer._id) : [];
  // Open support messages, shown next to "Soporte" so a new one is not missed.
  const support = useQuery(api.contactRequests.counts, selected ? { storeId: selected._id } : 'skip');
  // Texts the other languages of the offer still show untranslated.
  const translations = useQuery(api.translations.status, offer ? { offerId: offer._id } : 'skip');
  const untranslated = translations?.languages.reduce((sum, row) => sum + row.pending, 0) ?? 0;
  const badges = {
    support: support?.open ? (support.open > support.limit ? `${support.limit}+` : String(support.open)) : '',
    languages: untranslated ? (untranslated > 99 ? '99+' : String(untranslated)) : '',
  };
  const section = selected ? SECTIONS.find(item => location.pathname === `${basePath}${item.path ? `/${item.path}` : ''}`)
    : offer ? OFFER_NAV.items.find(item => location.pathname === `${offerBase}${item.path ? `/${item.path}` : ''}`) : null;
  const globalSection = globalResources.find(({ path }) => matchPath(`${path}/*`, location.pathname));
  const title = selected ? section?.label || 'Tu tienda' : offer ? section?.label || 'Tu oferta'
    : matchPath(`${offersPath}/nueva`, location.pathname) ? 'Nueva oferta' : globalSection?.label || 'Recursos globales';
  const closeMenu = () => {
    setMobileOpen(false);
    if (mobileOpen) mobileToggleRef.current?.focus();
  };
  return <InternalTheme className="workspace-theme">
    <div className="workspace-shell">
      <aside ref={sidebarRef} id="store-navigation" data-mode={offer ? 'store' : 'global'} className={cn('workspace-sidebar', mobileOpen && 'is-open')} aria-label="Navegación del panel" onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) closeMenu(); }}>
        <div className="workspace-navigation">
          <nav aria-label="Espacio global" className="mb-4 border-b pb-4">
            <NavLink end to="/panel/global" onClick={closeMenu} className="workspace-global-link">
              <Globe className="size-5 shrink-0" aria-hidden="true" /><span>Recursos globales</span>
            </NavLink>
            {!offer && globalResources.map(({ path, label, icon: Icon }) => <NavLink key={path} to={path} end={path === offersPath && offers.length === 0} onClick={closeMenu} className={({ isActive }) => cn('workspace-nav-link', isActive && 'is-active')}>
              <Icon className="size-[18px] shrink-0" aria-hidden="true" />{label}
            </NavLink>)}
          </nav>
          <OfferSwitcher offers={offers} offer={offer} onNavigate={closeMenu} onCloseAutoFocus={event => {
            if (sidebarRef.current?.getClientRects().length === 0) { event.preventDefault(); mobileToggleRef.current?.focus(); }
          }} />
          {offer ? <nav className="mt-3" aria-label="Secciones de la oferta y sus tiendas">
            <section className="workspace-nav-group" aria-labelledby="nav-offer">
              <h2 id="nav-offer" className="workspace-nav-label">{OFFER_NAV.label}</h2>
              {OFFER_NAV.items.map(({ path, label, icon: Icon, badge }) => <NavLink key={path} end to={`${offerBase}${path ? `/${path}` : ''}`} onClick={closeMenu} className={({ isActive }) => cn('workspace-nav-link', isActive && 'is-active')}><Icon className="size-[18px] shrink-0" aria-hidden="true" />{label}{badge && badges[badge] && <span className="ml-auto rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground" aria-label={`${badges[badge]} ${BADGE_LABELS[badge]}`}>{badges[badge]}</span>}</NavLink>)}
            </section>
            <section className="workspace-nav-group" aria-labelledby="nav-stores">
              <h2 id="nav-stores" className="workspace-nav-label">Mercados</h2>
              {offerStores.length === 0 && <p className="px-3 py-2 text-xs leading-5 text-muted-foreground">Todavía no abriste ninguno. Abrilo desde el inicio de la oferta.</p>}
              {offerStores.map(store => <NavLink key={store._id} to={storeSwitchPath(location.pathname, store._id)} onClick={closeMenu} className={cn('workspace-nav-link', selected?._id === store._id && 'is-active')}>
                <StoreMark store={store} className="size-[18px]" /><span className="min-w-0 flex-1 truncate">{findLanguage(store.language)?.name ?? store.language}</span><StoreMeta store={store} fallback="Sin dirección" />
              </NavLink>)}
            </section>
            {selected && NAV_GROUPS.map(group => <section key={group.id} className="workspace-nav-group" aria-labelledby={`nav-${group.id}`}>
              <h2 id={`nav-${group.id}`} className="workspace-nav-label">{group.label}</h2>
              {group.items.map(({ path, label, icon: Icon, badge }) => <NavLink key={path} end to={`${basePath}${path ? `/${path}` : ''}`} onClick={closeMenu} className={({ isActive }) => cn('workspace-nav-link', isActive && 'is-active')}><Icon className="size-[18px] shrink-0" aria-hidden="true" />{label}{badge && badges[badge] && <span className="ml-auto rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground" aria-label={`${badges[badge]} ${BADGE_LABELS[badge]}`}>{badges[badge]}</span>}</NavLink>)}
            </section>)}
          </nav> : offers.length === 0 && <nav className="mt-3" aria-label="Primeros pasos">
            <section className="workspace-nav-group" aria-labelledby="nav-start">
              <h2 id="nav-start" className="workspace-nav-label">Empezá por acá</h2>
              <NavLink to={`${offersPath}/nueva`} onClick={closeMenu} className={({ isActive }) => cn('workspace-nav-link', isActive && 'is-active')}><ShoppingBag className="size-[18px]" aria-hidden="true" />Crear mi primera oferta</NavLink>
            </section>
          </nav>}
        </div>
        <div className="workspace-sidebar-footer"><span className="workspace-avatar">{(user.name || user.email || 'A').slice(0, 1).toUpperCase()}</span><span className="min-w-0"><span className="block truncate text-sm font-medium">{user.name || 'Mi espacio'}</span><span className="block truncate text-xs text-muted-foreground">{user.email}</span></span><ChangePasswordDialog /></div>
      </aside>
      <div className="workspace-main">
        <header className="workspace-header">
          <div className="flex min-w-0 items-center gap-3 sm:gap-5">
            <Button ref={mobileToggleRef} variant="ghost" size="icon" className="lg:hidden" aria-label={mobileOpen ? 'Cerrar navegación' : 'Abrir navegación'} aria-expanded={mobileOpen} aria-controls="store-navigation" onClick={() => mobileOpen ? closeMenu() : setMobileOpen(true)}>{mobileOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}</Button>
            <Link to={selected ? basePath : offer ? offerBase : '/panel/global'} className="hidden shrink-0 text-lg font-semibold tracking-tight sm:block">{brand.shortName}<span className="text-primary">.</span></Link>
            <span className="hidden h-5 w-px bg-border sm:block" />
            <div className="min-w-0"><p className="truncate text-sm font-medium">{title}</p><p className={cn('truncate text-xs text-muted-foreground', offer && 'lg:hidden')}>{offer?.name || 'Espacio global'}</p></div>
            {selected && <CurrentMarket store={selected} />}
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2"><NotificationsBell /><ThemeToggle /><SignOutButton /></div>
        </header>
        <main className="workspace-content"><ErrorBoundary key={location.pathname}>{children}</ErrorBoundary></main>
        <footer className="workspace-footer"><span>{brand.shortName} · Tu espacio de campañas</span>{selected && <Link to={`${basePath}/landing`} className="inline-flex items-center gap-1">Diseñar mi landing<ArrowUpRight className="size-3.5" aria-hidden="true" /></Link>}</footer>
      </div>
    </div>
  </InternalTheme>;
}

function Workspace({ user }) {
  const offers = useQuery(api.offers.list, {});
  const stores = useQuery(api.stores.list, {});
  const { pathname } = useLocation();
  const storeMatch = matchPath('/panel/tiendas/:storeId/*', pathname);
  const offerMatch = matchPath(`${offersPath}/:offerId/*`, pathname);
  const requestedStore = storeMatch?.params.storeId;
  const requestedOffer = offerMatch?.params.offerId === 'nueva' ? null : offerMatch?.params.offerId;
  if (offers === undefined || stores === undefined) return <InternalTheme><main className="p-6"><PageSkeleton label="Cargando tus ofertas" /></main></InternalTheme>;
  const selected = stores.find(store => store._id === requestedStore);
  // A store's screens show the offer it belongs to.
  const offer = offers.find(row => row._id === (selected?.offerId ?? requestedOffer)) ?? null;
  const defaultPath = offers.length ? offerPath(offers[0]._id) : offersPath;
  const basePath = selected ? storePath(selected._id) : '/panel';
  const missing = (requestedStore && !selected) || (requestedOffer && !offer);
  return <StoreWorkspaceContext.Provider value={{ store: selected || null, offer, basePath }}>
    <WorkspaceLayout user={user} offers={offers} offer={offer} stores={stores} selected={selected}>
      {missing ? <EmptyState title={requestedStore ? 'Esta tienda no está disponible' : 'Esta oferta no está disponible'}><Button asChild variant="outline"><Link to={offersPath}>Ver mis ofertas</Link></Button></EmptyState> : <Routes key={pathname}>
        <Route index element={<Navigate to={defaultPath} replace />} />
        <Route path="global/analiticas" element={<Suspense fallback={<PageSkeleton label="Cargando analíticas generales" />}><StoreAnalyticsPage globalView /></Suspense>} />
        <Route path="global" element={<GlobalResourcesPage />} />
        <Route path="ofertas" element={<OffersPage />} />
        <Route path="ofertas/nueva" element={<OfferFormPage />} />
        <Route path="ofertas/:offerId" element={<OfferDashboardPage />} />
        <Route path="ofertas/:offerId/productos" element={<ProductsPage />} />
        <Route path="ofertas/:offerId/productos/nuevo" element={<ProductFormPage />} />
        <Route path="ofertas/:offerId/productos/:productId" element={<ProductFormPage />} />
        <Route path="ofertas/:offerId/post-compra" element={<OfferFormPage section="post" />} />
        <Route path="ofertas/:offerId/downsell" element={<OfferFormPage section="downsell" />} />
        <Route path="ofertas/:offerId/configuracion" element={<OfferFormPage section="settings" />} />
        <Route path="ofertas/:offerId/idiomas" element={<OfferLanguagesPage />} />
        <Route path="tiendas" element={<Navigate to={offersPath} replace />} />
        <Route path="tiendas/:storeId" element={<StoreDashboardPage />} />
        <Route path="tiendas/:storeId/precios" element={<StorePricesPage />} />
        <Route path="tiendas/:storeId/analiticas" element={<Suspense fallback={<PageSkeleton label="Cargando analíticas" />}><StoreAnalyticsPage /></Suspense>} />
        <Route path="tiendas/:storeId/configuracion" element={<StoreSettingsPage />} />
        <Route path="tiendas/:storeId/landings" element={<Suspense fallback={<PageSkeleton label="Cargando" />}><LandingsPage /></Suspense>} />
        <Route path="tiendas/:storeId/quiz" element={<Suspense fallback={<PageSkeleton label="Cargando" />}><QuizEditor /></Suspense>} />
        <Route path="tiendas/:storeId/custom" element={<Suspense fallback={<PageSkeleton label="Cargando" />}><CustomLandingPage /></Suspense>} />
        <Route path="tiendas/:storeId/contactos" element={<Suspense fallback={<PageSkeleton label="Cargando" />}><QuizContacts /></Suspense>} />
        <Route path="tiendas/:storeId/landing" element={<LandingEditPage />} />
        <Route path="tiendas/:storeId/checkout" element={<StoreCheckoutPage />} />
        <Route path="tiendas/:storeId/cobros" element={<OrdersPage />} />
        <Route path="tiendas/:storeId/fallidos" element={<Suspense fallback={<PageSkeleton label="Cargando" />}><FailedCheckoutsPage /></Suspense>} />
        <Route path="tiendas/:storeId/soporte" element={<Suspense fallback={<PageSkeleton label="Cargando" />}><SupportInboxPage /></Suspense>} />
        <Route path="idiomas" element={<LanguagesPage />} />
        <Route path="*" element={<Navigate to={selected ? basePath : offer ? offerPath(offer._id) : defaultPath} replace />} />
      </Routes>}
    </WorkspaceLayout>
  </StoreWorkspaceContext.Provider>;
}

export default function Panel() {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const user = useQuery(api.auth.getCurrentUser, isAuthenticated ? {} : 'skip');
  if (isLoading || (isAuthenticated && user === undefined)) return <InternalTheme><main className="p-6"><PageSkeleton label="Verificando acceso" /></main></InternalTheme>;
  if (!isAuthenticated) return <Navigate to="/" replace />;
  if (!user.isAdmin) return <InternalTheme><main className="mx-auto flex min-h-svh max-w-md flex-col items-center justify-center gap-4 px-6 text-center">
    <h1 className="text-3xl font-semibold tracking-tight">Sin acceso al panel</h1>
    <p className="text-sm leading-6 text-muted-foreground">La cuenta {user.email} no está habilitada para gestionar campañas.</p>
    <div className="flex gap-2"><ThemeToggle /><SignOutButton /></div>
  </main></InternalTheme>;
  return <Routes>
    <Route path="tiendas/:storeId/vista-previa" element={<LandingPreviewPage />} />
    <Route path="*" element={<Workspace user={user} />} />
  </Routes>;
}
