import { adBalance } from '../../shared/profitability.js';
import { BASE_CURRENCY } from '../../shared/currencies.js';
import { formatDate, formatRate, formatUsd } from './format.js';
import { findLanguage } from '../../shared/languages.js';
import { plainLetters } from '../../shared/subdomain.js';

// How the panel says what the Meta spend import knows (convex/ad_spend.ts).
export const marketName = store => `${store.name} · ${findLanguage(store.language)?.name ?? store.language}`;
export const campaignCount = total => total === 1 ? '1 campaña' : `${total} campañas`;
const spendOf = campaigns => campaigns.reduce((sum, campaign) => sum + campaign.spend, 0);

// What the seller reads of a campaign besides its name. Spend Meta attributes to no campaign
// has no ID of its own.
export const campaignDetail = campaign => campaign.unidentified ? 'Meta no lo atribuye a ninguna campaña de la lista' : `ID ${campaign.campaignId}`;

// How many campaigns a list has and what they spent, in a line.
export const campaignsSummary = campaigns => campaigns.length ? `${campaignCount(campaigns.length)} de Meta · ${formatUsd(spendOf(campaigns))} gastados` : 'Sin campañas de Meta';
const bySpend = (a, b) => b.spend - a.spend;

// Where the spend a balance uses comes from, in a few words: the import, or the seller's word
// that the market runs no campaign (ad_spend.ts setNoCampaigns), which counts as zero.
export const NO_CAMPAIGNS = 'Sin campaña';
export const spendSource = noCampaigns => noCampaigns ? NO_CAMPAIGNS : 'Importado de Meta';
// What is said of a market marked that way, wherever its spend is shown.
export const noCampaignsNote = () => `El mercado está marcado «${NO_CAMPAIGNS}»: su gasto cuenta como ${formatUsd(0)}`;

// The campaigns still to be placed, for the picker of a market and the Meta Ads page: the ones
// that have no market and that the seller did not say do not apply, by what they spent, also
// the ones that spent nothing yet. One of another market is taken from that market first.
// Spend Meta attributed to no campaign is only listed while there is some: at zero it is no
// campaign at all. `search` narrows them to the ones whose name or ID has every word typed,
// whatever its accents or capitals.
export function campaignChoices(campaigns = [], search = '') {
  const words = plainLetters(search).split(/\s+/).filter(Boolean);
  return campaigns.filter(campaign => !campaign.storeId && !campaign.excluded && !(campaign.unidentified && !campaign.spend))
    .filter(campaign => {
      const text = plainLetters(`${campaign.name} ${campaign.unidentified ? '' : campaign.campaignId}`);
      return words.every(word => text.includes(word));
    })
    .sort(bySpend);
}

// The campaigns of a market, with what they add up to.
export function marketCampaigns(campaigns = [], storeId) {
  const own = campaigns.filter(campaign => campaign.storeId === storeId).sort(bySpend);
  return { own, spend: spendOf(own), summary: campaignsSummary(own) };
}

// Every campaign that has a market, to see at a glance where each one is: by offer, then by
// market, each with what its campaigns spent, the ones that spent the most first. `stores` is
// stores:list, where a market is named like its offer.
export function campaignsByOffer(campaigns = [], stores = []) {
  const offers = new Map();
  for (const store of stores) {
    const { own, spend } = marketCampaigns(campaigns, store._id);
    if (!own.length) continue;
    const offer = offers.get(store.offerId) ?? { offerId: store.offerId, name: store.name, spend: 0, count: 0, markets: [] };
    offers.set(store.offerId, offer);
    offer.markets.push({ store, campaigns: own, spend });
    offer.spend += spend;
    offer.count += own.length;
  }
  for (const offer of offers.values()) offer.markets.sort(bySpend);
  return [...offers.values()].sort(bySpend);
}

// The balance of a period from the profitability a report measured (analytics.ts adsResult):
// its sales up to the moment against the spend of the last import. While the spend cannot be
// trusted it is shown as partial, and the balance, margin, ROAS and CPA that need it stay pending.
export function periodBalance(profit) {
  const trusted = profit.spend != null && !profit.pending;
  const row = adBalance(
    { revenue: profit.revenue, partialIncome: profit.partialIncome, missingIncome: profit.missingIncome, checkoutPurchases: profit.purchases },
    trusted ? { amount: profit.spend, currency: BASE_CURRENCY } : null, null,
  );
  const known = profit.spend != null;
  return { ...row, spend: profit.spend, clicks: known ? profit.clicks : null, impressions: known ? profit.impressions : null };
}

