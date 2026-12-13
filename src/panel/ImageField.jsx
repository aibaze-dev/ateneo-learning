import { createContext, useContext, useId, useRef, useState } from 'react';
import { useMutation, useQuery } from 'convex/react';
import { ArrowLeft, FileUp, ImageUp, Library, Store, Video } from 'lucide-react';
import { api } from '@/lib/api.js';
import { errorText } from '@/lib/format.js';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { videoSource } from '../../shared/post-purchase.js';
import { MEDIA, isVideoKind, mediaError, mediaSizeError } from '../../shared/media.js';
import { compressImage } from './compress-image.js';
import './image-field.css';

export const UploadContext = createContext(null);

// Files go directly to Convex Storage. Only a validated storage URL reaches the draft.
export function useMediaUpload() {
  const uploadUrl = useMutation(api.media.uploadUrl), finalize = useMutation(api.media.finalize);
  const [pending, setPending] = useState(0);
  async function upload(file, kind = 'image') {
    const invalid = mediaError(kind, file);
    if (invalid) throw new Error(invalid);
    setPending(count => count + 1);
    try {
      let result;
      try {
        if (kind === 'image') file = await compressImage(file);
        const response = await fetch(await uploadUrl(), { method: 'POST', headers: { 'Content-Type': file.type }, body: file });
        if (!response.ok) throw new Error('upload');
        result = await finalize({ storageId: (await response.json()).storageId, kind });
      } catch (failure) { throw new Error(errorText(failure, 'No se pudo subir el archivo. Volvé a intentar.')); }
      if (result.error) throw new Error(result.error);
      return result.url;
    }
    finally { setPending(count => count - 1); }
  }
  upload.pending = pending > 0;
  return upload;
}

export function ImageField(props) { return <MediaField {...props} kind="image" />; }
export function VideoField(props) { return <MediaField {...props} kind="video" />; }
// Landing section videos autoplay for every visitor, so they get the tighter `loop` limit.
export function SectionVideoField(props) { return <MediaField {...props} kind="loop" />; }
export function FileField(props) { return <MediaField {...props} kind="file" />; }

// `library="logo"` offers the logos other stores' quizzes already use, like videos offer theirs.
function MediaField({ kind, label = 'Archivo', hint, value, onChange, compact = false, disabled = false, uploadOnly = false, library: shelf }) {
  const upload = useContext(UploadContext), input = useRef(null), lock = useRef(false), id = useId();
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [filename, setFilename] = useState(''), [library, setLibrary] = useState(false);
  const rule = MEDIA[kind];
  const video = isVideoKind(kind);
  const reusable = video || shelf === 'logo';
  const noun = kind === 'image' ? 'foto' : video ? 'video' : 'archivo';
  const Icon = kind === 'image' ? ImageUp : video ? Video : FileUp;
  const blocked = disabled || busy || !upload;
  async function pick(file) {
    if (!file || blocked || lock.current || input.current?.matches(':disabled')) return;
    const invalid = mediaError(kind, file);
    if (invalid) { setError(invalid); if (input.current) input.current.value = ''; return; }
    lock.current = true; setBusy(true); setError('');
    try { const url = await upload(file, kind); onChange(url); setFilename(file.name); }
    catch (e) { setError(e?.message || 'No se pudo subir el archivo.'); }
    finally { lock.current = false; setBusy(false); if (input.current) input.current.value = ''; }
  }
  return <div className={`image-field ${compact ? 'is-compact' : ''} ${uploadOnly && !compact ? 'is-large' : ''}`} aria-busy={busy}
    // The library dialog is portaled but still bubbles here: only drops on the field itself upload.
    onDragOver={e => { if (!blocked && e.currentTarget.contains(e.target) && e.dataTransfer.types.includes('Files')) e.preventDefault(); }}
    onDrop={e => { if (!e.currentTarget.contains(e.target)) return; e.preventDefault(); pick(e.dataTransfer.files?.[0]); }}>
    <label className="image-field-label" htmlFor={id}>{label}</label>
    <div className="image-field-row">
      <div className="image-field-thumb">{value && kind === 'image' ? <img src={value} alt={label} /> : <Icon aria-hidden="true" />}</div>
      <div className="image-field-actions">
        <input id={id} ref={input} type="file" accept={rule.types.join(',')} disabled={blocked} hidden onChange={e => pick(e.target.files?.[0])} />
        <Button type="button" variant="outline" size="sm" disabled={blocked} aria-label={`${value ? 'Cambiar' : 'Subir'} ${label.toLowerCase()}`} onClick={() => input.current?.click()}>{busy ? 'Subiendo…' : `${value ? 'Cambiar' : 'Subir'} ${noun}`}</Button>
        {reusable && <Button type="button" variant="outline" size="sm" disabled={disabled || busy} aria-label={`Cargar ${label.toLowerCase()} de la librería`} onClick={() => setLibrary(true)}><Library aria-hidden="true" />Cargar de librería</Button>}
        {value && <Button type="button" variant="ghost" size="sm" disabled={disabled || busy} aria-label={`Quitar ${label.toLowerCase()}`} onClick={() => { onChange(''); setFilename(''); setError(''); }}>Quitar</Button>}
      </div>
    </div>
    {video && value && videoSource(value)?.kind !== 'embed' && <video className="media-field-video" src={value} controls playsInline preload="metadata" aria-label={label} />}
    {value && <p className="text-xs break-all text-muted-foreground">{filename || `${kind === 'image' ? 'Imagen cargada' : video ? 'Video cargado' : 'Archivo cargado'}`}</p>}
    <p className="text-xs leading-5 text-muted-foreground">{rule.formats}, hasta {rule.maxMB} MB. Elegí un archivo o arrastralo acá.</p>
    {!upload && <p className="image-field-error" role="alert">La carga de archivos no está disponible. Volvé a abrir el editor.</p>}
    {hint && <p className="text-xs leading-5 text-muted-foreground">{hint}</p>}
    {busy && <p role="status" className="text-xs">Subiendo archivo… Esperá a que termine para guardar.</p>}
    {error && <p className="image-field-error" role="alert">{error}</p>}
    {reusable && <LibraryDialog logos={!video} open={library} onOpenChange={setLibrary} current={value}
      onPick={async (url, name) => {
        setLibrary(false);
        const tooHeavy = mediaSizeError(kind, await storedSize(url));
        if (tooHeavy) { setError(tooHeavy); return; }
        onChange(url); setFilename(`De la librería: ${name}`); setError('');
      }} />}
  </div>;
}

