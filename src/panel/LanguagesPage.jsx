import { useId, useMemo, useState } from 'react';
import { useAction, useQuery } from 'convex/react';
import { Check, CircleCheck, Copy, Languages, TriangleAlert } from 'lucide-react';
import { api } from '@/lib/api.js';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ErrorAlert, Field } from '@/components/Field.jsx';
import { CURRENCIES, storeCurrencies } from '../../shared/currencies.js';
import { NOTICE_REGIONS } from '../../shared/landing-copy.js';
import { STORE_LANGUAGES, stripeLanguage } from '../../shared/languages.js';
import { ADDRESS_FORMS, addLanguagePrompt, newLanguageErrors } from '../../shared/locales/prompt.js';
import { languageStatus } from '../../shared/locales/status.js';

// The languages a store can sell in and what each one has written. They live in the code
// (shared/locales, one file each), so this page changes nothing: to add one it writes the
// prompt that asks Claude Code to do it.
export default function LanguagesPage() {
  const stores = useQuery(api.stores.list, {});
  const verification = useQuery(api.currencies.status, {});
  const refresh = useAction(api.currencies.refresh);
  return <LanguagesView stores={stores} verification={verification} refresh={refresh} />;
}

// Presentational: receives the stores, so it renders without a backend.
export function LanguagesView({ stores, verification, refresh }) {
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const currencies = storeCurrencies(verification?.codes);
  async function check() {
    setChecking(true);
    setError('');
    try { await refresh({}); }
    catch (e) { setError(typeof e.data === 'string' ? e.data : 'No se pudieron consultar las monedas de Stripe.'); }
    finally { setChecking(false); }
  }
  const rows = useMemo(() => STORE_LANGUAGES.map(language => ({ ...language, status: languageStatus(language.code) })), []);
  return <div className="space-y-8">
    <header>
      <h1 className="text-3xl font-semibold tracking-tight">Idiomas</h1>
      <p className="mt-2 max-w-3xl text-sm leading-6 text-muted-foreground">Cada tienda vende en un idioma. Los textos que nunca cambiaste en la landing, el checkout, los pop-ups, /gracias, el soporte y los emails ya están escritos en cada uno y siguen al idioma de la tienda.</p>
    </header>

    {refresh && <section className="dashboard-card space-y-3 p-5 sm:p-6">
      <h2 className="text-lg font-semibold">Monedas de cobro</h2>
      <p className="text-sm text-muted-foreground" role="status">{verification
        ? `Cuenta de ${verification.country} · ${verification.codes.length} monedas adicionales según Stripe. Consulta del ${new Date(verification.checkedAt).toLocaleDateString('es')}.`
        : 'Consultá la cuenta para habilitar las monedas adicionales disponibles en su país.'} Cada medio de pago puede tener otras restricciones.</p>
      <Button type="button" variant="outline" disabled={checking} onClick={check}>{checking ? 'Consultando…' : 'Consultar monedas en Stripe'}</Button>
      <ErrorAlert>{error}</ErrorAlert>
    </section>}
    <section className="dashboard-card" aria-labelledby="languages-status">
      <div className="p-5 sm:p-6">
        <h2 id="languages-status" className="text-lg font-semibold">Idiomas disponibles</h2>
        <p className="mt-1 text-sm leading-6 text-muted-foreground">{rows[0]?.status.texts} textos fijos por idioma. «Completo» significa que tiene todos, con las mismas variables que el inglés.</p>
      </div>
      <div className="overflow-x-auto border-t">
        <Table>
          <TableHeader><TableRow>
            <TableHead>Idioma</TableHead><TableHead>Código</TableHead><TableHead>Textos fijos</TableHead><TableHead>Avisos de compra</TableHead>
            <TableHead>Moneda sugerida</TableHead><TableHead>Campos de Stripe</TableHead><TableHead>Tiendas</TableHead>
          </TableRow></TableHeader>
          <TableBody>{rows.map(language => <LanguageRow key={language.code} language={language} currencies={currencies} stores={stores} />)}</TableBody>
        </Table>
      </div>
    </section>

    <AddLanguage />
  </div>;
}

function LanguageRow({ language, stores, currencies }) {
  const { status } = language;
  const complete = status.missing.length === 0;
  const using = stores?.filter(store => store.language === language.code) ?? [];
  const currencyReady = currencies.some(row => row.code === language.currency);
  return <TableRow>
    <TableCell className="min-w-44 font-medium"><span aria-hidden="true">{language.flag}</span> {language.name}<span className="block text-xs font-normal text-muted-foreground" lang={language.code}>{language.nativeName}</span></TableCell>
    <TableCell className="whitespace-nowrap"><code>{language.code}</code><span className="block text-xs text-muted-foreground">{language.locale}</span></TableCell>
    <TableCell className="min-w-48">
      {complete
        ? <Badge variant="secondary"><CircleCheck aria-hidden="true" />Completo</Badge>
        : <details><summary className="cursor-pointer"><Badge variant="destructive"><TriangleAlert aria-hidden="true" />Faltan {status.missing.length}</Badge></summary>
          <ul className="mt-2 max-h-48 list-disc space-y-1 overflow-y-auto pl-4 text-xs leading-5 text-muted-foreground">{status.missing.map(problem => <li key={problem}>{problem}</li>)}</ul></details>}
    </TableCell>
    <TableCell className="min-w-36">{NOTICE_REGIONS[language.noticeRegion]?.label}</TableCell>
    <TableCell className="whitespace-nowrap">{language.currency}{!currencyReady && <span className="block text-xs text-destructive">Sin habilitar</span>}</TableCell>
    <TableCell>{stripeLanguage(language.code) === language.code ? language.name : 'Inglés'}</TableCell>
    <TableCell className="min-w-32">{stores === undefined ? <span className="text-muted-foreground">…</span>
      : using.length === 0 ? <span className="text-muted-foreground">Ninguna</span>
        : <details><summary className="cursor-pointer">{using.length} {using.length === 1 ? 'tienda' : 'tiendas'}</summary><ul className="mt-2 space-y-1 text-xs leading-5 text-muted-foreground">{using.map(store => <li key={store._id}>{store.label ?? store.name}</li>)}</ul></details>}
    </TableCell>
  </TableRow>;
}

