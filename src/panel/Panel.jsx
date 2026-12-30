const LandingsPage = lazyScreen(() => import('./market/LandingsPage.jsx'));
const QuizEditor = lazyScreen(() => import('./quiz/QuizEditor.jsx'));
const CustomLandingPage = lazyScreen(() => import('./market/CustomLandingPage.jsx'));
const QuizContacts = lazyScreen(() => import('./quiz/QuizContacts.jsx'));
import { lazyScreen } from '@/lib/stale-build.js';
import { Suspense, useEffect, useRef, useState } from 'react';
import { Link, Navigate, NavLink, Route, Routes, matchPath, useLocation, useNavigate } from 'react-router-dom';
import { useConvexAuth, useMutation, useQuery } from 'convex/react';
import { DropdownMenu } from 'radix-ui';
import { ArrowUpRight, BadgePercent, Bell, CircleAlert, LifeBuoy, BarChart3, BookOpen, Check, ChevronDown, CreditCard, LayoutDashboard, Globe, Languages, LayoutGrid, LoaderCircle, LogOut, Menu, MailCheck, PanelTop, Plus, Settings2, ShoppingBag, ShoppingCart, Sparkles, Tag, X } from 'lucide-react';
import brand from '@/config/brandData.json';
import { api } from '@/lib/api.js';
import { authClient } from '@/lib/auth-client.js';
import { OFFER_SECTIONS, QUERY, STORE_SECTIONS, globalAnalyticsPath, globalMetaAdsPath, globalPath, globalRecoveryPath, languagesPath, newOfferPath, newProductPath, offerPath, offerSectionPath, offersPath, panelRoute, productPath, recoveryErrorsPath, storePath, storeSectionPath, storesPath } from '@/lib/panel-routes.js';
import { findLanguage } from '../../shared/languages.js';
import { ACTIVE_OFFER_VIEWS } from '../../shared/analytics.js';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import ErrorBoundary from '@/components/ErrorBoundary.jsx';
import { InternalTheme, ThemeToggle } from '@/components/InternalTheme.jsx';
import { EmptyState, ErrorAlert, PageSkeleton } from '@/components/Field.jsx';
import { MarketNavigation } from './offer/MarketChecklist.jsx';
import { PanelContext } from './PanelContext.jsx';
import OfferLanguagesPage from './offer/OfferLanguagesPage.jsx';
import GlobalResourcesPage, { globalResources } from './global/GlobalResourcesPage.jsx';
import ProductsPage from './products/ProductsPage.jsx';
import LanguagesPage from './global/LanguagesPage.jsx';
import ProductFormPage from './products/ProductFormPage.jsx';
import OffersPage from './offer/OffersPage.jsx';
import OfferFormPage from './offer/OfferFormPage.jsx';
import OfferDashboardPage from './offer/OfferDashboardPage.jsx';
import StorePricesPage from './market/StorePricesPage.jsx';
import StoreSettingsPage from './market/StoreSettingsPage.jsx';
import { FLOW_NAMES } from './sales/recovery-status.js';
import { stripeBell } from './sales/risk-notice.js';
import { RiskNotices } from './sales/RiskNotices.jsx';
import OrdersPage from './sales/OrdersPage.jsx';
import StoreDashboardPage from './market/StoreDashboardPage.jsx';
import OfferCheckoutPage from './checkout/OfferCheckoutPage.jsx';
import ChangePasswordDialog from './ChangePasswordDialog.jsx';
import './panel.css';
const StoreAnalyticsPage = lazyScreen(() => import('./analytics/StoreAnalyticsPage.jsx'));
const SupportInboxPage = lazyScreen(() => import('./sales/SupportInboxPage.jsx'));
const RecoveryPage = lazyScreen(() => import('./sales/RecoveryPage.jsx'));
const MetaAdsPage = lazyScreen(() => import('./global/MetaAdsPage.jsx'));

