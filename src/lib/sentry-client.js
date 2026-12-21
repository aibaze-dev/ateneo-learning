import { init, captureEvent } from '@sentry/react';
import { presenceSessionId } from '../storefront/storage.js';

// Only the storefront supplies breadcrumbs. No automatic click, input or network capture.
export function createSender(dsn, currentRoute) {
  init({
    dsn,
    environment: import.meta.env.VITE_SENTRY_ENVIRONMENT || 'development',
    defaultIntegrations: false,
    sendClientReports: false,
    dataCollection: { userInfo: false, httpHeaders: false, cookies: false, httpBodies: [], urlQueryParams: false },
    transportOptions: { fetchOptions: { referrerPolicy: 'no-referrer', credentials: 'omit' } },
    beforeSend(event, hint) {
      const route = currentRoute();
      // Queued events and late Stripe results belong to the original market.
      // Only our sender supplies this hint. Never send from outside the store.
      const market = hint?.data?.buyerMarket ?? route?.market;
      if (!route || !market || market !== event.tags?.market) return null;
      // Never forward SDK user fields or buyer contact details.
      const id = presenceSessionId(market);
      const { event_id, timestamp, platform, environment, release, level, exception, tags, extra, fingerprint, debug_meta } = event;
      const breadcrumbs = event.breadcrumbs?.filter(item => item?.category === 'ateneo');
      return { breadcrumbs, event_id, timestamp, platform, environment, release, level, exception, tags, extra, fingerprint, debug_meta, ...(id && { user: { id } }) };
    },
  });
  return event => captureEvent(event, { data: { buyerMarket: event.tags.market } });
}
