import { useState } from 'react';
import { useAction, useMutation, useQuery } from 'convex/react';
import { Megaphone, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { ErrorAlert } from '@/components/Field.jsx';
import { api } from '@/lib/api.js';
import { accountNotices, campaignDetail, marketName, restNotice } from '@/lib/ad-spend.js';
import { errorText, formatDate, formatUsd } from '@/lib/format.js';
import { AdNotice } from './PeriodProfit.jsx';

function Unassigned({ campaign, stores, busy, onAssign }) {
  const [storeId, setStoreId] = useState('');
  const label = 'Mercado de ' + campaign.name;
  return <li className="grid gap-x-4 gap-y-2 py-3 @[44rem]:grid-cols-[minmax(0,1fr)_auto] @[44rem]:items-center">
    <div className="min-w-0 text-sm">
      <p className="font-medium [overflow-wrap:anywhere]">{campaign.name}</p>
      <p className="text-xs leading-5 text-muted-foreground">
        <span className="tabular-nums">{campaignDetail(campaign)}</span> · <strong className="font-semibold text-foreground tabular-nums">{formatUsd(campaign.spend)}</strong> gastados
      </p>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      <div className="min-w-0 flex-1 @[44rem]:w-64 @[44rem]:flex-none">
        <NativeSelect aria-label={label} value={storeId} disabled={busy} onChange={event => setStoreId(event.target.value)}>
          <option value="" disabled>Elegí un mercado</option>
          {stores.map(store => <option key={store._id} value={store._id}>{marketName(store)}</option>)}
        </NativeSelect>
      </div>
      <Button variant="outline" disabled={busy || !storeId} onClick={() => onAssign(campaign.campaignId, storeId)}>Asignar</Button>
    </div>
  </li>;
}

// What the import of Meta's spend needs from the seller, for every market at once: the ad
// accounts that are new, lost or failing, and the campaigns that still have no market.
// `onChange`: something that moves the balances was done.
export default function AdImport({ onChange }) {
  const status = useQuery(api.adSpend.status, {});
  const stores = useQuery(api.stores.list, {});
  const assign = useMutation(api.adSpend.assign);
  const closeAccount = useMutation(api.adSpend.closeAccount);
  const refresh = useAction(api.adSpend.refresh);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!status?.configured) return null;
  async function run(work, fallback) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const result = await work();
      if (result?.errors?.length) setError('Meta no respondió para todas las cuentas: ' + result.errors.join(' · '));
      onChange?.();
    } catch (cause) {
      setError(errorText(cause, fallback));
    } finally {
      setBusy(false);
    }
  }
  const accounts = status.accounts.filter(account => !account.ignored && account.closedAt == null);
  const synced = accounts.map(account => account.syncedAt).filter(Boolean);
  const notices = accountNotices(status.accounts);
  const resting = restNotice(status.restingUntil);
  return <section aria-labelledby="ad-import" className="dashboard-card @container space-y-3 p-4 sm:p-5">
    <header className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <div className="min-w-0">
        <h2 id="ad-import" className="flex items-center gap-2 text-lg font-semibold tracking-tight"><Megaphone size={19} aria-hidden="true" />Gasto importado de Meta</h2>
        <p className="mt-1 text-xs leading-5 text-muted-foreground">
          {accounts.length === 1 ? '1 cuenta publicitaria' : `${accounts.length} cuentas publicitarias`}
          {synced.length > 0 && ` · Última importación ${formatDate(Math.min(...synced))}`}
          {!status.autoSync && ' · En este entorno se sincroniza a pedido'}
        </p>
      </div>
      <Button variant="outline" disabled={busy} onClick={() => run(() => refresh({}), 'No se pudo sincronizar el gasto de Meta.')}>
        <RefreshCw aria-hidden="true" />{busy ? 'Sincronizando…' : 'Sincronizar ahora'}
      </Button>
    </header>
    <ErrorAlert>{error}</ErrorAlert>
    {resting && <AdNotice>{resting}</AdNotice>}
    {notices.map(notice => <AdNotice key={notice.accountId}>
      {notice.text}
      {notice.action && <Button variant="link" className="h-auto min-h-11 px-1 text-sm underline" disabled={busy}
        onClick={() => run(() => closeAccount({ accountId: notice.accountId, closed: notice.action === 'close' }), 'No se pudo cambiar la cuenta. Volvé a intentar.')}>
        {notice.action === 'close' ? 'Esta cuenta ya no se usa' : 'Volver a importarla'}
      </Button>}
    </AdNotice>)}
    {status.unassigned.length > 0 ? <div>
      <h3 className="text-sm font-semibold">Campañas sin mercado</h3>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">Su gasto cuenta en el total de Ateneo y en ningún mercado. Si una es de un mercado, elegilo acá o desde las analíticas de ese mercado.</p>
      {stores ? <ul className="mt-1 divide-y">
        {status.unassigned.map(campaign => <Unassigned key={campaign.campaignId} campaign={campaign} stores={stores} busy={busy}
          onAssign={(campaignId, storeId) => run(() => assign({ campaignId, storeId }), 'No se pudo asignar la campaña. Volvé a intentar.')} />)}
      </ul> : <p role="status" className="mt-2 text-sm">Cargando los mercados…</p>}
    </div> : accounts.length > 0 && <p className="text-sm text-muted-foreground">Todas las campañas importadas tienen su mercado.</p>}
  </section>;
}
