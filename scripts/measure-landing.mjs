import { spawn } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// How long a custom landing takes to show its offer on a cold first visit, measured in the
// local Chrome through DevTools (no dependency). The offer lives in a sandboxed iframe, which
// Lighthouse and PageSpeed do not read: this reads the paint of that frame.
//
//   node scripts/measure-landing.mjs <url> [--runs 5] [--network slow4g|none] [--allow-tracking]
//
// Every run is a new browser profile on an emulated Pixel 5. Meta Pixel and Clarity are blocked
// unless --allow-tracking is passed, so measuring sends no events to Meta; the store's own visit
// is still recorded.
const CHROME = process.env.CHROME_PATH || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const PIXEL_5 = 'Mozilla/5.0 (Linux; Android 13; Pixel 5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
// Lighthouse's mobile profile: 150 ms of latency, 1.6 Mbps down, 750 kbps up, CPU four times slower.
const SLOW_4G = { offline: false, latency: 150, downloadThroughput: 204800, uploadThroughput: 93750 };
const TRACKERS = ['*connect.facebook.net*', '*facebook.com*', '*clarity.ms*'];
const MAX_WAIT_MS = 30000;
// After the offer shows, the app still has to send the visit and the pixel events.
const SETTLE_MS = 4000;

const PROBE = `JSON.stringify({
  origin: performance.timeOrigin,
  paint: Object.fromEntries(performance.getEntriesByType('paint').map(entry => [entry.name, entry.startTime])),
  images: performance.getEntriesByType('resource').filter(entry => entry.initiatorType === 'img').map(entry => entry.responseEnd),
})`;

function options(argv) {
  const args = { url: '', runs: 5, network: 'slow4g', tracking: false };
  for (let at = 0; at < argv.length; at++) {
    const arg = argv[at];
    if (arg === '--runs') args.runs = Number(argv[++at]);
    else if (arg === '--network') args.network = argv[++at];
    else if (arg === '--allow-tracking') args.tracking = true;
    else if (!arg.startsWith('--')) args.url = arg;
  }
  if (!/^https?:\/\//.test(args.url) || !(args.runs >= 1) || !['slow4g', 'none'].includes(args.network)) {
    throw new Error('Uso: node scripts/measure-landing.mjs <url> [--runs 5] [--network slow4g|none] [--allow-tracking]');
  }
  return args;
}

