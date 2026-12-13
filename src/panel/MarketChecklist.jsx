import { useId, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { ArrowUpRight, ChevronDown, CircleCheck, CircleDashed, Languages, Tag } from 'lucide-react';
import { offerPath, productsPath, storePath, storeSwitchPath } from '@/lib/panel-routes.js';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { findLanguage } from '../../shared/languages.js';
import { BASE_CURRENCY } from '../../shared/currencies.js';

const roleName = { main: 'producto principal', bonus: 'bono', upsell: 'extra', post_purchase: 'post-compra' };

// Count actions, not strings. A required product translation is already a sales
// blocker, so it must not be listed a second time under translations.
export function marketTasks(market, offerId) {
  const base = storePath(market.storeId);
  const languages = `${offerPath(offerId)}/idiomas?idioma=${market.language}`;
  const required = [];
  const blocked = new Set();
  for (const issue of market.issues) {
    if (issue.kind === 'main') required.push({ label: 'Crear el producto principal', to: `${productsPath(offerId)}/nuevo?rol=main` });
    if (issue.kind === 'price') required.push({ label: `Cargar el precio principal en ${BASE_CURRENCY}`, to: `${base}/precios` });
    if (issue.kind === 'file') required.push({ label: `Subir archivo de «${issue.name}»`, to: `${productsPath(offerId)}/${issue.productId}?idioma=${market.language}` });
    if (issue.kind === 'translation') {
      blocked.add(issue.productId);
      required.push({ label: `Traducir «${issue.name}»`, to: languages });
    }
  }
  if (!market.subdomain) required.push({ label: 'Definir el subdominio', to: `${base}/configuracion` });
  if (!market.published) required.push({
    label: 'Publicar una landing o un quiz', to: `${base}/landings`, checkout: `${base}#checkout-directo`,
  });
  if (market.status !== 'active') required.push({ label: 'Activar el mercado en borrador', to: `${base}/configuracion` });

  const pending = market.pendingProducts.filter(item => !blocked.has(item.productId)).map(item => ({
    label: `Traducir ${roleName[item.role]} «${item.name}»`, to: languages,
  }));
  const texts = market.pendingTexts - market.pendingProducts.length;
  if (texts) pending.push({ label: `Traducir ${texts} ${texts === 1 ? 'texto' : 'textos'} de la oferta`, to: languages });
  const optional = market.unpriced.map(item => ({
    label: `Poner precio a ${item.role === 'upsell' ? 'un extra' : 'la post-compra'} · ${item.name}`, to: `${base}/precios`,
  }));
  return { required, pending, optional, count: required.length + pending.length, selling: required.length === 0 };
}

export function taskSummary({ selling, count }) {
  if (!count) return 'En venta';
  if (selling) return `En venta · ${count} ${count === 1 ? 'tarea' : 'tareas'}`;
  return `${count} ${count === 1 ? 'pendiente' : 'pendientes'}`;
}

function TaskGroup({ title, icon: Icon, tasks, onNavigate }) {
  if (!tasks.length) return null;
  const link = 'flex min-h-11 items-center justify-between gap-2 rounded-md px-2 py-1.5 hover:bg-accent hover:underline focus-visible:ring-2 focus-visible:ring-ring';
  return <div>
    <p className="flex items-center gap-1.5 px-2 text-xs font-semibold text-muted-foreground"><Icon aria-hidden="true" className="size-3.5 shrink-0" />{title} · {tasks.length}</p>
    <ul className="mt-1 divide-y">{tasks.map(({ label, to, checkout }, index) => <li key={index}>
      <Link to={to} onClick={onNavigate} className={link}><span className="min-w-0 [overflow-wrap:anywhere]">{label}</span><ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" /></Link>
      {checkout && <Link to={checkout} onClick={onNavigate} className={cn(link, 'text-primary')}>O abrir solo el checkout<ArrowUpRight className="size-3.5 shrink-0" aria-hidden="true" /></Link>}
    </li>)}</ul>
  </div>;
}

export function MarketChecklist({ tasks, onNavigate, compact = false }) {
  return <div className={cn('space-y-3 leading-5', compact ? 'text-xs' : 'text-sm')}>
    {tasks.selling && <p className="flex items-center gap-2 px-2 font-medium"><CircleCheck className="size-4 shrink-0 text-primary" aria-hidden="true" />El mercado ya puede vender.</p>}
    <TaskGroup title="Para vender" icon={CircleDashed} tasks={tasks.required} onNavigate={onNavigate} />
    <TaskGroup title="Sin bloquear la venta" icon={Languages} tasks={tasks.pending} onNavigate={onNavigate} />
    <TaskGroup title="Opcionales sin precio" icon={Tag} tasks={tasks.optional} onNavigate={onNavigate} />
  </div>;
}

// Keep the market switch separate from the disclosure so inspecting a different
// market never navigates away from an unsaved editor.
export function MarketNavigation({ store, market, pathname, selected, onNavigate }) {
  const [expanded, setExpanded] = useState(false);
  const id = useId();
  const language = findLanguage(store.language);
  const name = language?.name ?? store.language;
  const tasks = market && marketTasks(market, store.offerId);
  const summary = tasks ? taskSummary(tasks) : 'Cargando estado…';
  return <div>
    <div className="flex items-center gap-1">
      <NavLink to={storeSwitchPath(pathname, store._id)} onClick={onNavigate} className={cn('workspace-nav-link min-w-0 flex-1', selected && 'is-active')} title={store.subdomain || 'Sin dirección'}>
        <span className="workspace-store-flag" aria-hidden="true">{language?.flag ?? '🏳️'}</span>
        <span className="min-w-0">
          <span className="block truncate font-semibold text-foreground">{name}</span>
          <span className={cn('mt-0.5 flex items-center gap-1 text-xs', tasks?.required.length ? 'font-semibold text-primary' : 'text-muted-foreground')}>
            {tasks && !tasks.count && <CircleCheck aria-hidden="true" className="size-3.5 shrink-0" />}{summary}
          </span>
        </span>
      </NavLink>
      <Button type="button" variant="ghost" size="icon" disabled={!tasks} aria-expanded={expanded} aria-controls={id}
        title={expanded ? `Ocultar estado de ${name}` : `Ver estado de ${name}`} aria-label={`Estado de ${name}, ${summary}`} onClick={() => setExpanded(value => !value)}>
        <ChevronDown aria-hidden="true" className={cn(expanded && 'rotate-180')} />
      </Button>
    </div>
    <div id={id} hidden={!expanded} className="mb-3 ml-3 space-y-3 border-l-2 py-2 pl-1">
      {expanded && tasks && <>
        <p className="px-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">{market.subdomain || 'Sin dirección'} · {BASE_CURRENCY}</p>
        <MarketChecklist tasks={tasks} compact onNavigate={onNavigate} />
      </>}
    </div>
  </div>;
}