const OFFER_NAV = { id: 'offer', label: 'Oferta', items: [
  { path: '', label: 'Inicio y mercados', icon: LayoutDashboard },
  { path: OFFER_SECTIONS.products, label: 'Entregables', icon: BookOpen },
  { path: OFFER_SECTIONS.checkout, label: 'Checkout', icon: CreditCard },
  { path: OFFER_SECTIONS.languages, label: 'Idiomas', icon: Languages, badge: 'languages' },
  { path: OFFER_SECTIONS.postPurchase, label: 'Oferta post-compra', icon: Sparkles },
  { path: OFFER_SECTIONS.downsell, label: 'Downsell', icon: BadgePercent },
  { path: OFFER_SECTIONS.settings, label: 'Configuración', icon: Settings2 },
] };
// One store of the offer: a market, with its prices, its links and its sales.
const NAV_GROUPS = [
  { id: 'overview', label: 'Mercado', items: [
    { path: '', label: 'Inicio', icon: LayoutDashboard },
    { path: STORE_SECTIONS.prices, label: 'Precios', icon: Tag },
    { path: STORE_SECTIONS.analytics, label: 'Analíticas', icon: BarChart3 },
  ] },
  { id: 'experience', label: 'Experiencia de compra', items: [
    { path: STORE_SECTIONS.landings, label: 'Landings', icon: PanelTop },
  ] },
  { id: 'management', label: 'Gestión', items: [
    { path: STORE_SECTIONS.contacts, label: 'Contactos y respuestas', icon: BookOpen },
    { path: STORE_SECTIONS.orders, label: 'Cobros y entregas', icon: ShoppingCart },
    { path: STORE_SECTIONS.failed, label: 'Recuperación de ventas', icon: MailCheck },
    { path: STORE_SECTIONS.support, label: 'Soporte', icon: LifeBuoy, badge: 'support' },
    { path: STORE_SECTIONS.settings, label: 'Configuración', icon: Settings2 },
  ] },
];
const SECTIONS = NAV_GROUPS.flatMap(group => group.items);
// The screens of an offer and of a market as the panel's <Routes> declares them.
const offerRoute = section => panelRoute(offerSectionPath(':offerId', section));
const storeRoute = section => panelRoute(storeSectionPath(':storeId', section));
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

