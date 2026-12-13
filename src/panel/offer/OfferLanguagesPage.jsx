import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useAction, useMutation, useQuery } from 'convex/react';
import { ArrowLeft, Languages, LoaderCircle, Sparkles } from 'lucide-react';
import { api } from '@/lib/api.js';
import { errorText } from '@/lib/format.js';
import { QUERY, offerPath, productPath } from '@/lib/panel-routes.js';
import { findLanguage } from '../../../shared/languages.js';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { EmptyState, ErrorAlert, Field, PageSkeleton } from '@/components/Field.jsx';
import { ImageField, UploadContext, VideoField, useMediaUpload } from '../media/ImageField.jsx';

const FILTERS = [{ id: 'all', label: 'Todos' }, { id: 'pending', label: 'Sin traducir' }, { id: 'manual', label: 'Corregidos a mano' }];
const KIND_LABELS = { image: 'Imagen', video: 'Video', link: 'Enlace' };

// One text of the offer and what this language shows in its place. Saved when the seller
// leaves the field; an emptied one goes back to pending.
function TextRow({ row, onSave, disabled }) {
  const [value, setValue] = useState(row.text ?? '');
  const [state, setState] = useState('');
  const [error, setError] = useState('');
  const save = async () => {
    if (value.trim() === (row.text ?? '')) return;
    setState('saving'); setError('');
    try { await onSave(row.key, value); setState('saved'); }
    catch (failure) { setError(errorText(failure, 'No se pudo guardar.')); setState(''); }
  };
  return <li className="grid gap-3 py-4 md:grid-cols-2">
    <p className="text-sm leading-6 whitespace-pre-line break-words text-muted-foreground">{row.source}</p>
    <div className="space-y-1.5">
      <Textarea aria-label={`Traducción de: ${row.source.slice(0, 80)}`} rows={Math.min(6, Math.max(2, Math.ceil(row.source.length / 60)))} value={value} placeholder="Sin traducir: se muestra el original"
        onChange={event => { setValue(event.target.value); setState(''); }} onBlur={save} disabled={disabled} />
      <p className="flex min-h-5 flex-wrap items-center gap-2 text-xs text-muted-foreground" role="status">
        {!row.text && !value.trim() && <Badge variant="outline">Sin traducir</Badge>}
        {row.manual && <Badge variant="secondary">Corregido a mano</Badge>}
        {state === 'saving' && 'Guardando…'}{state === 'saved' && 'Guardado.'}
        {error && <span className="text-destructive">{error}</span>}
      </p>
    </div>
  </li>;
}

// An image, video or link of the offer and the one this language shows instead. Empty: the original.
function MediaRow({ row, language, onSave, disabled }) {
  const [error, setError] = useState('');
  const change = async url => {
    setError('');
    try { await onSave(row.key, url); } catch (failure) { setError(errorText(failure, 'No se pudo guardar.')); }
  };
  const label = `${KIND_LABELS[row.kind]} en ${language}`;
  return <li className="grid gap-4 py-4 md:grid-cols-2">
    <div className="min-w-0 space-y-2">
      <p className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">{KIND_LABELS[row.kind]} original</p>
      {row.kind === 'image' ? <img src={row.source} alt="" loading="lazy" className="max-h-32 rounded-lg border object-contain" /> : null}
      <a href={row.source} target="_blank" rel="noreferrer" className="block text-xs break-all underline underline-offset-4">{row.source}</a>
    </div>
    <div className="min-w-0 space-y-2">
      {row.kind === 'image' ? <ImageField compact uploadOnly label={label} hint="Vacío: se usa la original." value={row.url ?? ''} onChange={change} disabled={disabled} />
        : row.kind === 'video' ? <VideoField label={label} hint="Vacío: se usa el original." value={row.url ?? ''} onChange={change} disabled={disabled} />
        : <LinkField label={label} value={row.url ?? ''} onSave={change} disabled={disabled} />}
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
    </div>
  </li>;
}

