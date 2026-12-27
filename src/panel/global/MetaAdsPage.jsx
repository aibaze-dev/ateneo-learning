import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useAction, useMutation, useQuery } from 'convex/react';
import { ChevronDown, CircleAlert, CircleCheck, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { EmptyState, ErrorAlert, PageSkeleton } from '@/components/Field.jsx';
import { api } from '@/lib/api.js';
import { accountNotices, accountState, campaignChoices, campaignCount, campaignsByOffer, campaignsSummary, marketName, restNotice, runSummary } from '@/lib/ad-spend.js';
import { errorText, formatDate, formatUsd } from '@/lib/format.js';
import { STORE_SECTIONS, storeSectionPath } from '@/lib/panel-routes.js';
import { SPEND_SETTLED_DAYS, SPEND_SYNC_MINUTES } from '../../../shared/analytics.js';
import { AdNotice } from '../analytics/PeriodProfit.jsx';
import { CampaignRow } from '../market/MarketCampaigns.jsx';
import { MarketLabel } from '../PanelContext.jsx';

function Unassigned({ campaign, stores, busy, onAssign, onExclude }) {
  const [storeId, setStoreId] = useState('');
  const label = 'Mercado de ' + campaign.name;
  return <CampaignRow campaign={campaign} wide>
    <div className="flex flex-wrap items-center gap-2">
      <div className="min-w-0 flex-1 @[44rem]:w-64 @[44rem]:flex-none">
        <NativeSelect aria-label={label} value={storeId} disabled={busy} onChange={event => setStoreId(event.target.value)}>
          <option value="" disabled>Elegí un mercado</option>
          {stores.map(store => <option key={store._id} value={store._id}>{marketName(store)}</option>)}
        </NativeSelect>
      </div>
      <Button variant="outline" disabled={busy || !storeId} onClick={() => onAssign(campaign.campaignId, storeId)}>Asignar</Button>
      <Button variant="ghost" disabled={busy} aria-label={`${campaign.name} no aplica`} onClick={() => onExclude(campaign.campaignId)}>No aplica</Button>
    </div>
  </CampaignRow>;
}

// How the last pass of one kind went. `never` is what to say of one that has not run yet and
// `retry` when one that failed is tried again, so a failure in sight explains itself.
function Run({ title, run, never, retry }) {
  const summary = runSummary(run);
  return <div className="rounded-xl border bg-card px-4 py-3">
    <h3 className="text-sm font-medium text-muted-foreground">{title}</h3>
    {summary ? <>
      <p className="mt-1 flex items-center gap-2 text-base font-semibold">
        {summary.ok ? <CircleCheck className="size-4 shrink-0 text-primary" aria-hidden="true" /> : <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden="true" />}{summary.result}
      </p>
      <p className="mt-1 text-xs leading-5 text-muted-foreground">{summary.detail}</p>
      {summary.errors.map((message, index) => <p key={index} role="alert" className="mt-1 text-sm leading-5 text-destructive [overflow-wrap:anywhere]">Meta respondió: {message}</p>)}
      {!summary.ok && retry && <p className="mt-1 text-xs leading-5 text-muted-foreground">{retry}</p>}
    </> : <p className="mt-1 text-sm leading-5 text-muted-foreground">{never}</p>}
  </div>;
}

// Every campaign that has a market, by offer and by market, to see at a glance where each one
// is. They are changed from the settings of each market.
function PlacedCampaigns({ offers }) {
  return <div className="space-y-3">
    {offers.map(offer => <article key={offer.offerId} className="dashboard-card px-4 py-3 sm:px-5">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h3 className="text-base font-semibold [overflow-wrap:anywhere]">{offer.name}</h3>
        <p className="text-xs text-muted-foreground">{campaignCount(offer.count)} · <strong className="font-semibold text-foreground tabular-nums">{formatUsd(offer.spend)}</strong> gastados</p>
      </header>
      {offer.markets.map(({ store, campaigns, spend }) => <div key={store._id} className="mt-3 border-t pt-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-sm">
          <p className="font-medium"><MarketLabel store={store} /></p>
          <p className="text-xs text-muted-foreground">
            <strong className="font-semibold text-foreground tabular-nums">{formatUsd(spend)}</strong> gastados · <Link className="font-medium underline underline-offset-4" to={storeSectionPath(store._id, STORE_SECTIONS.settings)}>Cambiar sus campañas</Link>
          </p>
        </div>
        <ul className="mt-1 divide-y">
          {campaigns.map(campaign => <CampaignRow key={campaign.campaignId} campaign={campaign} />)}
        </ul>
      </div>)}
    </article>)}
  </div>;
}

// Everything about the spend imported from Meta that belongs to no market: whether the last
// imports went well, each ad account, the campaigns that still have no market, whether they
// spent or not, where every other one is and the ones the seller said do not apply, which
// count in no balance.
export default function MetaAdsPage() {
  const status = useQuery(api.adSpend.status, {});
  const stores = useQuery(api.stores.list, {});
  const assign = useMutation(api.adSpend.assign);
  const exclude = useMutation(api.adSpend.exclude);
  const closeAccount = useMutation(api.adSpend.closeAccount);
  const refresh = useAction(api.adSpend.refresh);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (status === undefined) return <PageSkeleton label="Cargando Meta Ads" />;
  // What Meta answered to a sync is in the state of the imports: only what could not even be
  // asked is said here.
  async function run(work, fallback) {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (cause) {
      setError(errorText(cause, fallback));
    } finally {
      setBusy(false);
    }
  }
  const accounts = status.accounts.filter(account => !account.ignored);
  const notices = accountNotices(status.accounts);
  const resting = restNotice(status.restingUntil);
  const loose = campaignChoices(status.campaigns);
  const excluded = status.campaigns.filter(campaign => campaign.excluded);
  const placed = campaignsByOffer(status.campaigns, stores);
  const setExcluded = (campaignId, value) => run(() => exclude({ campaignId, excluded: value }), 'No se pudo cambiar la campaña. Volvé a intentar.');
  return <div className="@container space-y-6">
    <header className="flex flex-wrap items-end justify-between gap-3 border-b pb-4">
      <div className="min-w-0 space-y-1.5">
        <h1 className="text-3xl font-semibold tracking-tight sm:text-4xl">Meta Ads</h1>
        <p className="text-sm leading-6 text-muted-foreground">El gasto publicitario que Ateneo importa de Meta, por campaña y por hora.</p>
      </div>
      {status.configured && <Button variant="outline" disabled={busy} onClick={() => run(() => refresh({}), 'No se pudo sincronizar el gasto de Meta.')}>
        <RefreshCw aria-hidden="true" />{busy ? 'Sincronizando…' : 'Sincronizar ahora'}
      </Button>}
    </header>
    {!status.configured ? <EmptyState title="La importación de Meta no está configurada">
      <p>Cargá en Convex el secreto <code>META_ADS_TOKENS</code> con el token de tu portafolio comercial. Mientras tanto, cada mercado usa el gasto cargado a mano.</p>
    </EmptyState> : <>
      <ErrorAlert>{error}</ErrorAlert>
      <section aria-labelledby="meta-runs" className="space-y-3">
        <h2 id="meta-runs" className="text-xl font-semibold tracking-tight">Importaciones</h2>
        {resting && <AdNotice>{resting}</AdNotice>}
        <div className="grid gap-3 @[44rem]:grid-cols-2">
          <Run title="Última sincronización" run={status.runs.recent}
            never={status.autoSync ? `Todavía no corrió. Es cada ${SPEND_SYNC_MINUTES} minutos.` : 'Todavía no corrió. En este entorno se sincroniza a pedido.'}
            retry={status.autoSync ? 'Se vuelve a intentar sola en la próxima sincronización.' : 'Volvé a intentar con «Sincronizar ahora».'} />
          <Run title={`Última sincronización diaria (${SPEND_SETTLED_DAYS} días)`} run={status.runs.daily}
            never={status.autoSync ? 'Todavía no corrió. Es una vez al día.' : 'Todavía no corrió. En este entorno no hay sincronización diaria.'}
            retry={status.autoSync && 'Se vuelve a intentar sola en la próxima diaria. Hasta entonces queda marcada, aunque la sincronización común salga bien.'} />
        </div>
        <p className="text-xs leading-5 text-muted-foreground">La sincronización trae hoy y ayer. La diaria vuelve a traer los últimos {SPEND_SETTLED_DAYS} días, que es hasta donde Meta corrige cifras.</p>
      </section>
      <section aria-labelledby="meta-accounts" className="space-y-3">
        <h2 id="meta-accounts" className="text-xl font-semibold tracking-tight">Cuentas publicitarias</h2>
        {notices.map(notice => <AdNotice key={notice.accountId}>
          {notice.text}
          <Button variant="link" className="h-auto min-h-11 px-1 text-sm underline" disabled={busy}
            onClick={() => run(() => closeAccount({ accountId: notice.accountId, closed: notice.action === 'close' }), 'No se pudo cambiar la cuenta. Volvé a intentar.')}>
            {notice.action === 'close' ? 'Esta cuenta ya no se usa' : 'Volver a importarla'}
          </Button>
        </AdNotice>)}
        {accounts.length > 0 ? <ul className="dashboard-card divide-y px-4 sm:px-5">
          {accounts.map(account => {
            const state = accountState(account);
            return <li key={account.accountId} className="grid gap-x-4 gap-y-1 py-3 text-sm @[44rem]:grid-cols-[minmax(0,1fr)_auto] @[44rem]:items-center">
              <div className="min-w-0">
                <p className="font-medium [overflow-wrap:anywhere]">{account.name}</p>
                <p className="text-xs leading-5 text-muted-foreground">{account.syncedAt ? `Última importación buena ${formatDate(account.syncedAt)}` : 'Sin importaciones todavía'}</p>
              </div>
              <p className={state.problem ? 'font-medium text-destructive [overflow-wrap:anywhere]' : 'text-muted-foreground'}>{state.text}</p>
            </li>;
          })}
        </ul> : <p className="text-sm text-muted-foreground">El token todavía no mostró ninguna cuenta en USD. Aparecen con la primera sincronización.</p>}
      </section>
      <section aria-labelledby="meta-loose" className="space-y-3">
        <h2 id="meta-loose" className="text-xl font-semibold tracking-tight">Campañas sin mercado</h2>
        {loose.length > 0 ? <>
          <p className="text-xs leading-5 text-muted-foreground">{campaignsSummary(loose)}. Su gasto cuenta en el total de Ateneo y en ningún mercado. Si una es de un mercado, elegilo acá o desde la Configuración de ese mercado. Con «No aplica» deja de contar en todos lados.</p>
          {stores ? <ul className="dashboard-card divide-y px-4 sm:px-5">
            {loose.map(campaign => <Unassigned key={campaign.campaignId} campaign={campaign} stores={stores} busy={busy}
              onAssign={(campaignId, storeId) => run(() => assign({ campaignId, storeId }), 'No se pudo asignar la campaña. Volvé a intentar.')}
              onExclude={campaignId => setExcluded(campaignId, true)} />)}
          </ul> : <p role="status" className="text-sm">Cargando los mercados…</p>}
        </> : <p className="text-sm text-muted-foreground">No hay campañas sin mercado.</p>}
      </section>
      <section aria-labelledby="meta-placed" className="space-y-3">
        <h2 id="meta-placed" className="text-xl font-semibold tracking-tight">Campañas por oferta y mercado</h2>
        {!stores ? <p role="status" className="text-sm">Cargando los mercados…</p>
          : placed.length > 0 ? <PlacedCampaigns offers={placed} />
            : <p className="text-sm text-muted-foreground">Todavía no hay campañas con mercado. Se eligen arriba o en la Configuración de cada mercado.</p>}
      </section>
      {excluded.length > 0 && <details className="group">
        <summary className="flex min-h-11 w-fit cursor-pointer list-none items-center gap-2 rounded-md border px-3 text-sm font-medium hover:bg-accent">
          Campañas que no aplican ({excluded.length})<ChevronDown size={16} className="group-open:rotate-180" aria-hidden="true" />
        </summary>
        <p className="mt-2 text-xs leading-5 text-muted-foreground">No cuentan en ningún balance, tampoco en el total de Ateneo. Se siguen importando, así que al volver a contarlas traen todo su gasto.</p>
        <ul className="dashboard-card mt-2 divide-y px-4 sm:px-5">
          {excluded.map(campaign => <CampaignRow key={campaign.campaignId} campaign={campaign} wide>
            <Button variant="outline" disabled={busy} aria-label={`Volver a contar ${campaign.name}`} onClick={() => setExcluded(campaign.campaignId, false)}>Volver a contar</Button>
          </CampaignRow>)}
        </ul>
      </details>}
    </>}
  </div>;
}