// Only support contributes to the count. Email and landing failures share a dot.
function NotificationsBell() {
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const support = useQuery(api.contactRequests.openByStore, {});
  const failures = useQuery(api.recovery.errorsByStore, {})?.stores || [];
  const briefs = useQuery(api.customLandings.briefNotices, {}) ?? [];
  const readNotice = useMutation(api.customLandings.readBriefNotice);
  const [minute, setMinute] = useState(() => Math.floor(Date.now() / 60000));
  const risk = useQuery(api.disputes.notices, { minute });
  const refresh = !!risk?.usage?.nextAt;
  useEffect(() => {
    if (!refresh) return;
    const timer = setInterval(() => setMinute(Math.floor(Date.now() / 60000)), 60000);
    return () => clearInterval(timer);
  }, [refresh]);
  const { attention, label: stripeLabel } = stripeBell(risk);
  const hasFailures = failures.length > 0 || briefs.length > 0 || attention;
  const openNotice = ({ storeId, landingId, briefId, noticeAt, status }) => {
    // If the acknowledgement fails the result stays unread for the next visit.
    readNotice({ landingId, briefId, noticeAt, status }).catch(() => {});
    // The editor already shows this result. Keep any unsaved HTML on screen.
    if (pathname !== storeSectionPath(storeId, STORE_SECTIONS.custom)) navigate(storeSectionPath(storeId, STORE_SECTIONS.landings));
  };
  const rows = support?.stores || [];
  // A store's count stops past the limit, so a total that includes one is only a minimum.
  const capped = count => count > support.limit ? `${support.limit}+` : String(count);
  const total = rows.reduce((sum, row) => sum + Math.min(row.open, support.limit), 0);
  if (!total && !hasFailures && !risk?.items?.length) return null;
  const messages = total ? `soporte abierto: ${total}${rows.some(row => row.open > support.limit) ? '+' : ''} ${total === 1 ? 'mensaje' : 'mensajes'}` : '';
  const summary = [messages, stripeLabel, failures.length ? 'hay emails de recuperación que no salieron' : '', briefs.length ? 'falló el análisis de una landing' : ''].filter(Boolean).join(', ');
  const label = 'Notificaciones: ' + summary;
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger asChild>
      <Button type="button" variant="outline" size="icon" className="relative" aria-label={label} title={label}>
        <Bell aria-hidden="true" />
        {total > 0 && <span className="absolute -top-1.5 -right-1.5 min-w-5 rounded-full bg-primary px-1 text-center text-[11px] leading-5 font-semibold text-primary-foreground" aria-hidden="true">{total > 99 ? '99+' : total}</span>}
        {(hasFailures || risk?.unread > 0) && <span className={cn('absolute -right-1 -bottom-1 size-3 rounded-full border-2 border-background',
          hasFailures ? 'bg-destructive' : 'bg-muted-foreground')} aria-hidden="true" />}
      </Button>
    </DropdownMenu.Trigger>
    <DropdownMenu.Content className="workspace-store-menu workspace-support-menu" sideOffset={8} align="end" collisionPadding={12}>
      {rows.length > 0 && <DropdownMenu.Group>
        <DropdownMenu.Label className="px-3 py-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Soporte abierto</DropdownMenu.Label>
        {rows.map(row => <DropdownMenu.Item key={row.storeId} className="workspace-store-item" onSelect={() => navigate(storeSectionPath(row.storeId, STORE_SECTIONS.support))}>
          <LifeBuoy className="size-4 shrink-0 text-primary" aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{row.name}</span>
          <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground" aria-label={`${capped(row.open)} ${row.open === 1 ? 'mensaje' : 'mensajes'}`}>{capped(row.open)}</span>
        </DropdownMenu.Item>)}
      </DropdownMenu.Group>}
      {failures.length > 0 && <DropdownMenu.Group>
        {rows.length > 0 && <DropdownMenu.Separator className="my-2 h-px bg-border" />}
        <DropdownMenu.Label className="px-3 py-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Emails que no salieron</DropdownMenu.Label>
        {failures.flatMap(row => (row.flows ?? ['cart']).map(flow =>
          <DropdownMenu.Item key={row.storeId + flow} className="workspace-store-item" onSelect={() => navigate(recoveryErrorsPath(row.storeId, flow))}>
            <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{row.name}</span>
            <span className="text-xs font-medium">{FLOW_NAMES[flow]}</span>
          </DropdownMenu.Item>))}
      </DropdownMenu.Group>}
      {briefs.length > 0 && <DropdownMenu.Group>
        {(rows.length > 0 || failures.length > 0) && <DropdownMenu.Separator className="my-2 h-px bg-border" />}
        <DropdownMenu.Label className="px-3 py-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">Análisis de landing fallidos</DropdownMenu.Label>
        {briefs.map(row => <DropdownMenu.Item key={row.landingId} className="workspace-store-item" onSelect={() => openNotice(row)}>
          <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden="true" />
          <span className="min-w-0"><span className="block truncate font-semibold">{row.name}</span>
            Falló la ficha comercial</span>
        </DropdownMenu.Item>)}
      </DropdownMenu.Group>}
      <RiskNotices data={risk} />
    </DropdownMenu.Content>
  </DropdownMenu.Root>;
}

// The market the seller is working in, always in sight in the header: every screen of a store
// looks the same in every market, and only this tells them apart.
function CurrentMarket({ store }) {
  const language = findLanguage(store.language);
  const name = language?.name ?? store.language;
  return <p className="workspace-market" aria-label={`Estás en el mercado ${name}`}>
    <span className="workspace-market-flag" aria-hidden="true">{language?.flag ?? '🏳️'}</span>
    <span className="min-w-0"><span className="workspace-market-name">{name}</span></span>
  </p>;
}

const VISITS_TICK_MS = 600_000;
const visitsClock = () => Math.floor(Date.now() / VISITS_TICK_MS) * VISITS_TICK_MS;
const QUIET_OFFER = `Menos de ${ACTIVE_OFFER_VIEWS} visitas en las últimas 24 h`;

// The active offers (enough views in the last day), or undefined before the first answer. Asked again every
// ten minutes: the last answer stays while the next one loads.
function useVisitedOffers() {
  const [now, setNow] = useState(visitsClock);
  useEffect(() => {
    const timer = setInterval(() => setNow(visitsClock()), VISITS_TICK_MS);
    return () => clearInterval(timer);
  }, []);
  const visited = useQuery(api.offers.visited, { now });
  const last = useRef(visited);
  if (visited) last.current = visited;
  return last.current;
}

