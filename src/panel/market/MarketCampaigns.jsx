import { useState } from 'react';
import { useMutation } from 'convex/react';
import { Megaphone, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ErrorAlert, Field } from '@/components/Field.jsx';
import { api } from '@/lib/api.js';
import { campaignChoices, campaignCount, campaignDetail, marketCampaigns } from '@/lib/ad-spend.js';
import { errorText, formatUsd } from '@/lib/format.js';

// One imported campaign in a list, with what the seller can do with it at its side. `wide`:
// what goes at its side needs room, so it only sits there in a wide list.
export function CampaignRow({ campaign, wide = false, children }) {
  const beside = wide ? '@[44rem]:grid-cols-[minmax(0,1fr)_auto] @[44rem]:items-center' : '@[28rem]:grid-cols-[minmax(0,1fr)_auto] @[28rem]:items-center';
  return <li className={`grid gap-x-4 gap-y-2 py-3 ${beside}`}>
    <div className="min-w-0 text-sm">
      <p className="font-medium [overflow-wrap:anywhere]">{campaign.name}</p>
      <p className="text-xs leading-5 text-muted-foreground">
        <span className="tabular-nums">{campaignDetail(campaign)}</span> · <strong className="font-semibold text-foreground tabular-nums">{formatUsd(campaign.spend)}</strong> gastados
      </p>
    </div>
    {children}
  </li>;
}

// The campaigns that have no market, to add them one after another: the search narrows them
// by name or ID, and the dialog stays open until the seller closes it. One of another market
// is not offered: it is taken from that market first.
function Picker({ store, campaigns, busy, onAssign, onClose }) {
  const [search, setSearch] = useState('');
  const available = campaignChoices(campaigns);
  const found = campaignChoices(campaigns, search);
  return <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
    <DialogContent className="max-w-xl @container">
      <DialogTitle>Agregar campañas</DialogTitle>
      <DialogDescription>Elegí entre las campañas de Meta que todavía no tienen mercado. Cada campaña pertenece a un solo mercado.</DialogDescription>
      {available.length > 0 ? <>
        <Field label="Buscar campaña" hint="Por nombre o por ID.">{props =>
          <Input {...props} type="search" autoFocus autoComplete="off" value={search} onChange={event => setSearch(event.target.value)} />}</Field>
        <p role="status" className="text-xs text-muted-foreground">
          {found.length === 0 ? `Ninguna campaña coincide con «${search.trim()}».` : campaignCount(found.length)}
        </p>
        {found.length > 0 && <ul aria-label="Campañas para agregar" className="-mt-3 max-h-[50dvh] divide-y overflow-y-auto border-y pr-2">
          {found.map(campaign => <CampaignRow key={campaign.campaignId} campaign={campaign}>
            <Button type="button" variant="outline" disabled={busy} aria-label={`Agregar ${campaign.name}`} onClick={() => onAssign(campaign.campaignId, store._id)}>Agregar</Button>
          </CampaignRow>)}
        </ul>}
      </> : <p role="status" className="text-sm">No quedan campañas sin mercado para agregar. Una que ya está en otro mercado se quita primero desde ese mercado.</p>}
    </DialogContent>
  </Dialog>;
}

// Which Meta campaigns are this market's: the seller's choice, and the only thing that decides
// whose spend it counts. A campaign without a market is no one's, and that is no warning.
// `status` is ad_spend:status. Every button says its type, so the block can sit next to the
// form of the market's settings.
export default function MarketCampaigns({ store, status }) {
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
    } catch (cause) {
      setError(errorText(cause, 'No se pudo cambiar la campaña. Volvé a intentar.'));
    } finally {
      setBusy(false);
    }
  }
  return <section aria-labelledby="meta-campaigns-title" className="dashboard-card @container space-y-3 p-4 sm:p-5">
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="min-w-0">
        <h2 id="meta-campaigns-title" className="flex items-center gap-2 text-lg font-semibold tracking-tight"><Megaphone size={19} aria-hidden="true" />Campañas de Meta de este mercado</h2>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">{summary} · El gasto del mercado es la suma de sus campañas.</p>
      </div>
      <Button type="button" variant="outline" onClick={() => setPicking(true)}><Plus aria-hidden="true" />Agregar campañas</Button>
    </header>
    <ErrorAlert>{error}</ErrorAlert>
    {own.length > 0 ? <ul className="divide-y">
      {own.map(campaign => <CampaignRow key={campaign.campaignId} campaign={campaign}>
        <Button type="button" variant="outline" disabled={busy} aria-label={`Quitar ${campaign.name}`} onClick={() => move(campaign.campaignId, null)}>Quitar</Button>
      </CampaignRow>)}
    </ul> : <p className="text-sm text-muted-foreground">Este mercado todavía no tiene campañas de Meta: su balance usa el gasto cargado a mano.</p>}
    {picking && <Picker store={store} campaigns={status.campaigns} busy={busy} onAssign={move} onClose={() => setPicking(false)} />}
  </section>;
}
