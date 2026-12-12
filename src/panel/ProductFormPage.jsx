import { ImageField, FileField, UploadContext, useMediaUpload } from './ImageField.jsx';
import { useEffect, useId, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { AppWindow, ArrowLeft, ArrowUpRight, FileText, Link2, LoaderCircle, PackageOpen, Plus, ShoppingBag, Star, Trash2, BookOpen } from 'lucide-react';
import { api } from '@/lib/api.js';
import { errorText } from '@/lib/format.js';
import { productsPath } from '@/lib/panel-routes.js';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { NativeSelect } from '@/components/ui/native-select';
import { STORE_LANGUAGES, findLanguage } from '../../shared/languages.js';
import { EmptyState, ErrorAlert, Field, PageSkeleton } from '@/components/Field.jsx';
import { CoverArt, SectionHeading } from './CatalogParts.jsx';
import { ViewContentButton } from './DeliverableViewer.jsx';
import { PRODUCT_ROLES, offerLanguages } from './ProductsPage.jsx';

const EMPTY = { type: 'e-book', role: 'main', appUrl: '', texts: {}, shortDescription: '', featured: false, name: '', description: '', coverUrl: '', files: {} };
const KINDS = [{ value: 'file', label: 'Documento', icon: FileText }, { value: 'link', label: 'Enlace', icon: Link2 }];
const TYPES = [{ value: 'e-book', label: 'Ebook', icon: BookOpen }, { value: 'app', label: 'App', icon: AppWindow }];

// Accessible segmented control built on native radios.
function Choice({ legend, value, options, onChange, disabled, srLegend = false }) {
  const name = useId();
  return <fieldset className="min-w-0 space-y-2.5">
    <legend className={cn('text-sm font-medium', srLegend && 'sr-only')}>{legend}</legend>
    <div className="catalog-segmented">{options.map(({ value: option, label, icon: Icon }) => <label key={option} className={cn(value === option && 'is-active')}>
      <input type="radio" className="sr-only" name={name} value={option} checked={value === option} onChange={() => onChange(option)} disabled={disabled} />
      {Icon && <Icon className="size-4" aria-hidden="true" />}{label}
    </label>)}</div>
  </fieldset>;
}

// What the buyer of one language receives: documents and links, up to 30.
function LanguageFiles({ code, items, onChange, onRemove, disabled }) {
  const language = findLanguage(code);
  const setItem = (index, change) => onChange(items.map((item, i) => (i === index ? { ...item, ...change } : item)));
  const add = kind => onChange([...items, { title: '', url: '', kind }]);
  const full = items.length >= 30;
  return <fieldset className="space-y-4 rounded-xl border p-4">
    <legend className="flex items-center gap-2 px-1 text-sm font-semibold"><span aria-hidden="true">{language?.flag}</span>{language?.name ?? code}</legend>
    {items.length === 0 ? <div className="catalog-dropzone">
      <PackageOpen className="size-8 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
      <p className="text-sm font-medium">Falta el archivo en {language?.name.toLowerCase() ?? code}</p>
      <p className="max-w-sm text-xs leading-5 text-muted-foreground">Subí el PDF del ebook en este idioma. También podés sumar un enlace externo.</p>
      <div className="flex flex-wrap justify-center gap-2 pt-1">
        <Button type="button" disabled={disabled} onClick={() => add('file')}><FileText aria-hidden="true" />Agregar documento</Button>
        <Button type="button" variant="outline" disabled={disabled} onClick={() => add('link')}><Link2 aria-hidden="true" />Agregar enlace</Button>
        {onRemove && <Button type="button" variant="ghost" disabled={disabled} onClick={onRemove}>Quitar idioma</Button>}
      </div>
    </div> : <>
      <ol className="space-y-4">{items.map((item, index) => {
        const kind = item.kind ?? 'file';
        const KindIcon = kind === 'link' ? Link2 : FileText;
        const label = `${index + 1} en ${language?.name.toLowerCase() ?? code}`;
        return <li key={index}><fieldset className="catalog-deliverable is-editable">
          <legend className="sr-only">Entregable {label}</legend>
          <div className="flex w-full flex-wrap items-center gap-3">
            <span className="catalog-step" aria-hidden="true"><KindIcon /></span>
            <p className="min-w-0 flex-1 truncate text-sm font-semibold">{item.title.trim() || `Entregable ${index + 1}`}</p>
            <div className="order-last w-full sm:order-none sm:w-auto"><Choice legend={`Tipo del entregable ${label}`} srLegend value={kind} options={KINDS} onChange={next => setItem(index, { kind: next, url: '' })} disabled={disabled} /></div>
            <Button type="button" variant="ghost" size="icon" className="size-11 text-muted-foreground hover:text-destructive" disabled={disabled} aria-label={`Quitar entregable ${label}`} onClick={() => onChange(items.filter((_, i) => i !== index))}><Trash2 aria-hidden="true" /></Button>
          </div>
          <div className="grid w-full gap-4">
            <Field label="Título">{props => <Input {...props} value={item.title} placeholder={kind === 'link' ? 'Ej.: Comunidad privada' : 'Ej.: Ebook en PDF'} onChange={event => setItem(index, { title: event.target.value })} maxLength={120} required disabled={disabled} />}</Field>
            {kind === 'link'
              ? <Field label={`Enlace del entregable ${label}`} hint="Se comparte con el comprador después del pago.">{props => <Input {...props} type="url" value={item.url} placeholder="https://…" onChange={event => setItem(index, { url: event.target.value })} maxLength={2000} required disabled={disabled} />}</Field>
              : <FileField label={`Documento del entregable ${label}`} value={item.url} onChange={url => setItem(index, { url })} disabled={disabled} />}
          </div>
        </fieldset></li>;
      })}</ol>
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="outline" disabled={disabled || full} onClick={() => add('file')}><Plus aria-hidden="true" />Agregar documento</Button>
        <Button type="button" variant="ghost" disabled={disabled || full} onClick={() => add('link')}><Plus aria-hidden="true" />Agregar enlace</Button>
      </div>
      {full && <p className="text-xs text-muted-foreground">Llegaste al máximo de 30 entregables en este idioma.</p>}
    </>}
  </fieldset>;
}

export default function ProductFormPage() {
  const { offerId, productId } = useParams();
  return <ProductForm key={productId || 'new'} offerId={offerId} productId={productId} />;
}

function ProductForm({ offerId, productId }) {
  const navigate = useNavigate();
  const [search] = useSearchParams();
  const backPath = productsPath(offerId);
  const offer = useQuery(api.offers.get, { id: offerId });
  const products = useQuery(api.products.list, { offerId });
  const stores = useQuery(api.stores.list, {})?.filter(store => store.offerId === offerId);
  const existing = productId ? products?.find(product => product._id === productId) ?? (products ? null : undefined) : undefined;
  const create = useMutation(api.products.create);
  const update = useMutation(api.products.update);
  const requested = PRODUCT_ROLES.find(item => item.role === search.get('rol'))?.role;
  const [form, setForm] = useState(productId ? null : { ...EMPTY, role: requested ?? 'main' });
  const [saving, setBusy] = useState(false);
  const upload = useMediaUpload();
  const busy = saving || upload.pending;
  const [error, setError] = useState('');

  useEffect(() => {
    if (existing && !form) {
      const { name, description, coverUrl, role, type } = existing;
      setForm({ name, description, coverUrl, role, type, texts: { ...existing.texts }, appUrl: existing.appUrl ?? '', shortDescription: existing.shortDescription ?? '', featured: existing.featured ?? false,
        files: Object.fromEntries((existing.files ?? []).map(entry => [entry.language, entry.deliverables])) });
    }
  }, [existing, form]);

  if (offer === null || (productId && existing === null)) return <EmptyState title="Este producto ya no existe">
    <Button asChild variant="outline"><Link to={backPath}>Volver a productos</Link></Button>
  </EmptyState>;
  if (!form || !offer || !products || !stores) return <PageSkeleton label="Cargando producto" />;

  const set = change => setForm(current => ({ ...current, ...change }));
  const app = form.type === 'app';
  const noun = app ? 'app' : 'ebook';
  const untitled = app ? 'App sin título' : 'Ebook sin título';
  // Every language the offer sells in asks for its file; others can be prepared ahead.
  const needed = offerLanguages(offer, stores);
  const languages = [...needed, ...Object.keys(form.files).filter(code => !needed.includes(code))];
  const free = STORE_LANGUAGES.filter(language => !languages.includes(language.code));
  const setFiles = (code, items) => set({ files: { ...form.files, [code]: items } });
  // A role that is already full is only offered to the product that has it.
  const roles = PRODUCT_ROLES.filter(({ role, limit }) => role === (existing?.role ?? null) || products.filter(product => product.role === role).length < limit);
  // A new product starts in the first place the offer still has free.
  if (!roles.some(item => item.role === form.role) && roles.length) setForm(current => ({ ...current, role: roles[0].role }));
  const firstFiles = languages.map(code => form.files[code] ?? []).find(items => items.length > 0) ?? [];

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError('');
    try {
      const { appUrl, files, ...data } = form;
      const args = { ...data, ...(app ? { appUrl } : { files: Object.entries(files).filter(([, items]) => items.length > 0).map(([language, deliverables]) => ({ language, deliverables })) }) };
      if (productId) await update({ id: productId, ...args });
      else await create({ offerId, ...args });
      navigate(backPath);
    } catch (failure) { setError(errorText(failure, `No se pudo guardar el ${noun}. Volvé a intentar.`)); setBusy(false); }
  }

  const actions = <div className="flex flex-col gap-2">
    <ErrorAlert>{error}</ErrorAlert>
    <Button type="submit" size="lg" disabled={busy}>{busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}{upload.pending ? 'Subiendo archivo…' : saving ? 'Guardando…' : productId ? 'Guardar cambios' : `Crear ${noun}`}</Button>
    <Button asChild variant="ghost" size="lg"><Link to={backPath}>Cancelar</Link></Button>
  </div>;

  return <UploadContext.Provider value={upload}><form onSubmit={submit} className="space-y-6" aria-busy={busy}>
    <div className="space-y-4">
      <Button asChild variant="ghost" className="-ml-3"><Link to={backPath}><ArrowLeft aria-hidden="true" />Productos de la oferta</Link></Button>
      <div className="min-w-0 space-y-2">
        <p className="inline-flex items-center gap-2 text-xs font-semibold tracking-[0.16em] text-primary uppercase">{app ? <AppWindow className="size-4" aria-hidden="true" /> : <BookOpen className="size-4" aria-hidden="true" />}{`${productId ? 'Editar' : app ? 'Nueva' : 'Nuevo'} ${noun}`} · {offer.name}</p>
        <h1 className="text-3xl font-semibold tracking-tight break-words sm:text-4xl">{form.name.trim() || untitled}</h1>
      </div>
    </div>

    <div className="catalog-detail">
      <div className="min-w-0 space-y-6">
        <section className="catalog-panel" aria-labelledby="section-data">
          <SectionHeading id="section-data" step={1} title={app ? 'Datos de la app' : 'Datos del ebook'} description="Pertenece a esta oferta: los cambios se reflejan en las landings y los checkouts de todas sus tiendas." />
          <div className="grid gap-5 sm:grid-cols-2">
            <div className="space-y-2">
              <Choice legend="Tipo de producto" value={form.type} options={TYPES} onChange={type => set({ type })} disabled={busy} />
              <p className="text-xs leading-5 text-muted-foreground">{app ? 'Una web-app fuera de esta plataforma: el comprador recibe su link y la app valida el acceso.' : 'Documentos o enlaces que el comprador recibe después del pago.'}</p>
            </div>
            <Field label="Lugar en la oferta" hint="Qué es este producto para el comprador. Su precio se carga en cada tienda.">{props => <NativeSelect {...props} value={form.role} onChange={event => set({ role: event.target.value })} disabled={busy}>
              {roles.map(({ role, label }) => <option key={role} value={role}>{label}</option>)}
            </NativeSelect>}</Field>
          </div>
          <div className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,220px)]">
            <div className="space-y-5">
              <Field label="Nombre" hint={`En ${findLanguage(offer.sourceLanguage)?.name.toLowerCase() ?? 'el idioma de la oferta'}, el idioma original de la oferta.`}>{props => <Input {...props} value={form.name} onChange={event => set({ name: event.target.value })} maxLength={120} required disabled={busy} />}</Field>
              <Field label="Descripción">{props => <Textarea {...props} rows={5} value={form.description} onChange={event => set({ description: event.target.value })} maxLength={2000} disabled={busy} />}</Field>
            </div>
            <ImageField label="Portada" value={form.coverUrl} onChange={coverUrl => set({ coverUrl })} disabled={busy} uploadOnly hint="Opcional. Se muestra en la landing, el checkout y este panel." />
          </div>
        </section>

        <section className="catalog-panel" aria-labelledby="section-sale">
          <SectionHeading id="section-sale" step={2} title="Presentación en la compra" description="Se usa en todas las tiendas de la oferta. El precio de venta se carga en cada tienda." />
          <Field label="Descripción corta" hint="Opcional. Se usa en las tarjetas de compra; si queda vacía, se muestra la descripción completa.">{props => <Textarea {...props} value={form.shortDescription} onChange={event => set({ shortDescription: event.target.value })} maxLength={180} disabled={busy} />}</Field>
          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">Textos por idioma</legend>
            <p className="text-xs leading-5 text-muted-foreground">Las tiendas en cada idioma muestran este nombre y esta descripción en la landing, el checkout, /oferta y la post-compra. Lo que falte se traduce solo al abrir un mercado o al publicar; lo que escribas acá queda como lo dejaste y no se vuelve a traducir.</p>
            {STORE_LANGUAGES.filter(({ code }) => needed.includes(code) || form.texts?.[code]?.name || form.texts?.[code]?.description).map(({ code, name, flag }) => {
              const text = form.texts?.[code] ?? {};
              const setText = patch => set({ texts: { ...form.texts, [code]: { ...text, ...patch } } });
              return <details key={code} className="rounded-lg border px-3">
                <summary className="cursor-pointer py-3 text-sm font-medium">{flag} {name}{text.name || text.description ? ' · Con textos' : ''}</summary>
                <div className="grid gap-3 pb-3">
                <Field label="Nombre">{props => <Input {...props} value={text.name ?? ''} placeholder={form.name} onChange={event => setText({ name: event.target.value })} maxLength={120} disabled={busy} />}</Field>
                <Field label="Descripción en la compra">{props => <Textarea {...props} value={text.description ?? ''} placeholder={form.shortDescription || form.description} onChange={event => setText({ description: event.target.value })} maxLength={2000} disabled={busy} />}</Field>
                </div>
              </details>;
            })}
          </fieldset>
          <div className="catalog-toggle">
            <Star className="size-5 shrink-0 text-primary" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <label htmlFor="featured" className="text-sm font-medium">Destacar en el combo</label>
              <p id="featured-hint" className="text-xs leading-5 text-muted-foreground">Resalta el borde de su tarjeta. El comprador sigue eligiendo si lo agrega.</p>
            </div>
            <Switch id="featured" aria-describedby="featured-hint" checked={form.featured} onCheckedChange={featured => set({ featured })} disabled={busy} />
          </div>
        </section>

        {app ? <section className="catalog-panel" aria-labelledby="section-delivery">
          <SectionHeading id="section-delivery" step={3} title="Link de la app" description="Lo que recibe el comprador después del pago, en el email de entrega y en la página de gracias. Es el mismo en todos los idiomas. No se muestra en la landing." />
          <Field label="Link de la app" hint={`La app decide quién entra: consulta POST /api/orders/paid-exists con el ID de la oferta (${offerId}) y el email del comprador. Vale para quien compró en cualquier tienda de la oferta.`}>{props => <Input {...props} type="url" value={form.appUrl} placeholder="https://…" onChange={event => set({ appUrl: event.target.value })} maxLength={2000} required disabled={busy} />}</Field>
          {/^https?:\/\//.test(form.appUrl.trim()) && <Button asChild variant="outline" className="self-start"><a href={form.appUrl.trim()} target="_blank" rel="noopener noreferrer">Abrir<ArrowUpRight aria-hidden="true" /><span className="sr-only"> la app en otra pestaña</span></a></Button>}
        </section> : <section className="catalog-panel" aria-labelledby="section-delivery">
          <SectionHeading id="section-delivery" step={3} title="Archivos por idioma" description="Lo que recibe el comprador después del pago, en el idioma de la tienda donde compró. No se muestra en la landing. Podés guardar el ebook y sumar los archivos después." />
          {languages.map(code => <LanguageFiles key={code} code={code} items={form.files[code] ?? []} onChange={items => setFiles(code, items)} disabled={busy}
            onRemove={needed.includes(code) ? undefined : () => set({ files: Object.fromEntries(Object.entries(form.files).filter(([key]) => key !== code)) })} />)}
          {free.length > 0 && <Field label="Preparar otro idioma" hint="Para cargar el archivo antes de abrir una tienda en ese idioma.">{props => <NativeSelect {...props} value="" onChange={event => { if (event.target.value) setFiles(event.target.value, [{ title: '', url: '', kind: 'file' }]); }} disabled={busy}>
            <option value="">Elegí un idioma</option>
            {free.map(({ code, name, flag }) => <option key={code} value={code}>{flag} {name}</option>)}
          </NativeSelect>}</Field>}
        </section>}
      </div>

      <aside className="catalog-aside" aria-label="Vista previa y acciones">
        <div className="catalog-panel gap-4 p-4">
          <p className="inline-flex items-center gap-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase"><ShoppingBag className="size-3.5" aria-hidden="true" />Así se ve en la compra</p>
          <div className={cn('catalog-preview', form.featured && 'is-featured')}>
            <CoverArt src={form.coverUrl} title={form.name} variant={app ? 'tool' : 'book'} className="catalog-preview-cover" />
            <div className="min-w-0 space-y-1.5">
              <p className="text-sm leading-snug font-semibold break-words">{form.name.trim() || `Nombre ${app ? 'de la app' : 'del ebook'}`}</p>
              <p className="line-clamp-3 text-xs leading-5 text-muted-foreground">{form.shortDescription.trim() || form.description.trim() || 'La descripción corta aparece acá.'}</p>
            </div>
          </div>
          <dl className="grid gap-2 text-xs">
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Lugar</dt><dd className="text-right font-medium">{PRODUCT_ROLES.find(item => item.role === form.role)?.label}</dd></div>
            <div className="flex justify-between gap-3"><dt className="text-muted-foreground">Entrega</dt><dd className="text-right font-medium">{app ? 'Link a la app' : `${languages.filter(code => form.files[code]?.length).length} de ${needed.length} idiomas con archivo`}</dd></div>
          </dl>
          {!app && firstFiles.length > 0 && <ViewContentButton product={{ name: form.name.trim() || untitled, deliverables: firstFiles }} variant="secondary" className="w-full" />}
        </div>
        {actions}
      </aside>
    </div>
  </form></UploadContext.Provider>;
}
