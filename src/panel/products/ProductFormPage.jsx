import { ImageField, FileField, UploadContext, useMediaUpload } from '../media/ImageField.jsx';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { AppWindow, ArrowLeft, ArrowUpRight, BookOpen, CircleAlert, CircleCheck, FileText, Languages, Link2, LoaderCircle, PackageOpen, Plus, ShoppingBag, Star, Trash2 } from 'lucide-react';
import { api } from '@/lib/api.js';
import { errorText } from '@/lib/format.js';
import { QUERY, productsPath } from '@/lib/panel-routes.js';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Switch } from '@/components/ui/switch';
import { NativeSelect } from '@/components/ui/native-select';
import { STORE_LANGUAGES, findLanguage } from '../../../shared/languages.js';
import { productTextChanges, storeProductCopy } from '../../../shared/product-copy.js';
import { EmptyState, ErrorAlert, Field, PageSkeleton } from '@/components/Field.jsx';
import { CopyField } from '@/components/CopyLinkButton.jsx';
import { CoverArt, SectionHeading } from './ProductParts.jsx';
import { ViewContentButton } from './DeliverableViewer.jsx';
import { offerLanguages } from './ProductsPage.jsx';
import { PRODUCT_ROLES } from './product-roles.js';
import { MAX_DELIVERABLES, PRODUCT_DESCRIPTION_MAX, PRODUCT_NAME_MAX } from '../../../shared/limits.js';

// `extra`: languages the offer does not sell in yet that the seller is preparing here.
const EMPTY = { type: 'e-book', role: 'main', appUrl: '', featured: false, name: '', description: '', coverUrl: '', covers: {}, texts: {}, files: {}, extra: [] };
const KINDS = [{ value: 'file', label: 'Documento', icon: FileText }, { value: 'link', label: 'Enlace', icon: Link2 }];
const TYPES = [{ value: 'e-book', label: 'Ebook', icon: BookOpen }, { value: 'app', label: 'App', icon: AppWindow }];
const languageName = code => findLanguage(code)?.name ?? code;
const lowerName = code => languageName(code).toLowerCase();

// Accessible segmented control built on native radios.
function Choice({ legend, value, options, onChange, disabled, srLegend = false }) {
  const name = useId();
  return <fieldset className="min-w-0 space-y-2.5">
    <legend className={cn('text-sm font-medium', srLegend && 'sr-only')}>{legend}</legend>
    <div className="segmented">{options.map(({ value: option, label, icon: Icon }) => <label key={option} className={cn(value === option && 'is-active')}>
      <input type="radio" className="sr-only" name={name} value={option} checked={value === option} onChange={() => onChange(option)} disabled={disabled} />
      {Icon && <Icon className="size-4" aria-hidden="true" />}{label}
    </label>)}</div>
  </fieldset>;
}

// The place of the product in the offer. A place that is already full stays visible, so the
// seller sees why it cannot be picked.
function RoleCards({ value, onChange, available, disabled }) {
  const name = useId();
  return <fieldset className="min-w-0 space-y-2.5">
    <legend className="text-sm font-medium">Lugar en la oferta</legend>
    <div className="product-roles">{PRODUCT_ROLES.map(({ role, icon: Icon, limit, label, note }) => {
      const full = !available.includes(role);
      return <label key={role} className={cn('product-role', value === role && 'is-active', full && 'is-full')}>
        <input type="radio" className="sr-only" name={name} value={role} checked={value === role} onChange={() => onChange(role)} disabled={disabled || full} />
        <span className="product-role-icon" aria-hidden="true"><Icon /></span>
        <span className="min-w-0">
          <span className="block text-sm font-semibold">{label}</span>
          <span className="block text-xs leading-5 text-muted-foreground">{full ? (limit === 1 ? 'La oferta ya tiene uno.' : `La oferta ya tiene ${limit}.`) : note}</span>
        </span>
      </label>;
    })}</div>
    <p className="text-xs leading-5 text-muted-foreground">El precio no se carga acá: cada mercado le pone el suyo.</p>
  </fieldset>;
}