// Picks the offer; the stores of the selected one are listed right below it. The offers come in
// two groups, each in the order of the list: the active ones and, with a grey icon, the ones
// with fewer views in the last day. One group, while that isn't known yet.
function OfferSwitcher({ offers, offer, onNavigate, onCloseAutoFocus }) {
  const navigate = useNavigate();
  const visited = useVisitedOffers();
  const quiet = id => !!visited && !visited.includes(id);
  const offerQuiet = !!offer && quiet(offer._id);
  const groups = visited && offers.length
    ? [['Activas', offers.filter(row => !quiet(row._id))], [`Inactivas · menos de ${ACTIVE_OFFER_VIEWS} visitas en 24 h`, offers.filter(row => quiet(row._id))]].filter(([, rows]) => rows.length)
    : [['Mis ofertas', offers]];
  const go = to => { navigate(to); onNavigate(); };
  return <DropdownMenu.Root>
    <DropdownMenu.Trigger className="workspace-store-switch" aria-label={`Cambiar oferta: ${offer?.name || 'Seleccionar oferta'}${offerQuiet ? `. ${QUIET_OFFER}` : ''}`}>
      <span className="workspace-store-icon" data-quiet={offerQuiet || undefined} title={offerQuiet ? QUIET_OFFER : undefined}><ShoppingBag aria-hidden="true" /></span>
      <span className="min-w-0 flex-1 text-left"><span className="block truncate text-sm font-semibold">{offer?.name || 'Tus ofertas'}</span><span className="mt-1 block truncate text-xs text-muted-foreground">{offer ? `${offer.stores.length} ${offer.stores.length === 1 ? 'mercado' : 'mercados'}` : 'Elegí una oferta'}</span></span>
      <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </DropdownMenu.Trigger>
    <DropdownMenu.Content onCloseAutoFocus={onCloseAutoFocus} className="workspace-store-menu" sideOffset={8} align="start" collisionPadding={12}>
      <DropdownMenu.Item className="workspace-store-item" onSelect={() => go(offersPath)}><LayoutGrid className="size-4" aria-hidden="true" />Todas las ofertas</DropdownMenu.Item>
      <DropdownMenu.Separator className="my-2 h-px bg-border" />
      {groups.map(([label, rows]) => <DropdownMenu.Group key={label}>
        <DropdownMenu.Label className="px-3 py-2 text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">{label}</DropdownMenu.Label>
        {rows.length === 0 && <p className="px-3 py-3 text-sm text-muted-foreground">Todavía no hay ofertas.</p>}
        {rows.map(row => <DropdownMenu.Item key={row._id} className="workspace-store-item" onSelect={() => go(offerPath(row._id))}>
          <ShoppingBag className={cn('size-4 shrink-0', quiet(row._id) ? 'text-muted-foreground' : 'text-primary')} aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{row.name}</span>{offer?._id === row._id && <Check className="size-4" aria-label="Oferta actual" />}
        </DropdownMenu.Item>)}
      </DropdownMenu.Group>)}
      <DropdownMenu.Separator className="my-2 h-px bg-border" />
      <DropdownMenu.Item className="workspace-store-item text-primary" onSelect={() => go(newOfferPath)}><Plus className="size-4" aria-hidden="true" />Crear oferta</DropdownMenu.Item>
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
  const offerStores = offer ? stores.filter(store => store.offerId === offer._id) : [];
  // Open support messages, shown next to "Soporte" so a new one is not missed.
  const support = useQuery(api.contactRequests.counts, selected ? { storeId: selected._id } : 'skip');
  const markets = useQuery(api.offers.checklist, offer ? { id: offer._id } : 'skip');
  // The import of Meta's spend failed or is resting: marked on its screen in the menu and,
  // inside an offer, where that screen is out of sight, on the way back to the global space.
  const adsFailing = useQuery(api.adSpend.health, {})?.failing;
  const adsMark = adsFailing && <span role="img" aria-label="La importación de Meta necesita atención" className="ml-auto size-2.5 shrink-0 rounded-full bg-destructive" />;
  const byStore = new Map(markets?.map(row => [row.storeId, row]));
  const untranslated = markets?.reduce((sum, row) => sum + row.pendingTexts, 0) ?? 0;
  const badges = {
    support: support?.open ? (support.open > support.limit ? `${support.limit}+` : String(support.open)) : '',
    languages: untranslated ? (untranslated > 99 ? '99+' : String(untranslated)) : '',
  };
  const section = selected ? SECTIONS.find(item => location.pathname === storeSectionPath(selected._id, item.path))
    : offer ? OFFER_NAV.items.find(item => location.pathname === offerSectionPath(offer._id, item.path)) : null;
  const globalSection = globalResources.find(({ path }) => matchPath(`${path}/*`, location.pathname));
  const title = selected ? section?.label || 'Tu mercado' : offer ? section?.label || 'Tu oferta'
    : matchPath(newOfferPath, location.pathname) ? 'Nueva oferta' : globalSection?.label || 'Recursos globales';
  const closeMenu = () => {
    setMobileOpen(false);
    if (mobileOpen) mobileToggleRef.current?.focus();
  };
  return <InternalTheme className="workspace-theme">
    <div className="workspace-shell">
      <aside ref={sidebarRef} id="store-navigation" data-mode={offer ? 'store' : 'global'} className={cn('workspace-sidebar', mobileOpen && 'is-open')} aria-label="Navegación del panel" onKeyDown={event => { if (event.key === 'Escape' && !event.defaultPrevented) closeMenu(); }}>
        <div className="workspace-navigation">
          <nav aria-label="Espacio global" className="mb-4 border-b pb-4">
            <NavLink end to={globalPath} onClick={closeMenu} className="workspace-global-link">
              <Globe className="size-5 shrink-0" aria-hidden="true" /><span>Recursos globales</span>{offer && adsMark}
            </NavLink>
            {!offer && globalResources.map(({ path, label, icon: Icon }) => <NavLink key={path} to={path} end={path === offersPath && offers.length === 0} onClick={closeMenu} className={({ isActive }) => cn('workspace-nav-link', isActive && 'is-active')}>
              <Icon className="size-[18px] shrink-0" aria-hidden="true" />{label}{path === globalMetaAdsPath && adsMark}
            </NavLink>)}
          </nav>
          <OfferSwitcher offers={offers} offer={offer} onNavigate={closeMenu} onCloseAutoFocus={event => {
            if (sidebarRef.current?.getClientRects().length === 0) { event.preventDefault(); mobileToggleRef.current?.focus(); }
          }} />
          {offer ? <nav className="mt-3" aria-label="Secciones de la oferta y sus mercados">
            <section className="workspace-nav-group" aria-labelledby="nav-offer">
              <h2 id="nav-offer" className="workspace-nav-label">{OFFER_NAV.label}</h2>
              {OFFER_NAV.items.map(({ path, label, icon: Icon, badge }) => <NavLink key={path} end to={offerSectionPath(offer._id, path)} onClick={closeMenu} className={({ isActive }) => cn('workspace-nav-link', isActive && 'is-active')}><Icon className="size-[18px] shrink-0" aria-hidden="true" />{label}{badge && badges[badge] && <span className="ml-auto rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground" aria-label={`${badges[badge]} ${BADGE_LABELS[badge]}`}>{badges[badge]}</span>}</NavLink>)}
            </section>
            <section className="workspace-nav-group" aria-labelledby="nav-stores">
              <h2 id="nav-stores" className="workspace-nav-label">Mercados</h2>
              {offerStores.length === 0 && <p className="px-3 py-2 text-xs leading-5 text-muted-foreground">Todavía no abriste ninguno. Abrilo desde el inicio de la oferta.</p>}
              {offerStores.map(store => <MarketNavigation key={store._id} store={store} market={byStore.get(store._id)}
                pathname={location.pathname} selected={selected?._id === store._id} onNavigate={closeMenu} />)}
            </section>
            {selected && NAV_GROUPS.map(group => <section key={group.id} className="workspace-nav-group" aria-labelledby={`nav-${group.id}`}>
              <h2 id={`nav-${group.id}`} className="workspace-nav-label">{group.label}</h2>
              {group.items.map(({ path, label, icon: Icon, badge }) => <NavLink key={path} end to={storeSectionPath(selected._id, path)} onClick={closeMenu} className={({ isActive }) => cn('workspace-nav-link', isActive && 'is-active')}><Icon className="size-[18px] shrink-0" aria-hidden="true" />{label}{badge && badges[badge] && <span className="ml-auto rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground" aria-label={`${badges[badge]} ${BADGE_LABELS[badge]}`}>{badges[badge]}</span>}</NavLink>)}
            </section>)}
          </nav> : offers.length === 0 && <nav className="mt-3" aria-label="Primeros pasos">
            <section className="workspace-nav-group" aria-labelledby="nav-start">
              <h2 id="nav-start" className="workspace-nav-label">Empezá por acá</h2>
              <NavLink to={newOfferPath} onClick={closeMenu} className={({ isActive }) => cn('workspace-nav-link', isActive && 'is-active')}><ShoppingBag className="size-[18px]" aria-hidden="true" />Crear mi primera oferta</NavLink>
            </section>
          </nav>}
        </div>
        <div className="workspace-sidebar-footer"><span className="workspace-avatar">{(user.name || user.email || 'A').slice(0, 1).toUpperCase()}</span><span className="min-w-0"><span className="block truncate text-sm font-medium">{user.name || 'Mi espacio'}</span><span className="block truncate text-xs text-muted-foreground">{user.email}</span></span><ChangePasswordDialog /></div>
      </aside>
      <div className="workspace-main">
        <header className="workspace-header">
          <div className="flex min-w-0 items-center gap-3 sm:gap-5">
            <Button ref={mobileToggleRef} variant="ghost" size="icon" className="lg:hidden" aria-label={mobileOpen ? 'Cerrar navegación' : 'Abrir navegación'} aria-expanded={mobileOpen} aria-controls="store-navigation" onClick={() => mobileOpen ? closeMenu() : setMobileOpen(true)}>{mobileOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}</Button>
            <Link to={selected ? storePath(selected._id) : offer ? offerPath(offer._id) : globalPath} className="hidden shrink-0 text-lg font-semibold tracking-tight sm:block">{brand.shortName}<span className="text-primary">.</span></Link>
            <span className="hidden h-5 w-px bg-border sm:block" />
            <div className="min-w-0"><p className="truncate text-sm font-medium">{title}</p><p className={cn('truncate text-xs text-muted-foreground', offer && 'lg:hidden')}>{offer?.name || 'Espacio global'}</p></div>
            {selected && <CurrentMarket store={selected} />}
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-2"><NotificationsBell /><ThemeToggle /><SignOutButton /></div>
        </header>
        <main className="workspace-content"><ErrorBoundary key={location.pathname}>{children}</ErrorBoundary></main>
        <footer className="workspace-footer"><span>{brand.shortName} · Tu espacio de campañas</span>{selected && <Link to={storeSectionPath(selected._id, STORE_SECTIONS.landings)} className="inline-flex items-center gap-1">Diseñar mi landing<ArrowUpRight className="size-3.5" aria-hidden="true" /></Link>}</footer>
      </div>
    </div>
  </InternalTheme>;
}