// How the last pass of one kind went (ad_spend.ts adRuns), or null when it never ran. `usage`
// is the share of its quota Meta reported, in percent: 0 also when Meta reported none.
export function runSummary(run) {
  if (!run) return null;
  const ok = run.errors.length === 0;
  return {
    ok, result: ok ? 'Salió bien' : 'Falló', errors: run.errors,
    detail: [
      formatDate(run.at), run.manual ? 'Manual' : 'Automática',
      `${run.synced} de ${run.accounts} ${run.accounts === 1 ? 'cuenta' : 'cuentas'}`,
      run.requests === 1 ? '1 consulta a Meta' : `${run.requests} consultas a Meta`,
      `Cupo informado por Meta ${formatRate(run.usage / 100)}`,
    ].join(' · '),
  };
}

// Where one ad account stands, in a few words. `problem`: it is not being imported as it should.
export function accountState(account) {
  if (account.closedAt != null) return { text: 'Dada de baja: no se importa', problem: false };
  if (!account.visible) return { text: 'Dejó de verse para el token', problem: true };
  if (account.error) return { text: `Con error: ${account.error}`, problem: true };
  if (account.backfilling) return { text: 'Carga inicial en curso', problem: false };
  return { text: account.syncedAt ? 'Sin errores' : 'Todavía sin importar', problem: false };
}

// The scheduled sync is leaving Meta alone after being turned down (ad_spend.ts `rest`).
export const restNotice = until => until
  ? `Meta rechazó las últimas consultas. Para no insistir, la sincronización automática espera hasta el ${formatDate(until)}. «Sincronizar ahora» consulta en el momento.`
  : null;

// What a period that sets sales against imported spend says under its balance.
export const IMPORTED_SPEND_NOTE = 'Las ventas están al momento y el gasto es el de la última importación de Meta: si el período llega hasta ahora, lo gastado después todavía no figura.';

// Why the spend of a period is pending, or null when it is not.
export function pendingSpend(profit) {
  if (profit.pending === 'none') return `Este mercado todavía no tiene campañas de Meta asignadas: el gasto queda pendiente. Si no tiene ninguna, marcalo «${NO_CAMPAIGNS}» en su Configuración.`;
  if (profit.pending === 'stale') {
    return (profit.staleSince ? `Meta sin actualizar desde el ${formatDate(profit.staleSince)}` : 'El gasto de Meta todavía no se importó')
      + ` (cuenta ${profit.staleAccount}). El balance, el margen, el ROAS y el CPA quedan pendientes.`;
  }
  if (profit.pending === 'backfill') return 'La carga inicial del gasto de Meta todavía no llegó al inicio de este período.';
  return null;
}

// What to say about the ad accounts. A market only hears about the accounts it has campaigns
// in, except while the first import of an account runs: nobody knows yet whose campaigns it has.
// `action` is what the notice offers: giving up an account the token no longer sees, or taking
// back one that showed up again. The Meta Ads page lists every account with its state
// (accountState), so outside a market only the notices that offer something are given.
export function accountNotices(accounts = [], { market = false } = {}) {
  const notices = [];
  for (const account of accounts) {
    if (account.ignored) continue;
    const own = !market || account.inMarket;
    const name = `«${account.name}»`;
    if (account.closedAt != null) {
      if (account.visible && own) notices.push({ accountId: account.accountId, action: 'reopen', text: `La cuenta publicitaria ${name} volvió a verse. Sigue dada de baja y su gasto no se importa.` });
    } else if (!account.visible) {
      if (own) notices.push({ accountId: account.accountId, action: 'close', text: `La cuenta publicitaria ${name} dejó de verse${account.syncedAt ? ` (última importación: ${formatDate(account.syncedAt)})` : ''}. Mientras siga así, su gasto no se actualiza.` });
    } else if (!market) {
      continue;
    } else if (account.backfilling) {
      notices.push({ accountId: account.accountId, action: null, text: `Cuenta nueva ${name}: gasto todavía incompleto. Su carga inicial sigue en curso.` });
    } else if (account.error && own) {
      notices.push({ accountId: account.accountId, action: null, text: `La cuenta publicitaria ${name} no se pudo importar${account.errorAt ? ` (${formatDate(account.errorAt)})` : ''}. Meta respondió: ${account.error}` });
    }
  }
  return notices;
}
