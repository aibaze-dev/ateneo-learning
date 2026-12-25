import { adBalance } from '../../shared/profitability.js';
import { BASE_CURRENCY } from '../../shared/currencies.js';
import { formatClock, formatDate, formatUsd } from './format.js';
import { findLanguage } from '../../shared/languages.js';
import { plainLetters } from '../../shared/subdomain.js';

// How the panel says what the Meta spend import knows (convex/ad_spend.ts).
export const marketName = store => `${store.name} · ${findLanguage(store.language)?.name ?? store.language}`;
export const campaignCount = total => total === 1 ? 'una campaña de Meta' : `${total} campañas de Meta`;
const spendOf = campaigns => campaigns.reduce((sum, campaign) => sum + campaign.spend, 0);

// What the seller reads of a campaign besides its name. Spend Meta attributes to no campaign
// has no ID of its own.
export const campaignDetail = campaign => campaign.unidentified ? 'Meta no lo atribuye a ninguna campaña de la lista' : `ID ${campaign.campaignId}`;

// The campaigns a market can take, for its picker: the ones without a market first, then the
// ones of other markets, each group by what it spent. One the seller said does not apply is
// not offered. `search` narrows them to the ones whose name or ID has every word typed,
// whatever its accents or capitals.
export function campaignChoices(campaigns = [], storeId, search = '') {
  const words = plainLetters(search).split(/\s+/).filter(Boolean);
  return campaigns.filter(campaign => campaign.storeId !== storeId && !campaign.excluded)
    .filter(campaign => {
      const text = plainLetters(`${campaign.name} ${campaign.unidentified ? '' : campaign.campaignId}`);
      return words.every(word => text.includes(word));
    })
    .sort((a, b) => Boolean(a.storeId) - Boolean(b.storeId) || b.spend - a.spend);
}

// The campaigns of a market, with what they add up to.
export function marketCampaigns(campaigns = [], storeId) {
  const own = campaigns.filter(campaign => campaign.storeId === storeId).sort((a, b) => b.spend - a.spend);
  return { own, spend: spendOf(own), summary: own.length ? `${campaignCount(own.length)} · ${formatUsd(spendOf(own))} gastados` : 'Sin campañas de Meta' };
}

// The balance of a period from the profitability a report measured (analytics.ts adsResult):
// income and spend over the same stretch. While the spend cannot be trusted it is shown as
// partial, and the balance, margin, ROAS and CPA that need it stay pending.
export function periodBalance(profit) {
  const trusted = profit.spend != null && !profit.pending;
  const row = adBalance(
    { revenue: profit.revenue, partialIncome: profit.partialIncome, missingIncome: profit.missingIncome, checkoutPurchases: profit.purchases },
    trusted ? { amount: profit.spend, currency: BASE_CURRENCY } : null, null,
  );
  const known = profit.spend != null;
  return { ...row, spend: profit.spend, clicks: known ? profit.clicks : null, impressions: known ? profit.impressions : null };
}

// The scheduled sync is leaving Meta alone after being turned down (ad_spend.ts `rest`).
export const restNotice = until => until
  ? `Meta rechazó las últimas consultas. Para no insistir, la sincronización automática espera hasta las ${formatClock(until)} del ${formatDate(until)}. «Sincronizar ahora» consulta en el momento.`
  : null;

// Why the spend of a period is pending, or null when it is not.
export function pendingSpend(profit) {
  if (profit.pending === 'none') return 'Este mercado todavía no tiene campañas de Meta asignadas: el gasto queda pendiente.';
  if (profit.pending === 'stale') {
    return (profit.staleSince ? `Meta sin actualizar desde las ${formatClock(profit.staleSince)} del ${formatDate(profit.staleSince)}` : 'El gasto de Meta todavía no se importó')
      + ` (cuenta ${profit.staleAccount}). El balance, el margen, el ROAS y el CPA quedan pendientes.`;
  }
  if (profit.pending === 'backfill') return 'La carga inicial del gasto de Meta todavía no llegó al inicio de este período.';
  if (profit.pending === 'hours') return 'Todavía no hay ninguna hora completa con el gasto confirmado en este período.';
  return null;
}

// The stretch a period's profitability was measured over, which ends at the last covered hour.
export const measuredSpan = (profit, hourly) => hourly
  ? `Medido de ${formatClock(profit.from)} a ${formatClock(profit.until)}`
  : `Medido hasta el ${formatDate(profit.until)}`;

// What to say about the ad accounts. A market only hears about the accounts it has campaigns
// in, except while the first import of an account runs: nobody knows yet whose campaigns it has.
// `action` is what the notice offers: giving up an account the token no longer sees, or taking
// back one that showed up again.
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
    } else if (account.backfilling) {
      notices.push({ accountId: account.accountId, action: null, text: market
        ? `Cuenta nueva ${name}: gasto todavía incompleto. Su carga inicial sigue en curso.`
        : `Cuenta nueva detectada: ${name}. Su gasto todavía está incompleto mientras termina la carga inicial.` });
    } else if (account.error && own) {
      notices.push({ accountId: account.accountId, action: null, text: `La cuenta publicitaria ${name} no se pudo importar${account.errorAt ? ` (${formatDate(account.errorAt)})` : ''}. Meta respondió: ${account.error}` });
    }
  }
  return notices;
}
