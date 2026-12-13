import { useId, useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { ArrowUpRight, ChevronDown, CircleCheck, CircleDashed, Languages, Tag } from 'lucide-react';
import { storeSwitchPath } from '@/lib/panel-routes.js';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { findLanguage } from '../../../shared/languages.js';
import { marketStatus, taskSummary } from './market-status.js';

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

// `tasks`: the status of a market (market-status.js marketStatus).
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
  const tasks = market && marketStatus(market, store.offerId);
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
        <p className="px-2 text-xs text-muted-foreground [overflow-wrap:anywhere]">{market.subdomain || 'Sin dirección'}</p>
        <MarketChecklist tasks={tasks} compact onNavigate={onNavigate} />
      </>}
    </div>
  </div>;
}
