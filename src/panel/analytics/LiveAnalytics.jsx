import { useEffect, useState } from 'react';
import { useConvex, useConvexConnectionState } from 'convex/react';
import { BadgeCheck, Clock3, PanelsTopLeft, ShoppingBag, Tag } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { api } from '@/lib/api.js';
import { formatNumber } from '@/lib/format.js';
import { PRESENCE_REFRESH_MS, PRESENCE_WINDOW_MS } from '../../../shared/analytics.js';

const locations = [
  { key: 'landing', label: 'Landing y quiz', icon: PanelsTopLeft },
  { key: 'checkout', label: 'Checkout', icon: ShoppingBag },
  { key: 'offer', label: 'Oferta post-compra', icon: Tag },
  { key: 'thanks', label: 'Página de gracias', icon: BadgeCheck },
];

function useLiveSample(storeId) {
  const client = useConvex();
  const { isWebSocketConnected } = useConvexConnectionState();
  const [state, setState] = useState({ status: 'Conectando', data: null });
  useEffect(() => {
    if (!isWebSocketConnected) {
      setState({ status: 'Sin conexión', data: null });
      return;
    }
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (document.hidden || pending) return;
      pending = true;
      try {
        const data = await client.query(api.analytics.liveSessions, { ...(storeId ? { storeId } : {}), sample: Date.now() });
        if (active) {
          const sampledAt = Date.now();
          setState(previous => ({
            status: 'En vivo', data, sampledAt,
            delta: previous.data && sampledAt - previous.sampledAt <= 2 * PRESENCE_REFRESH_MS
              ? data.total - previous.data.total : null,
          }));
        }
      } catch {
        if (active) setState({ status: 'Reintentando', data: null });
      } finally {
        pending = false;
      }
    };
    refresh();
    const timer = window.setInterval(refresh, PRESENCE_REFRESH_MS);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      active = false;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [storeId, client, isWebSocketConnected]);
  return state;
}

function Presence({ data, status, delta, allStores }) {
  let boundary = 0;
  const segments = data?.total && locations.map(({ key }) => {
    const start = boundary;
    boundary += 100 * (data[key] ?? 0) / data.total;
    return `var(--presence-${key}) ${start}% ${boundary}%`;
  });
  return <section className="presence-board" aria-labelledby="presence-heading">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h2 id="presence-heading" className="text-xl font-semibold tracking-tight">Audiencia en vivo</h2>
      <Badge variant="outline" className="presence-badge" data-live={status === 'En vivo'} role="status">
        <span aria-hidden="true" />{status}
      </Badge>
    </div>
    <div className="presence-grid">
      <div className="presence-total">
        <div className="presence-ring" style={segments ? { background: `conic-gradient(${segments.join(', ')})` } : undefined}>
          <strong className="presence-number" key={data?.total}>{data ? formatNumber(data.total) : '—'}</strong>
        </div>
        <div className="min-w-0 space-y-1"><p className="text-sm font-semibold">{allStores ? 'Sesiones en todos los mercados' : 'Sesiones en el mercado'}</p>
          {delta != null && <p className="presence-caption text-xs">{delta === 0 ? 'Sin cambios' : (delta > 0 ? '+' : '−') + formatNumber(Math.abs(delta))} desde la lectura anterior</p>}
        </div>
      </div>
      <dl className="presence-locations">{locations.map(({ key, label, icon: Icon }) => {
        const value = data?.[key];
        const share = data?.total ? value / data.total * 100 : 0;
        return <div key={key} className="presence-stage" style={{ '--stage-color': `var(--presence-${key})` }}>
          <dt><Icon size={15} aria-hidden="true" />{label}</dt>
          <dd><strong key={value} className="presence-stage-number">{value != null ? formatNumber(value) : '—'}</strong>
            {data?.total > 0 && <span className="presence-caption">{Math.round(share)}%</span>}
          </dd>
          <div className="presence-track" aria-hidden="true"><span style={{ transform: `scaleX(${share / 100})` }} /></div>
        </div>;
      })}</dl>
    </div>
    <p className="presence-foot"><Clock3 size={13} aria-hidden="true" />Actividad en los últimos {PRESENCE_WINDOW_MS / 1000} s · Se actualiza cada {PRESENCE_REFRESH_MS / 1000} s</p>
  </section>;
}

// Without storeId it shows the sessions of every store (global report).
export default function LiveAnalytics({ storeId }) {
  const presence = useLiveSample(storeId);
  return <Presence {...presence} allStores={!storeId} />;
}
