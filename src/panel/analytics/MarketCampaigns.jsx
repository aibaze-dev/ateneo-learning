import { useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { ChevronDown, Megaphone, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ErrorAlert, Field } from '@/components/Field.jsx';
import { api } from '@/lib/api.js';
import { campaignChoices, campaignDetail, marketCampaigns, marketName } from '@/lib/ad-spend.js';
import { errorText, formatUsd } from '@/lib/format.js';

function Campaign({ campaign, note, children }) {
  return <li className="grid gap-x-4 gap-y-2 py-3 @[28rem]:grid-cols-[minmax(0,1fr)_auto] @[28rem]:items-center">
    <div className="min-w-0 text-sm">
      <p className="font-medium [overflow-wrap:anywhere]">{campaign.name}</p>
      <p className="text-xs leading-5 text-muted-foreground">
        <span className="tabular-nums">{campaignDetail(campaign)}</span> · <strong className="font-semibold text-foreground tabular-nums">{formatUsd(campaign.spend)}</strong> gastados{note && ` · ${note}`}
      </p>
    </div>
    {children}
  </li>;
}

// The campaigns the market does not have, to add them one after another: the search narrows
// them by name or ID, and the dialog stays open until the seller closes it.
function Picker({ store, campaigns, busy, onAssign, onClose }) {
  const stores = useQuery(api.stores.list, {});
  const [search, setSearch] = useState('');
  const available = campaignChoices(campaigns, store._id);
  const found = campaignChoices(campaigns, store._id, search);
  const owner = campaign => stores?.find(other => other._id === campaign.storeId);
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-w-xl @container">
      <DialogTitle>Agregar campañas</DialogTitle>
      <DialogDescription>Elegí las campañas de Meta de este mercado. Cada campaña pertenece a un solo mercado.</DialogDescription>
      {available.length > 0 ? <>
        <Field label="Buscar campaña" hint="Por nombre o por ID.">{props =>
          <Input {...props} type="search" autoFocus autoComplete="off" value={search} onChange={event => setSearch(event.target.value)} />}</Field>
        <p role="status" className="text-xs text-muted-foreground">
          {found.length === 0 ? `Ninguna campaña coincide con «${search.trim()}».` : found.length === 1 ? '1 campaña' : `${found.length} campañas`}
        </p>
        {found.length > 0 && <ul aria-label="Campañas para agregar" className="-mt-3 max-h-[50dvh] divide-y overflow-y-auto border-y pr-2">
          {found.map(campaign => {
            const other = campaign.storeId ? owner(campaign) : null;
            return <Campaign key={campaign.campaignId} campaign={campaign} note={campaign.storeId ? `Hoy en ${other ? marketName(other) : 'otro mercado'}` : ''}>
              <Button type="button" variant="outline" disabled={busy} aria-label={`${campaign.storeId ? 'Mover acá' : 'Agregar'} ${campaign.name}`} onClick={() => onAssign(campaign.campaignId, store._id)}>
                {campaign.storeId ? 'Mover acá' : 'Agregar'}
              </Button>
            </Campaign>;
          })}
        </ul>}
      </> : <p role="status" className="text-sm">No quedan campañas importadas para agregar.</p>}
    </DialogContent>
  </Dialog>;
}

// Which Meta campaigns are this market's: the seller's choice, and the only thing that decides
// whose spend it counts. A campaign without a market is no one's, and that is no warning.
// `status` is ad_spend:status; `onChange` reads the balances again; `expanded` shows the list
// open, where the campaigns are what the page is about. Every button says its type, so the
// block can sit next to a form.
export default function MarketCampaigns({ store, status, onChange, expanded = false }) {
  const assign = useMutation(api.adSpend.assign);
  const [picking, setPicking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!status?.configured) return null;
  const { own, summary } = marketCampaigns(status.campaigns, store._id);
  async function move(campaignId, storeId) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await assign({ campaignId, storeId });
      onChange?.();
    } catch (cause) {
      setError(errorText(cause, 'No se pudo cambiar la campaña. Volvé a intentar.'));
    } finally {
      setBusy(false);
    }
  }
  return <section id="meta-campaigns" aria-labelledby="meta-campaigns-title" tabIndex={-1} className="dashboard-card @container scroll-mt-24 space-y-3 p-4 sm:p-5">
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="min-w-0">
        <h2 id="meta-campaigns-title" className="flex items-center gap-2 text-lg font-semibold tracking-tight"><Megaphone size={19} aria-hidden="true" />Campañas de Meta de este mercado</h2>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{summary} · El gasto del mercado es la suma de sus campañas.</p>
      </div>
      <Button type="button" variant="outline" onClick={() => setPicking(true)}><Plus aria-hidden="true" />Agregar campañas</Button>
    </header>
    <ErrorAlert>{error}</ErrorAlert>
    {own.length > 0 ? <details className="group" open={expanded || undefined}>
      <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-md border px-3 text-sm font-medium hover:bg-accent">
        Ver las campañas del mercado<ChevronDown size={16} className="group-open:rotate-180" aria-hidden="true" />
      </summary>
      <ul className="mt-1 divide-y">
        {own.map(campaign => <Campaign key={campaign.campaignId} campaign={campaign}>
          <Button type="button" variant="outline" disabled={busy} aria-label={`Quitar ${campaign.name}`} onClick={() => move(campaign.campaignId, null)}>Quitar</Button>
        </Campaign>)}
      </ul>
    </details> : <p className="text-sm text-muted-foreground">Este mercado todavía no tiene campañas de Meta: su balance usa el gasto cargado a mano.</p>}
    {picking && <Picker store={store} campaigns={status.campaigns} busy={busy} onAssign={move} onClose={() => setPicking(false)} />}
  </section>;
}