function LinkField({ label, value, onSave, disabled }) {
  const [text, setText] = useState(value);
  return <Field label={label} hint="Vacío: se usa el original.">{props => <Input {...props} type="url" placeholder="https://…" value={text} onChange={event => setText(event.target.value)} onBlur={() => { if (text.trim() !== value) onSave(text.trim()); }} disabled={disabled} />}</Field>;
}

// What the offer says in each language its stores sell in, besides the one it is written in.
export default function OfferLanguagesPage() {
  const { offerId } = useParams();
  const [search, setSearch] = useSearchParams();
  const status = useQuery(api.translations.status, { offerId });
  const requested = search.get(QUERY.language);
  const code = status?.languages.some(row => row.language === requested) ? requested : status?.languages[0]?.language;
  const list = useQuery(api.translations.list, code ? { offerId, language: code } : 'skip');
  const translate = useAction(api.translations.translatePending);
  const saveText = useMutation(api.translations.saveText);
  const setMedia = useMutation(api.translations.setMedia);
  const upload = useMediaUpload();
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  if (status === undefined) return <PageSkeleton label="Cargando idiomas" />;
  if (!status) return <EmptyState title="Esta oferta ya no existe" />;
  const original = findLanguage(status.sourceLanguage);
  const back = <Button asChild variant="ghost" className="-ml-3"><Link to={offerPath(offerId)}><ArrowLeft aria-hidden="true" />Inicio de la oferta</Link></Button>;
  if (status.languages.length === 0) return <div className="mx-auto max-w-3xl space-y-4">
    {back}
    <EmptyState title="Todavía no hay nada que traducir">
      <p>La oferta se escribe en {original?.name.toLowerCase()} y por ahora solo se vende en ese idioma. Cuando abras un mercado en otro, el checkout y los productos se traducen solos y los revisás acá. El quiz de cada mercado se edita en ese mercado.</p>
      <Button asChild><Link to={offerPath(offerId)}>Abrir un mercado</Link></Button>
    </EmptyState>
  </div>;

  const current = status.languages.find(row => row.language === code);
  const language = findLanguage(code);
  const name = language?.name.toLowerCase() ?? code;
  async function translatePending() {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try {
      const result = await translate({ offerId, language: code });
      setNotice(result.translated + result.kept === 0 ? 'No había nada pendiente.'
        : `${result.translated} ${result.translated === 1 ? 'texto traducido' : 'textos traducidos'}.${result.kept ? ` ${result.kept} quedaron como en el original porque la traducción cambiaba sus variables entre llaves.` : ''}`);
    } catch (failure) { setError(errorText(failure, 'No se pudo traducir. Volvé a intentar.')); }
    finally { setBusy(false); }
  }
  const needle = query.trim().toLowerCase();
  const texts = (list?.texts ?? []).filter(row => (filter === 'all' || (filter === 'pending' ? !row.text : row.manual))
    && (!needle || row.source.toLowerCase().includes(needle) || (row.text ?? '').toLowerCase().includes(needle)));

  return <UploadContext.Provider value={upload}><section className="mx-auto max-w-5xl space-y-6" aria-labelledby="languages-title">
    <div className="space-y-3">
      {back}
      <h1 id="languages-title" className="text-3xl font-semibold tracking-tight">Idiomas</h1>
      <p className="text-sm leading-6 text-muted-foreground">La oferta se escribe en {original?.flag} {original?.name.toLowerCase()}. Cada otro idioma muestra el mismo checkout y los mismos productos con sus textos traducidos. Lo que corrijas a mano no se vuelve a traducir.</p>
    </div>

    <div className="segmented" role="group" aria-label="Idiomas de la oferta">{status.languages.map(row => {
      const item = findLanguage(row.language);
      return <button key={row.language} type="button" aria-pressed={row.language === code} className={cn(row.language === code && 'is-active')} onClick={() => { setSearch({ [QUERY.language]: row.language }); setNotice(''); setError(''); }}>
        <span aria-hidden="true">{item?.flag}</span>{item?.name ?? row.language}{row.pending > 0 && <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground" aria-label={`${row.pending} pendientes`}>{row.pending}</span>}
      </button>;
    })}</div>

    <div className="dashboard-card flex flex-wrap items-center justify-between gap-4 p-5">
      <div className="min-w-0 space-y-1">
        <p className="flex items-center gap-2 font-medium"><Languages className="size-5 text-primary" aria-hidden="true" />{current.pending ? `${current.pending} ${current.pending === 1 ? 'texto sin traducir' : 'textos sin traducir'} a ${name}` : `Todo traducido a ${name}`}</p>
        <p className="text-sm text-muted-foreground">{current.texts} textos en la oferta · {current.stores} {current.stores === 1 ? 'mercado' : 'mercados'} en este idioma. Los productos conservan su última traducción mientras se prepara la nueva.</p>
        {list?.products.length > 0 && <p className="text-sm text-muted-foreground">Incluye {list.products.length === 1 ? 'un producto' : `${list.products.length} productos`} sin su nombre o su descripción en {name}: {list.products.map((product, index) => <span key={product.productId}>{index > 0 && ', '}<Link className="underline underline-offset-4" to={productPath(offerId, product.productId, code)}>{product.text}</Link></span>)}. Podés reintentar la traducción o corregir la ficha.</p>}
      </div>
      <Button type="button" onClick={translatePending} disabled={busy || !current.pending}>{busy ? <LoaderCircle className="animate-spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}{busy ? 'Traduciendo…' : 'Traducir lo pendiente'}</Button>
      <div className="basis-full"><ErrorAlert>{error}</ErrorAlert>{notice && <p className="text-sm text-muted-foreground" role="status">{notice}</p>}</div>
    </div>

    {list === undefined ? <PageSkeleton label="Cargando textos" /> : <>
      <section className="product-panel" aria-labelledby="texts-heading">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1"><h2 id="texts-heading" className="text-lg font-semibold">Textos</h2><p className="text-sm text-muted-foreground">El original a la izquierda; lo que ve el comprador en {name}, a la derecha. Se guarda al salir de cada campo.</p></div>
          <div className="segmented">{FILTERS.map(item => <button key={item.id} type="button" className={cn(filter === item.id && 'is-active')} aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>{item.label}</button>)}</div>
        </div>
        <Field label="Buscar un texto">{props => <Input {...props} type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Una palabra del original o de la traducción" />}</Field>
        {texts.length === 0 ? <p className="text-sm text-muted-foreground">{list.texts.length === 0 ? 'La oferta todavía no tiene textos propios para traducir: se cargan en su checkout y en el downsell.' : 'Ningún texto coincide con este filtro.'}</p>
          : <ul className="divide-y border-t">{texts.map(row => <TextRow key={`${code}-${row.key}-${row.text ?? ''}`} row={row} disabled={busy} onSave={(key, text) => saveText({ offerId, language: code, key, text })} />)}</ul>}
      </section>

      <section className="product-panel" aria-labelledby="media-heading">
        <div className="space-y-1"><h2 id="media-heading" className="text-lg font-semibold">Imágenes, videos y enlaces</h2><p className="text-sm text-muted-foreground">Cargá una versión en {name} solo de los que cambian con el idioma: un video hablado, una imagen con texto, los términos legales. Los demás usan el original.</p></div>
        {list.media.length === 0 ? <p className="text-sm text-muted-foreground">La oferta todavía no tiene imágenes ni videos.</p>
          : <ul className="divide-y border-t">{list.media.map(row => <MediaRow key={`${code}-${row.key}`} row={row} language={name} disabled={busy} onSave={(key, url) => setMedia({ offerId, language: code, key, url })} />)}</ul>}
      </section>
    </>}
  </section></UploadContext.Provider>;
}
