import { init, captureEvent } from '@sentry/react';

// The caller constructs events from a closed set of codes and safe fields.
// No session tracking, replay, tracing, automatic handlers or breadcrumbs.
export function createSender(dsn, currentRoute) {
  init({
    dsn,
    environment: import.meta.env.VITE_SENTRY_ENVIRONMENT || 'development',
    defaultIntegrations: false,
    sendClientReports: false,
    dataCollection: { userInfo: false, httpHeaders: false, cookies: false, httpBodies: [], urlQueryParams: false },
    transportOptions: { fetchOptions: { referrerPolicy: 'no-referrer', credentials: 'omit' } },
    beforeSend(event) {
      if (currentRoute()?.market !== event.tags?.market) return null;
      const { event_id, timestamp, platform, environment, release, level, exception, tags, extra, fingerprint, debug_meta } = event;
      return { event_id, timestamp, platform, environment, release, level, exception, tags, extra, fingerprint, debug_meta };
    },
  });
  return event => captureEvent(event);
}
