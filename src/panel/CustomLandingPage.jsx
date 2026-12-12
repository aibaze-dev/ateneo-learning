import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { Check, Copy, ExternalLink, LoaderCircle, Monitor, Rocket, Save, Smartphone } from 'lucide-react';
import { api } from '@/lib/api.js';
import { authClient } from '@/lib/auth-client.js';
import { landingUrls } from '@/lib/site.js';
import { errorText, formatDate } from '@/lib/format.js';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ErrorAlert, PageSkeleton } from '@/components/Field.jsx';
import { StoreNotReady, useStoreWorkspace } from './StoreWorkspace.jsx';
import { CustomFrame } from '@/storefront/CustomLanding.jsx';
import { cleanCustomHtml, customLandingPrompt, validateCustomHtml } from '../../shared/custom-landing.js';
import { replaceLabel } from './landing-replace.js';


export default function CustomLandingPage() {
  const { storeId } = useParams();
  const data = useQuery(api.customLandings.get, { storeId });
  const { store } = useStoreWorkspace();
  const save = useMutation(api.customLandings.save);
  const publish = useMutation(api.customLandings.publish);
  if (data === undefined) return <PageSkeleton label="Cargando landing custom" />;
  if (data === null) return <ErrorAlert>Esta tienda no está disponible.</ErrorAlert>;
  // The page fills the HTML with the store's prices: it needs a main product with a price first.
  if (!data.productName && store) return <StoreNotReady store={store} />;
  return <CustomLandingEditor key={storeId} data={data} base={`/panel/tiendas/${storeId}`}
    onSave={html => save({ storeId, html })} onPublish={() => publish({ storeId })} />;
}

// The preview frame keeps the public widths (390 or 1040 px) and is scaled to fit, like LandingFrame.
function CustomPreview({ mode, ...frame }) {
  const viewport = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setSize({ width: entry.contentRect.width, height: entry.contentRect.height }));
    observer.observe(viewport.current);
    return () => observer.disconnect();
  }, []);
  const width = mode === 'mobile' ? 390 : 1040;
  const scale = size.width ? Math.min(1, size.width / width) : 1;
  return <div ref={viewport} className="landing-preview-viewport">
    <div className="landing-preview-canvas" style={{ width: width * scale }}>
      <CustomFrame {...frame} style={{ width, height: size.height ? size.height / scale : '100%', transform: `scale(${scale})`, transformOrigin: 'top left' }} />
    </div>
  </div>;
}