function Workspace({ user }) {
  const offers = useQuery(api.offers.list, {});
  const stores = useQuery(api.stores.list, {});
  const { pathname, search } = useLocation();
  const requestedStore = matchPath(`${storePath(':storeId')}/*`, pathname)?.params.storeId;
  // The form of a new offer lives where an offer would: it is not one.
  const requestedOffer = matchPath(`${newOfferPath}/*`, pathname) ? null : matchPath(`${offerPath(':offerId')}/*`, pathname)?.params.offerId;
  if (offers === undefined || stores === undefined) return <InternalTheme><main className="p-6"><PageSkeleton label="Cargando tus ofertas" /></main></InternalTheme>;
  const selected = stores.find(store => store._id === requestedStore);
  // A store's screens show the offer it belongs to.
  const offer = offers.find(row => row._id === (selected?.offerId ?? requestedOffer)) ?? null;
  const defaultPath = offers.length ? offerPath(offers[0]._id) : offersPath;
  const missing = (requestedStore && !selected) || (requestedOffer && !offer);
  return <PanelContext.Provider value={{ store: selected || null, offer }}>
    <WorkspaceLayout user={user} offers={offers} offer={offer} stores={stores} selected={selected}>
      {missing ? <EmptyState title={requestedStore ? 'Este mercado no está disponible' : 'Esta oferta no está disponible'}><Button asChild variant="outline"><Link to={offersPath}>Ver mis ofertas</Link></Button></EmptyState> : <Routes key={pathname}>
        <Route index element={<Navigate to={defaultPath} replace />} />
        <Route path={panelRoute(globalAnalyticsPath)} element={<Suspense fallback={<PageSkeleton label="Cargando analíticas generales" />}><StoreAnalyticsPage globalView offers={offers} /></Suspense>} />
        <Route path={panelRoute(globalRecoveryPath)} element={<Suspense fallback={<PageSkeleton label="Cargando recuperación de ventas" />}><RecoveryPage offers={offers} stores={stores} /></Suspense>} />
        <Route path={panelRoute(globalMetaAdsPath)} element={<Suspense fallback={<PageSkeleton label="Cargando Meta Ads" />}><MetaAdsPage /></Suspense>} />
        <Route path={panelRoute(globalPath)} element={<GlobalResourcesPage />} />
        <Route path={panelRoute(offersPath)} element={<OffersPage />} />
        <Route path={panelRoute(newOfferPath)} element={<OfferFormPage />} />
        <Route path={offerRoute()} element={<OfferDashboardPage />} />
        <Route path={offerRoute(OFFER_SECTIONS.products)} element={<ProductsPage />} />
        <Route path={panelRoute(newProductPath(':offerId'))} element={<ProductFormPage />} />
        <Route path={panelRoute(productPath(':offerId', ':productId'))} element={<ProductFormPage />} />
        <Route path={offerRoute(OFFER_SECTIONS.postPurchase)} element={<OfferFormPage section="post" />} />
        <Route path={offerRoute(OFFER_SECTIONS.downsell)} element={<OfferFormPage section="downsell" />} />
        <Route path={offerRoute(OFFER_SECTIONS.settings)} element={<OfferFormPage section="settings" />} />
        <Route path={offerRoute(OFFER_SECTIONS.languages)} element={<OfferLanguagesPage />} />
        <Route path={panelRoute(storesPath)} element={<Navigate to={offersPath} replace />} />
        <Route path={storeRoute()} element={<StoreDashboardPage />} />
        <Route path={storeRoute(STORE_SECTIONS.prices)} element={<StorePricesPage />} />
        <Route path={storeRoute(STORE_SECTIONS.analytics)} element={<Suspense fallback={<PageSkeleton label="Cargando analíticas" />}><StoreAnalyticsPage /></Suspense>} />
        <Route path={storeRoute(STORE_SECTIONS.settings)} element={<StoreSettingsPage />} />
        <Route path={storeRoute(STORE_SECTIONS.landings)} element={<Suspense fallback={<PageSkeleton label="Cargando" />}><LandingsPage /></Suspense>} />
        <Route path={storeRoute(STORE_SECTIONS.quiz)} element={<Suspense fallback={<PageSkeleton label="Cargando" />}><QuizEditor /></Suspense>} />
        <Route path={storeRoute(STORE_SECTIONS.custom)} element={<Suspense fallback={<PageSkeleton label="Cargando" />}><CustomLandingPage /></Suspense>} />
        <Route path={storeRoute(STORE_SECTIONS.contacts)} element={<Suspense fallback={<PageSkeleton label="Cargando" />}><QuizContacts /></Suspense>} />
        <Route path={offerRoute(OFFER_SECTIONS.checkout)} element={<OfferCheckoutPage />} />
        <Route path={storeRoute(STORE_SECTIONS.orders)} element={<OrdersPage orderId={new URLSearchParams(search).get(QUERY.order)} />} />
        <Route path={storeRoute(STORE_SECTIONS.failed)} element={<Suspense fallback={<PageSkeleton label="Cargando" />}><RecoveryPage /></Suspense>} />
        <Route path={storeRoute(STORE_SECTIONS.support)} element={<Suspense fallback={<PageSkeleton label="Cargando" />}><SupportInboxPage /></Suspense>} />
        <Route path={panelRoute(languagesPath)} element={<LanguagesPage />} />
        <Route path="*" element={<Navigate to={selected ? storePath(selected._id) : offer ? offerPath(offer._id) : defaultPath} replace />} />
      </Routes>}
    </WorkspaceLayout>
  </PanelContext.Provider>;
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
  return <Workspace user={user} />;
}
