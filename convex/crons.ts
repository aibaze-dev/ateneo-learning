import { cronJobs, makeFunctionReference } from 'convex/server';
import { internal } from './_generated/api';
import { SPEND_SYNC_MINUTES } from '../shared/analytics';

const crons = cronJobs();

// The exchange rates of the estimated prices, every day at 00:00 UTC, when Frankfurter's day
// rolls over (fx.ts).
crons.daily('exchange rates', { hourUTC: 0, minuteUTC: 0 }, internal.fx.refresh);

// Meta's ad spend (ad_spend.ts): the last two account days every half hour, and once a day
// the 28 days Meta may still correct. Both do nothing unless the deployment sets
// META_ADS_AUTO_SYNC. They run at fixed minutes, so the daily one never asks Meta at the same
// time as another, and an hour is confirmed at half past the next (SPEND_SETTLE_MS).
const syncAdSpend = makeFunctionReference<'action', { days?: number }>('ad_spend:sync');
const syncMinutes = Array.from({ length: 60 / SPEND_SYNC_MINUTES }, (_, pass) => pass * SPEND_SYNC_MINUTES).join(',');
crons.cron('meta ad spend', `${syncMinutes} * * * *`, syncAdSpend, {});
crons.daily('meta ad spend of settled days', { hourUTC: 1, minuteUTC: 15 }, syncAdSpend, { days: 28 });

export default crons;
