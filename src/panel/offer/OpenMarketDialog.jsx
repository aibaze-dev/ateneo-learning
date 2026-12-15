import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAction, useConvex, useMutation, useQuery } from 'convex/react';
import { CircleAlert, CircleCheck, LoaderCircle } from 'lucide-react';
import { api } from '@/lib/api.js';
import { amountHint, errorText, fromMinor, typedAmount } from '@/lib/format.js';
import { offerLanguagesPath, productsPath, storePath } from '@/lib/panel-routes.js';
import { languageLabel } from '../../../shared/languages.js';
import { BASE_CURRENCY } from '../../../shared/currencies.js';
import { quizCopyNote } from '../quiz/quiz-copy-note.js';
import AmountInput from '@/components/AmountInput.jsx';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { ErrorAlert, Field } from '@/components/Field.jsx';
import { MarketLabel } from '../PanelContext.jsx';

// What is happening to the texts of the offer in the language of the market just opened.
// `state`: 'running', 'done', 'failed', or 'known' for a language the offer already sells in.
// `quiz`: what happened with the market's own quiz, said once the translation is done.
function TranslationStatus({ state, language, error, offerId, onRetry, quiz = '' }) {
  const name = languageLabel(language);
  const box = 'flex items-start gap-3 rounded-lg border p-4 text-sm leading-6';
  if (state === 'running') return <div className={box} role="status">
    <LoaderCircle className="mt-0.5 size-5 shrink-0 animate-spin text-primary" aria-hidden="true" />
    <p><strong className="font-semibold">Traduciendo a {name}…</strong> El checkout y los productos de la oferta se están traduciendo. Si el mercado original tiene quiz, también se copia traducido a este. Puede tardar uno o dos minutos: mientras tanto, completá lo de abajo.</p>
  </div>;
  if (state === 'failed') return <div className={`${box} border-destructive/40`} role="alert">
    <CircleAlert className="mt-0.5 size-5 shrink-0 text-destructive" aria-hidden="true" />
    <div className="space-y-3">
      <p><strong className="font-semibold">No se pudo traducir a {name}.</strong> {error} El mercado quedó creado. La venta espera la traducción del producto principal y de sus bonos.</p>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="button" size="sm" variant="outline" onClick={onRetry}>Reintentar la traducción</Button>
        <Link className="underline underline-offset-4" to={offerLanguagesPath(offerId, language)}>Traducir después en Idiomas</Link>
      </div>
    </div>
  </div>;
  return <div className={box} role="status">
    <CircleCheck className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
    {state === 'known'
      ? <p><strong className="font-semibold">Nada que traducir.</strong> La oferta ya está en {name}: este mercado usa los mismos textos y archivos. Solo le falta su precio.</p>
      : <p><strong className="font-semibold">Traducción lista.</strong> El checkout y los productos ya están en {name}: podés revisarlos en <Link className="underline underline-offset-4" to={offerLanguagesPath(offerId, language)}>Idiomas</Link>. {quiz}</p>}
  </div>;
}

// A store's price table with the main product's entry replaced. stores.setPrices takes the whole
// table, so the prices a market was opened with for its other products are sent back as they are.
export function withMainPrice(prices, productId, { price, reference }) {
  return [{ productId, price, ...(reference !== undefined ? { reference } : {}) }, ...prices.filter(entry => entry.productId !== productId)];
}