// One tab per language. `issue` says what a language still lacks, if anything.
function LanguageTabs({ id, languages, original, current, onSelect, issue }) {
  const tabs = useRef({});
  const move = (event, index) => {
    const step = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
    if (!step) return;
    event.preventDefault();
    const next = languages[(index + step + languages.length) % languages.length];
    onSelect(next);
    tabs.current[next]?.focus();
  };
  return <div role="tablist" aria-label="Idiomas del producto" className="product-tabs">{languages.map((code, index) => {
    const problem = issue(code);
    return <button key={code} ref={node => { tabs.current[code] = node; }} type="button" role="tab" id={`${id}-tab-${code}`} aria-controls={`${id}-panel`} aria-selected={code === current} tabIndex={code === current ? 0 : -1}
      className={cn('product-tab', code === current && 'is-active')} onClick={() => onSelect(code)} onKeyDown={event => move(event, index)}>
      <span aria-hidden="true">{findLanguage(code)?.flag}</span>{languageName(code)}
      {code === original && <span className="product-tab-tag">Original</span>}
      {problem && <><span className="product-tab-dot" aria-hidden="true" /><span className="sr-only">: {problem}</span></>}
    </button>;
  })}</div>;
}

// What the buyer of one language receives: documents and links, up to MAX_DELIVERABLES.
function LanguageFiles({ code, items, onChange, disabled, required }) {
  const setItem = (index, change) => onChange(items.map((item, i) => (i === index ? { ...item, ...change } : item)));
  const add = kind => onChange([...items, { title: '', url: '', kind }]);
  const full = items.length >= MAX_DELIVERABLES;
  const heading = <div className="space-y-1">
    <h3 className="text-sm font-semibold">Archivos en {lowerName(code)}</h3>
    <p className="text-xs leading-5 text-muted-foreground">Lo que recibe el comprador después del pago en los mercados en {lowerName(code)}. No se muestra en la landing.</p>
  </div>;
  if (items.length === 0) return <div className="space-y-3">
    {heading}
    <div className="product-dropzone">
      <PackageOpen className="size-8 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
      <p className="text-sm font-medium">{required ? `Falta el archivo en ${lowerName(code)}` : `Todavía sin archivo en ${lowerName(code)}`}</p>
      <p className="max-w-sm text-xs leading-5 text-muted-foreground">{required ? 'Sin él, los mercados en este idioma no pueden vender. Podés guardar ahora y sumarlo después.' : 'Subí el PDF del ebook en este idioma o sumá un enlace externo.'}</p>
      <div className="flex flex-wrap justify-center gap-2 pt-1">
        <Button type="button" disabled={disabled} onClick={() => add('file')}><FileText aria-hidden="true" />Agregar documento</Button>
        <Button type="button" variant="outline" disabled={disabled} onClick={() => add('link')}><Link2 aria-hidden="true" />Agregar enlace</Button>
      </div>
    </div>
  </div>;
  return <div className="space-y-4">
    {heading}
    <ol className="space-y-4">{items.map((item, index) => {
      const kind = item.kind ?? 'file';
      const KindIcon = kind === 'link' ? Link2 : FileText;
      const label = `${index + 1} en ${lowerName(code)}`;
      return <li key={index}><fieldset className="product-deliverable is-editable">
        <legend className="sr-only">Entregable {label}</legend>
        <div className="flex w-full flex-wrap items-center gap-3">
          <span className="product-step" aria-hidden="true"><KindIcon /></span>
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
    {full && <p className="text-xs text-muted-foreground">Llegaste al máximo de {MAX_DELIVERABLES} entregables en este idioma.</p>}
  </div>;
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
  const requested = PRODUCT_ROLES.find(item => item.role === search.get(QUERY.role))?.role;
  const [form, setForm] = useState(productId ? null : { ...EMPTY, role: requested ?? 'main' });
  const [active, setActive] = useState(null);
  const [saving, setBusy] = useState(false);
  const upload = useMediaUpload();
  const busy = saving || upload.pending;
  const [error, setError] = useState('');
  const tabsId = useId();
  const languageSection = useRef(null);
  const requestedLanguage = search.get(QUERY.language);
  const loaded = Boolean(form);
  useEffect(() => {
    if (!loaded || !requestedLanguage) return;
    setActive(requestedLanguage);
    languageSection.current?.scrollIntoView({ block: 'start' });
  }, [loaded, requestedLanguage]);
  const initialTexts = useRef({});

  useEffect(() => {
    if (!existing || !offer || !stores || form) return;
    const { coverUrl, role, type } = existing;
    const original = offer.sourceLanguage;
    const sold = offerLanguages(offer, stores);
    const texts = Object.fromEntries(Object.entries(existing.texts ?? {}).filter(([code]) => code !== original).map(([code, text]) => [code, { name: text?.name ?? '', description: text?.description ?? '' }]));
    initialTexts.current = texts;
    const files = Object.fromEntries((existing.files ?? []).map(entry => [entry.language, entry.deliverables]));
    const covers = { ...existing.covers };
    const written = code => Boolean(covers[code] || texts[code]?.name || texts[code]?.description || files[code]?.length);
    setForm({ ...storeProductCopy(existing, original), coverUrl, covers, role, type, texts, files, appUrl: existing.appUrl ?? '', featured: existing.featured ?? false,
      extra: STORE_LANGUAGES.map(language => language.code).filter(code => !sold.includes(code) && written(code)) });
  }, [existing, offer, stores, form]);

  if (offer === null || (productId && existing === null)) return <EmptyState title="Este producto ya no existe">
    <Button asChild variant="outline"><Link to={backPath}>Volver a productos</Link></Button>
  </EmptyState>;
  if (!form || !offer || !products || !stores) return <PageSkeleton label="Cargando producto" />;

  const set = change => setForm(current => ({ ...current, ...change }));
  const app = form.type === 'app';
  const noun = app ? 'app' : 'ebook';
  const untitled = app ? 'App sin título' : 'Ebook sin título';
  // The offer is written in its original language; the others start from it.
  const original = offer.sourceLanguage;
  // Every language the offer sells in asks for its texts and its file; others can be prepared ahead.
  const needed = offerLanguages(offer, stores);
  const languages = [...needed, ...form.extra.filter(code => !needed.includes(code))];
  const free = STORE_LANGUAGES.filter(language => !languages.includes(language.code));
  const current = languages.includes(active) ? active : original;
  const filesOf = code => form.files[code] ?? [];
  const setFiles = (code, items) => set({ files: { ...form.files, [code]: items } });
  const textOf = code => (code === original ? { name: form.name, description: form.description } : form.texts[code] ?? { name: '', description: '' });
  const setText = (code, patch) => set(code === original ? patch : { texts: { ...form.texts, [code]: { ...textOf(code), ...patch } } });
  // An upload ends later than the render that started it: it only touches its own cover.
  const coverOf = code => (code === original ? form.coverUrl : form.covers[code] ?? '');
  const setCover = (code, url) => setForm(state => ({ ...state, ...(code === original ? { coverUrl: url } : { covers: { ...state.covers, [code]: url } }) }));
  // The panel can show the previous complete copy while the translation is pending.
  const shown = (code, field) => textOf(code)[field].trim() || existing?.previousTexts?.[code]?.[field] || '';
  const unfinished = code => !app && filesOf(code).some(item => !item.title.trim() || !item.url.trim());
  const issue = code => (code === original && !form.name.trim() ? 'Falta el nombre'
    : unfinished(code) ? 'Entregable incompleto'
    : !app && needed.includes(code) && filesOf(code).length === 0 ? 'Falta el archivo' : '');
  // A role that is already full is only offered to the product that has it.
  const roles = PRODUCT_ROLES.filter(({ role, limit }) => role === (existing?.role ?? null) || products.filter(product => product.role === role).length < limit).map(item => item.role);
  // A new product starts in the first place the offer still has free.
  if (!roles.includes(form.role) && roles.length) setForm(state => ({ ...state, role: roles[0] }));

  const removeLanguage = code => {
    const written = coverOf(code) || textOf(code).name.trim() || textOf(code).description.trim() || filesOf(code).length > 0;
    if (written && !window.confirm(`¿Quitar ${lowerName(code)}? Se borran su portada, sus textos y sus archivos de este producto.`)) return;
    const without = record => Object.fromEntries(Object.entries(record).filter(([key]) => key !== code));
    set({ extra: form.extra.filter(item => item !== code), covers: without(form.covers), texts: without(form.texts), files: without(form.files) });
    setActive(original);
  };

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    // The fields of the other tabs are not on screen: what they lack is checked here.
    const stop = (code, message) => { setActive(code); setError(message); languageSection.current?.scrollIntoView({ block: 'start' }); };
    if (!form.name.trim()) return stop(original, `Escribí el nombre en ${lowerName(original)}, el idioma original de la oferta.`);
    const broken = languages.find(unfinished);
    if (broken) return stop(broken, `Completá el título y el archivo o enlace de cada entregable en ${lowerName(broken)}, o quitá el que sobra.`);
    setBusy(true); setError('');
    try {
      const { appUrl, files: _files, texts: _texts, extra: _extra, ...data } = form;
      const args = { ...data,
        ...(app ? { appUrl } : { files: languages.filter(code => filesOf(code).length > 0).map(language => ({ language, deliverables: filesOf(language) })) }) };
      if (productId) await update({ id: productId, ...args, textChanges: productTextChanges(initialTexts.current, form.texts) });
      else await create({ offerId, ...args, texts: form.texts });
      navigate(backPath);
    } catch (failure) { setError(errorText(failure, `No se pudo guardar el ${noun}. Volvé a intentar.`)); setBusy(false); }
  }

  const text = textOf(current);
  const saved = existing?.texts?.[current];
  // How a text of another language got here, so the seller knows what a change does to it.
  const translationHint = field => {
    const value = text[field].trim();
    if (!value) return `Vacío: se traduce solo desde ${lowerName(original)} al guardar o abrir un mercado.`;
    return saved?.source?.[field] !== undefined && saved[field] === value
      ? 'Traducción automática. Si la cambiás, queda como la dejes y no se vuelve a traducir.'
      : 'Escrito a mano: no se vuelve a traducir.';
  };
  const descriptionHint = form.role === 'bonus'
    ? 'Lo que lee el comprador.'
    : 'Lo que lee el comprador en el checkout y la post-compra. Las tarjetas muestran las primeras líneas.';
  const pendingIssues = languages.filter(issue).length;
  const status = code => issue(code) || (app || filesOf(code).length > 0 ? 'Listo' : 'Sin archivo todavía');
  const submitLabel = upload.pending ? 'Subiendo archivo…' : saving ? 'Guardando…' : productId ? 'Guardar cambios' : `Crear ${noun}`;
  const submitButton = <Button type="submit" size="lg" disabled={busy}>{busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}{submitLabel}</Button>;
  const cancelButton = <Button asChild variant="ghost" size="lg"><Link to={backPath}>Cancelar</Link></Button>;

  return <UploadContext.Provider value={upload}><form onSubmit={submit} className="space-y-6" aria-busy={busy}>
    <div className="space-y-4">
      <Button asChild variant="ghost" className="-ml-3"><Link to={backPath}><ArrowLeft aria-hidden="true" />Productos de la oferta</Link></Button>
      <div className="min-w-0 space-y-2">
        <p className="inline-flex items-center gap-2 text-xs font-semibold tracking-[0.16em] text-primary uppercase">{app ? <AppWindow className="size-4" aria-hidden="true" /> : <BookOpen className="size-4" aria-hidden="true" />}{`${productId ? 'Editar' : app ? 'Nueva' : 'Nuevo'} ${noun}`} · {offer.name}</p>
        <h1 className="text-3xl font-semibold tracking-tight break-words sm:text-4xl">{form.name.trim() || untitled}</h1>
      </div>
    </div>

    <div className="product-detail">
      <div className="min-w-0 space-y-6">
        <section className="product-panel" aria-labelledby="section-data">
          <SectionHeading id="section-data" step={1} title="Qué es" description="Vale para todos los mercados de la oferta, en cualquier idioma." />
          <div className="space-y-2">
            <Choice legend="Tipo de producto" value={form.type} options={TYPES} onChange={type => set({ type })} disabled={busy} />
            <p className="text-xs leading-5 text-muted-foreground">{app ? 'Una web-app fuera de esta plataforma: el comprador recibe su link y la app valida el acceso.' : 'Documentos o enlaces que el comprador recibe después del pago.'}</p>
          </div>
          <RoleCards value={form.role} onChange={role => set({ role })} available={roles} disabled={busy} />
          {(form.role === 'upsell' || form.featured) && <div className="product-toggle">
            <Star className="size-5 shrink-0 text-primary" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <label htmlFor="featured" className="text-sm font-medium">Destacar en el combo</label>
              <p id="featured-hint" className="text-xs leading-5 text-muted-foreground">Resalta el borde de su tarjeta. El comprador sigue eligiendo si lo agrega.</p>
            </div>
            <Switch id="featured" aria-describedby="featured-hint" checked={form.featured} onCheckedChange={featured => set({ featured })} disabled={busy} />
          </div>}
          {productId && <CopyField label="ID del producto" value={productId} what="id" of="este producto" hint="Con este ID, la app de la oferta sabe si un comprador tiene este producto." />}
        </section>

        <section ref={languageSection} className="product-panel scroll-mt-28" aria-labelledby="section-languages">
          <SectionHeading id="section-languages" icon={Languages} title={app ? 'Portada, nombre y descripción por idioma' : 'Portada, nombre, descripción y archivos por idioma'}
            description={`Cada mercado muestra lo de su idioma. Escribís en ${lowerName(original)}, el idioma original de la oferta, y los textos de los demás se traducen solos; ${app ? 'la portada de cada idioma la subís' : 'la portada y los archivos de cada idioma los subís'} vos.`} />
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <LanguageTabs id={tabsId} languages={languages} original={original} current={current} onSelect={setActive} issue={issue} />
            {free.length > 0 && <div className="w-full sm:w-60"><NativeSelect aria-label="Preparar otro idioma" value="" disabled={busy}
              onChange={event => { const code = event.target.value; if (code) { set({ extra: [...form.extra, code] }); setActive(code); } }}>
              <option value="">+ Preparar otro idioma</option>
              {free.map(({ code, name, flag }) => <option key={code} value={code}>{flag} {name}</option>)}
            </NativeSelect></div>}
          </div>
          <div key={current} role="tabpanel" id={`${tabsId}-panel`} aria-labelledby={`${tabsId}-tab-${current}`} className="product-tabpanel">
            {current !== original && <p className="rounded-lg bg-muted px-3 py-2.5 text-xs leading-5 text-muted-foreground">
              {needed.includes(current) ? `La oferta vende en ${lowerName(current)}.` : `La oferta todavía no vende en ${lowerName(current)}: lo que cargues acá queda listo para cuando abras ese mercado.`} No hace falta escribir nada: los textos que dejes vacíos se traducen solos.
            </p>}
            <ImageField label={`Portada en ${lowerName(current)}`} value={coverOf(current)} onChange={url => setCover(current, url)} disabled={busy} uploadOnly
              hint={current === original ? 'Opcional. Se muestra en el checkout, la entrega y los emails. Los idiomas sin portada propia usan esta.' : `Opcional. Sin una propia, los mercados en ${lowerName(current)} muestran la portada en ${lowerName(original)}.`} />
            <Field label="Nombre" hint={current === original ? undefined : translationHint('name')}>{props => <Input {...props} value={text.name} placeholder={current === original ? (app ? 'Ej.: Planificador de comidas' : 'Ej.: Guía de huerta en casa') : form.name}
              onChange={event => setText(current, { name: event.target.value })} maxLength={PRODUCT_NAME_MAX} required={current === original} disabled={busy} />}</Field>
            <div className="space-y-1.5">
              <Field label="Descripción" hint={current === original ? descriptionHint : translationHint('description')}>{props => <Textarea {...props} rows={5} value={text.description} placeholder={current === original ? undefined : form.description}
                onChange={event => setText(current, { description: event.target.value })} maxLength={PRODUCT_DESCRIPTION_MAX} disabled={busy} />}</Field>
              {text.description.length >= PRODUCT_DESCRIPTION_MAX * 0.8 && <p className="text-right text-xs text-muted-foreground tabular-nums">{text.description.length} de {PRODUCT_DESCRIPTION_MAX} caracteres</p>}
            </div>
            {!app && <LanguageFiles code={current} items={filesOf(current)} onChange={items => setFiles(current, items)} disabled={busy} required={needed.includes(current)} />}
            {!needed.includes(current) && <Button type="button" variant="ghost" className="self-start text-muted-foreground hover:text-destructive" disabled={busy} onClick={() => removeLanguage(current)}><Trash2 aria-hidden="true" />Quitar {lowerName(current)}</Button>}
          </div>
        </section>

        {app && <section className="product-panel" aria-labelledby="section-delivery">
          <SectionHeading id="section-delivery" icon={Link2} title="Link de la app" description="Lo que recibe el comprador después del pago, en el email de entrega y en la página de gracias. Es el mismo en todos los idiomas. No se muestra en la landing." />
          <Field label="Link de la app" hint="La app decide quién entra: le pregunta a Ateneo qué productos tiene el comprador, con su email. Cada sección premium de la app es otro producto de tipo app, con su propio link. La clave se genera en la configuración de la oferta.">{props => <Input {...props} type="url" value={form.appUrl} placeholder="https://…" onChange={event => set({ appUrl: event.target.value })} maxLength={2000} required disabled={busy} />}</Field>
          {/^https?:\/\//.test(form.appUrl.trim()) && <Button asChild variant="outline" className="self-start"><a href={form.appUrl.trim()} target="_blank" rel="noopener noreferrer">Abrir<ArrowUpRight aria-hidden="true" /><span className="sr-only"> la app en otra pestaña</span></a></Button>}
        </section>}
      </div>

      <aside className="product-aside" aria-label="Vista previa y acciones">
        <div className="product-panel gap-4 p-4">
          <p className="inline-flex items-center gap-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase"><ShoppingBag className="size-3.5" aria-hidden="true" />Así se ve en {lowerName(current)}</p>
          <div className={cn('product-preview', form.featured && 'is-featured')}>
            <CoverArt src={coverOf(current) || form.coverUrl} title={shown(current, 'name')} variant={app ? 'tool' : 'book'} className="product-preview-cover" />
            <div className="min-w-0 space-y-1.5">
              <p className="text-sm leading-snug font-semibold break-words">{shown(current, 'name') || `Nombre ${app ? 'de la app' : 'del ebook'}`}</p>
              <p className="line-clamp-3 text-xs leading-5 text-muted-foreground">{shown(current, 'description') || 'La descripción aparece acá.'}</p>
            </div>
          </div>
          {current !== original && (!text.name.trim() || (!text.description.trim() && form.description.trim())) && <p className="text-xs leading-5 text-muted-foreground">Mientras se traduce, se mantiene la última ficha completa de este idioma. Si es la primera, el producto queda pendiente.</p>}
          {!app && filesOf(current).length > 0 && <ViewContentButton product={{ name: shown(current, 'name') || untitled, deliverables: filesOf(current) }} variant="secondary" className="w-full" />}
        </div>
        <div className="product-panel gap-3 p-4">
          <p className="inline-flex items-center gap-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase"><Languages className="size-3.5" aria-hidden="true" />{pendingIssues === 0 ? 'Idiomas al día' : pendingIssues === 1 ? 'Falta algo en 1 idioma' : `Falta algo en ${pendingIssues} idiomas`}</p>
          <ul className="product-checklist">{languages.map(code => {
            const problem = issue(code);
            return <li key={code}><button type="button" aria-current={code === current} onClick={() => { setActive(code); languageSection.current?.scrollIntoView({ block: 'start' }); }}>
              {problem ? <CircleAlert className="size-4 shrink-0 text-destructive" aria-hidden="true" /> : <CircleCheck className="size-4 shrink-0 text-primary" aria-hidden="true" />}
              <span className="min-w-0 flex-1 truncate font-medium"><span aria-hidden="true">{findLanguage(code)?.flag}</span> {languageName(code)}</span>
              <span className={cn('text-xs', problem ? 'font-semibold text-destructive' : 'text-muted-foreground')}>{status(code)}</span>
            </button></li>;
          })}</ul>
        </div>
        <div className="hidden flex-col gap-2 xl:flex">
          <ErrorAlert>{error}</ErrorAlert>
          {submitButton}{cancelButton}
        </div>
      </aside>
    </div>

    <div className="product-savebar">
      <ErrorAlert>{error}</ErrorAlert>
      <div className="flex items-center justify-end gap-2 max-sm:[&>*]:flex-1">{cancelButton}{submitButton}</div>
    </div>
  </form></UploadContext.Provider>;
}
