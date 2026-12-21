import { useEffect } from 'react';
import { useConvexConnectionState, useMutation } from 'convex/react';
import { api } from '@/lib/api.js';
import { PRESENCE_REFRESH_MS } from '../../shared/analytics.js';
import { presenceSessionId } from './storage.js';

export function useStorePresence(subdomain, page) {
  const { isWebSocketConnected } = useConvexConnectionState();
  const heartbeat = useMutation(api.storefront.heartbeat);
  useEffect(() => {
    if (!subdomain || !isWebSocketConnected) return;
    const sessionId = presenceSessionId(subdomain);
    if (!sessionId) return;
    let sending = false;
    const send = async () => {
      if (sending || document.hidden || !navigator.onLine) return;
      sending = true;
      try { await heartbeat({ subdomain, sessionId, page }); }
      catch { /* Retry on the next heartbeat. */ }
      finally { sending = false; }
    };
    send();
    const timer = window.setInterval(send, PRESENCE_REFRESH_MS);
    document.addEventListener('visibilitychange', send);
    window.addEventListener('online', send);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', send);
      window.removeEventListener('online', send);
    };
  }, [subdomain, page, heartbeat, isWebSocketConnected]);
}