export function CustomLandingEditor({ data, base, onSave, onPublish }) {
  const saved = data.html ?? '';
  const [html, setHtml] = useState(saved);
  const [shown, setShown] = useState(saved);
  const [mode, setMode] = useState('mobile');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [status, setStatus] = useState('');
  const [copied, setCopied] = useState(false);
  const [copying, setCopying] = useState(false);
  const [notice, setNotice] = useState(false);
  const errors = html.trim() ? validateCustomHtml(html) : [];
  const dirty = html !== saved;
  const live = Boolean(data.live);
  const pending = Boolean(data.pending);
  const hasDiscount = typeof data.compareAtPrice === 'number' && data.compareAtPrice > data.price;
  // Same address as the classic landing: in this language, publishing here takes its place.
  const url = data.subdomain ? landingUrls(data.subdomain).path : '';
  const replacesClassic = !live && Boolean(data.classicLive);

  // The preview follows the field once it is valid, so a half-pasted HTML does not flash.
  useEffect(() => {
    if (!html.trim() || validateCustomHtml(html).length) return;
    const timer = setTimeout(() => setShown(html), 400);
    return () => clearTimeout(timer);
  }, [html]);
  useEffect(() => {
    if (!dirty) return;
    const warn = event => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const run = async (key, action, message) => {
    setBusy(key); setError(''); setStatus('');
    try { await action(); setStatus(message); } catch (failure) { setError(errorText(failure, 'No se pudo completar la operación.')); } finally { setBusy(''); }
  };
  const copyPrompt = async () => {
    setCopying(true); setCopied(false); setError('');
    let failureMessage = 'No se pudo copiar el prompt. Probá de nuevo.';
    const loadPrompt = async () => {
      const { data: upload, error } = await authClient.$fetch('/landings/upload-access', { method: 'GET', cache: 'no-store' });
      if (!upload?.url || !upload.token || error) {
        failureMessage = error?.status === 503
          ? 'Revisá la configuración de UPLOAD_TOKEN en Convex y volvé a copiar el prompt.'
          : 'No se pudo obtener el acceso de subida. Revisá tu sesión de administrador y volvé a intentar.';
        throw new Error(failureMessage);
      }
      return customLandingPrompt({ productName: data.productName, images: data.images, upload });
    };
    try {
      // Start the clipboard write during the click, including in browsers with transient activation.
      if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        const content = loadPrompt().then(text => new Blob([text], { type: 'text/plain' }));
        await navigator.clipboard.write([new ClipboardItem({ 'text/plain': content })]);
      } else {
        await navigator.clipboard.writeText(await loadPrompt());
      }
      setCopied(true); setTimeout(() => setCopied(false), 2000);
    } catch { setError(failureMessage); }
    finally { setCopying(false); }
  };
  const saveDraft = () => run('save', () => onSave(html), 'Borrador guardado.');
  const publishDraft = () => run('publish', async () => { if (dirty) await onSave(html); await onPublish(); }, replacesClassic ? 'Landing custom publicada. En este idioma se muestra en lugar de la clásica.' : 'Landing custom publicada.');
  const blocked = Boolean(busy) || !html.trim() || errors.length > 0 || !data.subdomain;

  return <div className="space-y-6">
    <Link to={`${base}/landings`} onClick={event => { if (dirty && !window.confirm('Tenés cambios sin guardar. ¿Salir igual?')) event.preventDefault(); }} className="text-sm text-muted-foreground hover:text-foreground">← Landings</Link>
    <header className="space-y-2">
      <p className="text-xs font-semibold tracking-widest text-primary uppercase">Landings / Custom</p>
      <h1 className="text-3xl font-semibold tracking-tight">Landing custom</h1>
      <p className="max-w-2xl text-sm leading-6 text-muted-foreground">Copiá el prompt y pegalo en el agente donde ya armaste tu landing (Claude Code, por ejemplo): le explica cómo entregarla para esta tienda sin cambiar su diseño. Después pegá acá el HTML que te devuelva. Los botones que van a <code>/checkout</code> abren el checkout de la tienda y los precios salen siempre de la oferta actual.</p>
      <p className="text-sm font-medium">{live ? `${data.landing.publishedAt ? `Publicada el ${formatDate(data.landing.publishedAt)}` : 'Publicada'}${pending ? ' · con cambios sin publicar' : ''}` : data.landing ? 'Borrador' : 'Sin configurar'}{dirty ? ' · cambios sin guardar' : ''}</p>
    </header>

    <div className="grid items-start gap-4 xl:grid-cols-2">
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" onClick={copyPrompt} disabled={copying}>{copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}{copying ? 'Preparando prompt…' : copied ? 'Prompt copiado' : 'Copiar prompt'}</Button>
        <Button type="button" variant="outline" disabled={blocked || !dirty} onClick={saveDraft}>{busy === 'save' ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Save aria-hidden="true" />}{busy === 'save' ? 'Guardando…' : 'Guardar'}</Button>
        <Button type="button" disabled={blocked || (live && !pending && !dirty)} onClick={publishDraft}>{busy === 'publish' ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Rocket aria-hidden="true" />}{busy === 'publish' ? 'Publicando…' : live ? 'Publicar cambios' : replacesClassic ? replaceLabel('classic') : 'Publicar'}</Button>
        {live && url && <Button asChild variant="outline"><a href={url} target="_blank" rel="noopener noreferrer"><ExternalLink aria-hidden="true" />Ver publicada</a></Button>}
      </div>
      <aside aria-labelledby="custom-variables-title" className="space-y-2 rounded-lg border bg-card p-4 text-sm leading-6">
        <h2 id="custom-variables-title" className="font-semibold">Dónde configurar las variables</h2>
        <p>Al guardar estos valores, la landing publicada los muestra en la próxima visita.</p>
        <ul className="list-disc space-y-1 pl-5">
          <li><code>{'{{price}}'}</code> es el precio de venta. Editá el campo «Precio» del producto principal en <Link className="underline" target="_blank" rel="noopener noreferrer" to={`${base}/precios`}>Precios</Link>.</li>
          <li><code>{'{{original_price}}'}</code> es el precio tachado. En esa misma pantalla, cargá el «Precio tachado» del producto principal.</li>
          <li><code>{'{{savings}}'}</code> se calcula automáticamente restando el precio de venta al precio normal.</li>
          <li><code>{'{{currency}}'}</code> muestra el código de la moneda de esta tienda. Es la de su mercado y no se cambia: para vender en otra moneda, abrí otro mercado desde la oferta.</li>
        </ul>
        {!hasDiscount && <p role="note" className="text-muted-foreground">Esta tienda no tiene un precio normal mayor al de venta. La landing oculta el precio tachado y el ahorro.</p>}
      </aside>
    </div>
    <ErrorAlert>{error}</ErrorAlert>
    {status && <p role="status" className="text-sm">{status}</p>}
    {replacesClassic && <p role="note" className="rounded-lg border bg-card p-4 text-sm">La landing clásica está publicada en el link de la tienda{url ? <> (<span className="break-all">{url}</span>)</> : ''}. Al publicar esta, las tiendas de este idioma la muestran en su lugar; la clásica sigue publicada para los demás idiomas y vuelve acá si despublicás esta. Guardar no cambia lo que ven tus compradores.</p>}
    {!data.subdomain && <p role="note" className="rounded-lg border bg-card p-4 text-sm">Antes de guardar, definí el subdominio de tu tienda en <Link className="underline" to={`${base}/configuracion`}>Configuración</Link>.</p>}

    <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <section className="space-y-2.5" aria-labelledby="custom-html-label">
        <label id="custom-html-label" htmlFor="custom-html" className="text-sm font-medium">HTML de la landing</label>
        <Textarea id="custom-html" value={html} spellCheck={false} aria-invalid={errors.length > 0} aria-describedby="custom-html-help"
          onChange={event => { setHtml(cleanCustomHtml(event.target.value)); setStatus(''); }}
          placeholder={'<div class="mi-hero">…<a href="/checkout">Comprar por {{price}}</a></div>'}
          className="min-h-[60vh] font-mono text-xs leading-5" />
        {errors.length > 0
          ? <ul id="custom-html-help" className="space-y-1 text-sm text-destructive">{errors.map(item => <li key={item}>{item}</li>)}</ul>
          : <p id="custom-html-help" className="text-xs leading-5 text-muted-foreground">Variables: {'{{price}}'}, {'{{original_price}}'}, {'{{savings}}'} y {'{{currency}}'}. Hasta 400 KB.</p>}
      </section>

      <section className="space-y-3" aria-labelledby="custom-preview-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="custom-preview-title" className="font-semibold">Vista previa</h2>
          <div className="flex gap-1" role="group" aria-label="Tamaño de la vista previa">
            <Button type="button" size="sm" variant={mode === 'mobile' ? 'default' : 'outline'} aria-pressed={mode === 'mobile'} onClick={() => setMode('mobile')}><Smartphone aria-hidden="true" />Celular</Button>
            <Button type="button" size="sm" variant={mode === 'desktop' ? 'default' : 'outline'} aria-pressed={mode === 'desktop'} onClick={() => setMode('desktop')}><Monitor aria-hidden="true" />Escritorio</Button>
          </div>
        </div>
        {notice && <p role="status" className="rounded-lg border bg-card p-3 text-sm">En la tienda, este botón abre el checkout con el precio de la oferta.</p>}
        {shown
          ? <CustomPreview key={mode} mode={mode} title="Vista previa de la landing custom" html={shown} language={data.store.language}
              price={data.price} compareAtPrice={data.compareAtPrice} currency={data.store.currency}
              onCheckout={() => { setNotice(true); setTimeout(() => setNotice(false), 3000); }} />
          : <div className="rounded-xl border border-dashed bg-card px-6 py-12 text-center text-sm text-muted-foreground">Pegá el HTML para ver cómo queda con los precios de la tienda.</div>}
      </section>
    </div>
  </div>;
}