async function measure({ url, network, tracking }) {
  const profile = await mkdtemp(join(tmpdir(), 'ateneo-measure-'));
  const chrome = spawn(CHROME, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--no-default-browser-check', 'about:blank']);
  try {
    const endpoint = await new Promise((resolve, reject) => {
      let output = '';
      chrome.stderr.on('data', chunk => { output += chunk; const found = /DevTools listening on (ws:\/\/\S+)/.exec(output); if (found) resolve(found[1]); });
      chrome.on('error', reject);
      setTimeout(() => reject(new Error('Chrome no abrió DevTools. Definí CHROME_PATH si no está en la ubicación habitual.')), 15000);
    });
    const socket = new WebSocket(endpoint);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    let nextId = 0;
    const replies = new Map();
    const send = (method, params = {}, sessionId) => new Promise(resolve => {
      const id = ++nextId;
      replies.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }));
    });
    const prepare = async session => {
      await send('Network.enable', {}, session);
      if (!tracking) await send('Network.setBlockedURLs', { urls: TRACKERS }, session);
      if (network === 'slow4g') {
        await send('Network.emulateNetworkConditions', SLOW_4G, session);
        await send('Emulation.setCPUThrottlingRate', { rate: 4 }, session);
      }
    };
    const frames = [];
    const requests = new Map();
    const seen = { visits: 0, pixel: {}, ratesBySocket: null, firstSocketAnswer: null };
    socket.onmessage = message => {
      const event = JSON.parse(message.data);
      if (event.id) { replies.get(event.id)?.(event.result ?? event.error); replies.delete(event.id); return; }
      const now = Date.now(), params = event.params ?? {};
      if (event.method === 'Target.attachedToTarget') {
        if (params.targetInfo.type === 'iframe') frames.push(params.sessionId);
        prepare(params.sessionId).then(() => send('Runtime.runIfWaitingForDebugger', {}, params.sessionId));
      }
      if (event.method === 'Network.requestWillBeSent') {
        const { url: address, postData = '' } = params.request;
        requests.set(params.requestId, { url: address, query: (/"path":"([^"]+)"/.exec(postData) ?? [])[1] });
        const pixelEvent = /facebook\.com\/tr\/?\?/.test(address) && new URL(address).searchParams.get('ev');
        if (pixelEvent) seen.pixel[pixelEvent] = (seen.pixel[pixelEvent] ?? 0) + 1;
      }
      if (event.method === 'Network.loadingFinished' && requests.has(params.requestId)) requests.get(params.requestId).end = now;
      if (event.method === 'Network.webSocketFrameSent') seen.visits += (params.response.payloadData.match(/"udfPath":"analytics:recordView"/g) ?? []).length;
      if (event.method === 'Network.webSocketFrameReceived' && !seen.firstSocketAnswer && params.response.payloadData.includes('"type":"Transition"')) seen.firstSocketAnswer = now;
    };
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId: page } = await send('Target.attachToTarget', { targetId, flatten: true });
    await send('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true }, page);
    await send('Emulation.setDeviceMetricsOverride', { width: 393, height: 851, deviceScaleFactor: 2.75, mobile: true }, page);
    await send('Emulation.setUserAgentOverride', { userAgent: PIXEL_5 }, page);
    await prepare(page);
    await send('Page.navigate', { url }, page);

    const read = async session => {
      const answer = await send('Runtime.evaluate', { expression: PROBE }, session);
      return answer?.result?.value ? JSON.parse(answer.result.value) : null;
    };
    const started = Date.now();
    let main, frame, settledAt;
    while (Date.now() - started < MAX_WAIT_MS) {
      await new Promise(resolve => setTimeout(resolve, 500));
      main = await read(page) ?? main;
      for (const session of frames) {
        const found = await read(session);
        if (found?.paint['first-contentful-paint'] !== undefined) frame = found;
      }
      if (frame && !settledAt) settledAt = Date.now();
      if (settledAt && Date.now() - settledAt >= SETTLE_MS) break;
    }
    socket.close();
    if (!main) throw new Error('La página no respondió.');
    const since = at => (at === undefined || at === null ? null : (at - main.origin) / 1000);
    const ended = match => since([...requests.values()].find(request => match(request) && request.end)?.end);
    const inFrame = time => (frame && time !== undefined ? (frame.origin + time - main.origin) / 1000 : null);
    return {
      html: ended(request => request.url === url),
      landing: ended(request => request.query === 'storefront:getHome'),
      rates: ended(request => request.query === 'fx:rates') ?? since(seen.firstSocketAnswer),
      country: ended(request => request.url.startsWith('https://api.country.is')),
      frame: frame ? (frame.origin - main.origin) / 1000 : null,
      offer: inFrame(frame?.paint['first-contentful-paint']),
      image: inFrame(frame?.images.length ? Math.min(...frame.images) : undefined),
      mainPaint: main.paint['first-contentful-paint'] === undefined ? null : main.paint['first-contentful-paint'] / 1000,
      visits: seen.visits,
      pixel: seen.pixel,
    };
  } finally {
    chrome.kill();
    await new Promise(resolve => setTimeout(resolve, 300));
    await rm(profile, { recursive: true, force: true }).catch(() => {});
  }
}

const ROWS = [
  ['html', 'Llega el HTML'],
  ['landing', 'Llega la landing (getHome)'],
  ['rates', 'Llegan las cotizaciones'],
  ['country', 'Responde country.is'],
  ['frame', 'Se crea el iframe'],
  ['offer', 'SE VE LA OFERTA'],
  ['image', 'Primera imagen lista'],
  ['mainPaint', 'FCP del documento principal'],
];

function median(values) {
  const known = values.filter(value => value !== null).sort((a, b) => a - b);
  if (!known.length) return null;
  const middle = Math.floor(known.length / 2);
  return known.length % 2 ? known[middle] : (known[middle - 1] + known[middle]) / 2;
}

const seconds = value => (value === null ? '   —  ' : value.toFixed(2).padStart(5) + ' s');

const args = options(process.argv.slice(2));
console.log(`${args.url}\nPixel 5 emulado, caché vacía, red: ${args.network === 'slow4g' ? 'Slow 4G + CPU ×4' : 'sin límite'}, ${args.tracking ? 'con' : 'sin'} Meta Pixel y Clarity, ${args.runs} corridas.\n`);
const runs = [];
for (let run = 1; run <= args.runs; run++) {
  runs.push(await measure(args));
  console.log(`corrida ${run}: oferta ${seconds(runs.at(-1).offer)}`);
}
console.log(`\n${'Momento'.padEnd(30)}${'mediana'.padStart(9)}   corridas`);
for (const [key, label] of ROWS) {
  console.log(`${label.padEnd(30)}${seconds(median(runs.map(run => run[key]))).padStart(9)}   ${runs.map(run => seconds(run[key])).join(' ')}`);
}
console.log(`\nVisitas registradas por carga: ${runs.map(run => run.visits).join(', ')}`);
if (args.tracking) console.log(`Eventos de Meta Pixel por carga: ${runs.map(run => JSON.stringify(run.pixel)).join(', ')}`);
