import { cronJobs } from 'convex/server';
import { internal } from './_generated/api';

const crons = cronJobs();

// The exchange rates of the estimated prices, every day at 00:00 UTC, when Frankfurter's day
// rolls over (fx.ts).
crons.daily('exchange rates', { hourUTC: 0, minuteUTC: 0 }, internal.fx.refresh);

export default crons;