// Library videos were uploaded under older or looser limits, so their size is read before reuse.
// An embed or an unreachable file reports no size and is accepted.
async function storedSize(url) {
  if (videoSource(url)?.kind !== 'video') return NaN;
  try {
    const response = await fetch(url, { method: 'HEAD' });
    return response.ok ? Number(response.headers.get('content-length')) : NaN;
  } catch { return NaN; }
}

// Reuses a video or a logo another offer already has: the field gets the same storage URL, so
// nothing is uploaded again.
function LibraryDialog({ open, onOpenChange, current, onPick, logos = false }) {
  const library = useQuery(logos ? api.media.logoLibrary : api.media.videoLibrary, open ? {} : 'skip');
  const [offerId, setOfferId] = useState(null);
  const store = library?.find(item => item.offerId === offerId);
  const one = logos ? 'logo' : 'video', many = logos ? 'logos' : 'videos';
  const entries = shelf => shelf.items ?? shelf.videos;
  // Closing with X, Escape or a pick resets to the list of offers for the next opening.
  return <Dialog open={open} onOpenChange={next => { onOpenChange(next); if (!next) setOfferId(null); }}>
    <DialogContent className="max-w-2xl">
      <div className="grid gap-2 pr-8">
        <DialogTitle className="text-xl">{store ? store.name : `Librería de ${many}`}</DialogTitle>
        <DialogDescription className="text-sm leading-6">{store ? `Elegí el ${one}. Las dos ofertas van a usar el mismo archivo, sin volver a subirlo.` : `Elegí la oferta que tiene el ${one} que querés reutilizar.`}</DialogDescription>
      </div>
      {library === undefined && <p role="status" className="text-sm text-muted-foreground">Cargando librería…</p>}
      {library?.length === 0 && <p className="text-sm text-muted-foreground">Todavía ninguna oferta tiene {many} cargados. Subí uno desde tu computadora con el otro botón.</p>}
      {library && !store && library.length > 0 && <ul className="video-library-stores">
        {library.map(item => <li key={item.offerId}><button type="button" className="video-library-store" onClick={() => setOfferId(item.offerId)}>
          <Store aria-hidden="true" /><span className="min-w-0 flex-1 truncate font-medium">{item.name}</span>
          <span className="text-xs text-muted-foreground">{entries(item).length} {entries(item).length === 1 ? one : many}</span>
        </button></li>)}
      </ul>}
      {store && <>
        <Button type="button" variant="ghost" size="sm" className="justify-self-start" onClick={() => setOfferId(null)}><ArrowLeft aria-hidden="true" />Volver a ofertas</Button>
        <ul className="video-library-grid">
          {entries(store).map(entry => {
            const embed = !logos && videoSource(entry.url)?.kind === 'embed', inUse = entry.url === current;
            return <li key={entry.url} className="video-library-item">
              {logos ? <div className="video-library-embed"><img src={entry.url} alt={`${entry.label} de ${store.name}`} className="max-h-full max-w-full object-contain" /></div>
                : embed ? <div className="video-library-embed"><Video aria-hidden="true" /><span className="break-all">{entry.url}</span></div>
                  : <video src={entry.url} controls playsInline preload="metadata" aria-label={entry.label} />}
              <p className="text-sm font-medium">{entry.label}</p>
              <Button type="button" size="sm" disabled={inUse} onClick={() => { setOfferId(null); onPick(entry.url, `${store.name} · ${entry.label}`); }}>{inUse ? 'Ya está en uso' : `Usar este ${one}`}</Button>
            </li>;
          })}
        </ul>
      </>}
    </DialogContent>
  </Dialog>;
}