// Right after a market is opened. It tells the seller the offer is being translated into the
// market's language and, in the meantime, asks for what only they can give it: the price of the
// main product and, in a language new to the offer, how that product is named and described
// there. `market`: { storeId, language, known }; `known` is a language
// the offer already sold in, where nothing is translated and the texts are already written.
// A market opened after the first one starts with that one's price table (stores.create): the
// price shown is the copied one, to confirm or change, and the rest of the table is kept.
export default function OpenMarketDialog({ offer, market, products, onClose }) {
  const navigate = useNavigate();
  const convex = useConvex();
  const translate = useAction(api.translations.translatePending);
  const copyQuiz = useAction(api.quizzes.createFromOriginal);
  const [quizNote, setQuizNote] = useState('');
  const setPrices = useMutation(api.stores.setPrices);
  const setTexts = useMutation(api.products.setTexts);
  const [translation, setTranslation] = useState(market.known ? 'known' : 'running');
  const [translationError, setTranslationError] = useState('');
  const store = useQuery(api.stores.get, { id: market.storeId });
  // The price table the market was opened with, as first read: what came from the original
  // market. Saving here changes the store's table, not what this dialog says was copied.
  const [inherited, setInherited] = useState(null);
  if (store && !inherited) setInherited(store.prices);
  // Only what the seller typed: an amount they did not touch is the one the market was opened with.
  const [amounts, setAmounts] = useState({});
  // Only what the seller typed: a field they did not touch shows what the translation wrote.
  const [typed, setTyped] = useState({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const { storeId, language } = market;
  const currency = BASE_CURRENCY;
  const main = products.find(product => product.role === 'main');
  const name = languageLabel(language);
  const saved = main?.texts?.[language] ?? {};
  const text = field => typed[field] ?? saved[field] ?? '';
  const translating = translation === 'running';
  const locked = translating || busy;
  const copied = inherited?.find(entry => entry.productId === main?._id);
  const amount = field => amounts[field] ?? fromMinor(copied?.[field], currency);
  const hasInherited = Boolean(inherited?.length);

  async function runTranslation() {
    setTranslation('running'); setTranslationError('');
    try {
      await translate({ offerId: offer._id, language });
      // The market's own quiz: the original market's, translated. A retry never replaces one it
      // already made, and a copy that fails does not undo the translation of the offer.
      try {
        const quiz = await copyQuiz({ storeId: market.storeId });
        if (quiz.created) setQuizNote(`${quizCopyNote(quiz)} Es de este mercado y se edita en Landings.`);
      } catch { setQuizNote('No se pudo copiar el quiz del mercado original: podés crearlo después desde Landings, en el quiz de este mercado.'); }
      const status = await convex.query(api.translations.status, { offerId: offer._id });
      if (status?.languages.some(row => row.language === language && row.pendingProducts)) {
        setTranslationError('Quedaron fichas pendientes.');
        setTranslation('failed');
      } else setTranslation('done');
    }
    catch (failure) { setTranslationError(errorText(failure, '')); setTranslation('failed'); }
  }
  // Once per market: the effect runs twice in development, the translation must not.
  const started = useRef(false);
  useEffect(() => {
    if (market.known || started.current) return;
    started.current = true;
    runTranslation();
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (locked) return;
    setError('');
    if (!main) { navigate(storePath(storeId)); return; }
    // The table to save is the store's own: not read yet, or the store is gone.
    if (!store) return;
    let prices;
    try {
      const price = typedAmount(amount('price'), currency, 'Precio');
      if (price === undefined) throw new Error('Cargá el precio del producto principal.');
      const reference = typedAmount(amount('reference'), currency, 'Precio tachado');
      prices = withMainPrice(store.prices, main._id, { price, reference });
    } catch (invalid) { setError(invalid.message); return; }
    setBusy(true);
    try {
      await setPrices({ id: storeId, prices });
      const rewritten = ['name', 'description'].some(field => typed[field] !== undefined && typed[field].trim() !== (saved[field] ?? ''));
      if (!market.known && rewritten) await setTexts({ id: main._id, language, name: text('name'), description: text('description') });
      navigate(storePath(storeId));
    } catch (failure) {
      setError(errorText(failure, 'No se pudo guardar. Volvé a intentar.'));
      setBusy(false);
    }
  }

  const pendingHint = translating ? 'Se completa solo cuando termina la traducción. Si lo escribís vos, queda tu texto.' : 'Lo que escribas acá queda como lo dejaste y no se vuelve a traducir.';
  return <Dialog open onOpenChange={open => { if (!open && !locked) onClose(); }}>
    <DialogContent className="max-w-xl" closeLabel="Cerrar y completar después" onInteractOutside={event => event.preventDefault()} onEscapeKeyDown={event => { if (locked) event.preventDefault(); }}>
      <div className="space-y-2 pr-8">
        <DialogTitle>Mercado abierto</DialogTitle>
        <DialogDescription><span className="font-medium text-foreground"><MarketLabel store={market} /></span> · Ya está creado{hasInherited ? ', con los precios y el checkout del mercado original. Revisá lo de abajo para empezar a vender.' : '. Completá lo que le falta para empezar a vender.'}</DialogDescription>
      </div>
      <TranslationStatus state={translation} language={language} error={translationError} offerId={offer._id} onRetry={runTranslation} quiz={quizNote} />
      <form onSubmit={submit} className="space-y-5" aria-busy={busy}>
        {main ? <fieldset className="space-y-4" disabled={busy}>
          <legend className="text-base font-semibold">Producto principal</legend>
          <p className="text-sm break-words text-muted-foreground">{main.name}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={`Precio (${currency})`} hint={copied?.price ? `El del mercado original: cambialo si acá cobrás otro. ${amountHint(currency)}` : amountHint(currency)}>{props => <AmountInput {...props} currency={currency} value={amount('price')} onChange={price => setAmounts(current => ({ ...current, price }))} required />}</Field>
            <Field label="Precio tachado (opcional)" hint="Se muestra tachado junto al precio. Tiene que ser mayor.">{props => <AmountInput {...props} currency={currency} value={amount('reference')} onChange={reference => setAmounts(current => ({ ...current, reference }))} />}</Field>
          </div>
          {!market.known && <>
            <Field label={`Nombre en ${name}`} hint={pendingHint}>{props => <Input {...props} value={text('name')} placeholder={main.name} onChange={event => setTyped(current => ({ ...current, name: event.target.value }))} maxLength={120} />}</Field>
            <Field label={`Descripción en ${name}`} hint="Es lo que lee el comprador en el checkout y la post-compra de este mercado.">{props => <Textarea {...props} value={text('description')} placeholder={main.description} onChange={event => setTyped(current => ({ ...current, description: event.target.value }))} maxLength={2000} />}</Field>
          </>}
          {products.length > 1 && <p className="text-xs leading-5 text-muted-foreground">{hasInherited
            ? 'Los precios de los bonos, los extras y la post-compra también vienen del mercado original, así que el checkout ofrece lo mismo. Se cambian en Precios del mercado.'
            : 'Los precios de los bonos, los extras y la post-compra se cargan después, en Precios del mercado.'}</p>}
          {!market.known && <p className="text-xs leading-5 text-muted-foreground">La portada de cada producto en {name} y el archivo de cada e-book se suben después, en Productos. Sin portada propia se muestra la original.</p>}
        </fieldset> : <p className="text-sm leading-6 text-muted-foreground">La oferta todavía no tiene producto principal. <Link className="underline underline-offset-4" to={productsPath(offer._id)}>Cargalo en Productos</Link> y después ponele precio en este mercado.</p>}
        <ErrorAlert>{error}</ErrorAlert>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={locked || (Boolean(main) && !store)}>{busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}{busy ? 'Guardando…' : main ? 'Guardar y entrar al mercado' : 'Entrar al mercado'}</Button>
          <Button type="button" variant="ghost" disabled={locked} onClick={onClose}>Completar después</Button>
          {translating && <p className="basis-full text-xs leading-5 text-muted-foreground">Vas a poder guardar cuando termine la traducción. No cierres esta ventana.</p>}
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}
