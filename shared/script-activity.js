// Only fixed labels leave the document. In particular, a script's path, query
// and even its subdomain can contain a customer or campaign identifier.
export const scriptHosts = {
  'connect.facebook.net': 'meta',
  'www.clarity.ms': 'clarity',
  'scripts.clarity.ms': 'clarity',
  'js.stripe.com': 'stripe',
  'www.googletagmanager.com': 'gtm',
  'www.google-analytics.com': 'analytics',
};

// Also embedded in the isolated srcdoc. Keep this function self-contained.
export function observeScripts(doc, hosts, market) {
  const recent = [];
  let scope = market();
  const observer = {
    source(filename) {
      if (!filename) return 'unknown';
      try {
        const url = new URL(filename);
        if (url.protocol === 'iabjs:') return 'in-app';
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return 'other';
        if (url.origin === doc.location.origin) return 'local';
        return Object.hasOwn(hosts, url.hostname) ? hosts[url.hostname] : 'external';
      } catch { return 'unknown'; }
    },
    handleEvent(event) {
      try {
        let label;
        if (event.type === 'visibilitychange') {
          label = doc.visibilityState;
        } else {
          const script = event.target;
          if (script?.tagName !== 'SCRIPT' || !script.src) return;
          const source = observer.source(script.src);
          if (source === 'local') return;
          label = event.type + '.' + source;
        }
        const next = market();
        if (next !== scope) recent.length = 0;
        scope = next;
        if (!scope) return;
        recent.push({ label, time: Date.now() });
        if (recent.length > 10) recent.shift();
      } catch { /* Optional context must never trigger a reporting loop. */ }
    },
    snapshot(filename) {
      const now = Date.now();
      return {
        source: observer.source(filename),
        visibility: doc.visibilityState,
        recent: scope === market() ? recent.map(item => ({ label: item.label, msBefore: now - item.time })) : [],
      };
    },
    stop() {
      doc.removeEventListener('visibilitychange', observer.handleEvent);
      doc.removeEventListener('load', observer.handleEvent, true);
      doc.removeEventListener('error', observer.handleEvent, true);
    },
  };
  doc.addEventListener('visibilitychange', observer.handleEvent);
  // Resource events don't bubble. A script can also remove itself in onload.
  doc.addEventListener('load', observer.handleEvent, true);
  doc.addEventListener('error', observer.handleEvent, true);
  return observer;
}

const sources = new Set([...Object.values(scriptHosts), 'local', 'external', 'other', 'unknown', 'in-app']);
const labels = new Set(['hidden', 'visible']);
for (const source of sources) {
  labels.add('load.' + source);
  labels.add('error.' + source);
}

// Rebuild the snapshot on the trusted side of postMessage. Never copy arbitrary
// keys or strings from a seller script into Sentry.
export function scriptActivity(data) {
  if (!data || !Array.isArray(data.recent)) return;
  const recent = [];
  for (const item of data.recent.slice(-10)) {
    if (!labels.has(item?.label) || !Number.isSafeInteger(item.msBefore) || item.msBefore < 0) continue;
    // Keep the timeline flat so Sentry's depth limit preserves every entry.
    recent.push('-' + item.msBefore + 'ms ' + item.label);
  }
  return {
    source: sources.has(data.source) ? data.source : 'unknown',
    visibility: ['visible', 'hidden'].includes(data.visibility) ? data.visibility : 'unknown',
    recent,
  };
}