const EMPTY = { name: '', code: '', variant: '', address: 'informal', currency: '', notes: '' };

function AddLanguage() {
  const id = useId();
  const [form, setForm] = useState(EMPTY);
  const [prompt, setPrompt] = useState('');
  const [errors, setErrors] = useState({});
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  // Any change to the form withdraws the prompt: it would no longer say what the form says.
  const set = patch => { setForm(current => ({ ...current, ...patch })); setPrompt(''); setCopied(false); setCopyError(''); };
  function build(event) {
    event.preventDefault();
    const found = newLanguageErrors(form);
    setErrors(found); setCopied(false); setCopyError('');
    setPrompt(Object.keys(found).length ? '' : addLanguagePrompt(form));
  }
  async function copy() {
    try { await navigator.clipboard.writeText(prompt); setCopied(true); setCopyError(''); }
    catch { setCopyError('No se pudo copiar. Seleccioná el texto del prompt y copialo a mano.'); }
  }
  return <section className="landing-tool" aria-labelledby={`${id}-title`}>
    <h2 id={`${id}-title`}><Languages aria-hidden="true" />Agregar un idioma</h2>
    <p>Los idiomas viven en el código, uno por archivo. Completá estos datos y te armamos el prompt para pegar en Claude Code, en la carpeta del proyecto: crea el archivo del idioma, escribe sus textos, corre las pruebas y te cuenta qué conviene que revise un hablante nativo. Esta página no cambia nada hasta que ese trabajo se publique.</p>
    <form className="mt-6 grid gap-5 sm:grid-cols-2" onSubmit={build} noValidate>
      <Field label="Idioma" hint={errors.name && <span role="alert" className="text-destructive">{errors.name}</span>}>{ids => <Input {...ids} value={form.name} onChange={event => set({ name: event.target.value })} placeholder="Francés" maxLength={40} aria-invalid={Boolean(errors.name)} required />}</Field>
      <Field label="Código de dos letras" hint={errors.code ? <span role="alert" className="text-destructive">{errors.code}</span> : 'ISO 639-1: fr, it, de, nl…'}>{ids => <Input {...ids} value={form.code} onChange={event => set({ code: event.target.value })} placeholder="fr" maxLength={2} autoCapitalize="none" spellCheck={false} aria-invalid={Boolean(errors.code)} required />}</Field>
      <Field label="País o variante (opcional)" hint="Dónde se va a vender: define el vocabulario y los ejemplos.">{ids => <Input {...ids} value={form.variant} onChange={event => set({ variant: event.target.value })} placeholder="Francia" maxLength={80} />}</Field>
      <Field label="Trato al lector">{ids => <NativeSelect {...ids} value={form.address} onChange={event => set({ address: event.target.value })}>
        {Object.entries(ADDRESS_FORMS).map(([value, label]) => <option key={value} value={value}>{label[0].toUpperCase() + label.slice(1)}</option>)}
      </NativeSelect>}</Field>
      <Field label="Moneda (opcional)" hint="La que usarían sus tiendas. Si no está en la lista, escribila en las notas.">{ids => <NativeSelect {...ids} value={form.currency} onChange={event => set({ currency: event.target.value })}>
        <option value="">Que la proponga</option>{CURRENCIES.map(currency => <option key={currency.code} value={currency.code}>{currency.code} · {currency.name}</option>)}
      </NativeSelect>}</Field>
      <Field label="Notas (opcional)" hint="Términos que querés usar, cosas a evitar, otra moneda.">{ids => <Textarea {...ids} value={form.notes} onChange={event => set({ notes: event.target.value })} maxLength={600} rows={2} />}</Field>
      <div className="sm:col-span-2"><Button type="submit"><Languages aria-hidden="true" />Armar el prompt</Button></div>
    </form>
    {prompt && <div className="mt-6 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">Pegá esto en Claude Code</h3>
        <Button type="button" variant="outline" size="sm" onClick={copy}>{copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}<span aria-live="polite">{copied ? 'Copiado' : 'Copiar prompt'}</span></Button>
      </div>
      <Textarea readOnly value={prompt} aria-label="Prompt para agregar el idioma" className="h-72 font-mono text-xs leading-5" onFocus={event => event.target.select()} />
      <ErrorAlert>{copyError}</ErrorAlert>
    </div>}
  </section>;
}
