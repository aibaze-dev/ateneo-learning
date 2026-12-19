import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { api } from '@/lib/api.js';
import { FROM_EMAIL, POST_PURCHASE_PATH } from '../../shared/post-purchase.js';

// Run before mounting trackers or reading campaign parameters. The fragment is
// never sent to hosting. History retains just this visit across accidental reloads.
export function emailRedirect({ pathname, hash }) {
  const params = new URLSearchParams(hash?.slice(1));
  if (!params.has('return')) return null;
  const path = pathname.replace(/\/+$/, '').split('/').pop();
  const post = path === POST_PURCHASE_PATH;
  if (!post && path !== 'checkout' && path !== 'oferta') return null;
  // A broken post link must not open a previous customer's remembered
  // purchase on a shared device. getDelivery rejects this missing credential.
  const session = params.get('session_id');
  const state = {
    emailReturn: { token: params.get('return'), navigationId: crypto.randomUUID(), flow: post ? 'post' : 'cart' },
    ...(post && { purchaseSession: session?.startsWith('cs_') ? session : 'missing' }),
  };
  return { to: { pathname, search: post ? '?' + new URLSearchParams(FROM_EMAIL) : '', hash: '' }, state };
}

function useLink(subdomain, flow) {
  const { state } = useLocation();
  const link = state?.emailReturn;
  if (!link || link.flow !== flow) return null;
  const args = { subdomain, flow, token: link.token };
  if (flow === 'post') args.sessionId = state.purchaseSession ?? '';
  return { args, navigationId: link.navigationId };
}

export function useEmailReturn(subdomain, flow) {
  const link = useLink(subdomain, flow);
  const view = useQuery(api.emailReturns.resolve, link?.args ?? 'skip');
  return link && { token: link.args.token, view };
}

// A checkout or post-purchase page can load before the buyer sees it.
export function onVisible(run) {
  function stop() {
    document.removeEventListener('visibilitychange', record);
    document.removeEventListener('prerenderingchange', record);
  }
  function record() {
    if (document.prerendering || document.visibilityState !== 'visible') return;
    stop();
    run();
  }
  document.addEventListener('visibilitychange', record);
  document.addEventListener('prerenderingchange', record);
  record();
  return stop;
}

// A visible commercial page only. Browsers can load hidden tabs, previews or
// prerenders without displaying them. Measuring a visit must never block payment.
export function useEmailClick(subdomain, destination, ready) {
  const flow = destination === 'post' ? 'post' : 'cart';
  const link = useLink(subdomain, flow);
  const token = link?.args.token, sessionId = link?.args.sessionId, navigationId = link?.navigationId;
  const click = useMutation(api.emailReturns.click);
  useEffect(() => {
    if (!ready || !token || !navigationId || (flow === 'post' && !sessionId?.startsWith('cs_'))) return;
    return onVisible(() => {
      click({ flow, subdomain, token, navigationId, destination, ...(sessionId && { sessionId }) }).catch(() => {});
    });
  }, [ready, subdomain, destination, flow, token, sessionId, navigationId, click]);
}
