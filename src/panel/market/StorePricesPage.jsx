import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { ArrowLeft, Check, LoaderCircle } from 'lucide-react';
import { api } from '@/lib/api.js';
import { errorText, fromMinor, typedAmount } from '@/lib/format.js';
import { productsPath, storePath } from '@/lib/panel-routes.js';
import { storeProductName } from '../../../shared/product-copy.js';
import { Button } from '@/components/ui/button';
import AmountInput from '@/components/AmountInput.jsx';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState, ErrorAlert, Field, PageSkeleton } from '@/components/Field.jsx';
import { MarketLabel } from '../PanelContext.jsx';
import { BASE_CURRENCY } from '../../../shared/currencies.js';
import { PRODUCT_ROLES } from '../products/product-roles.js';

// The amounts each role asks for in a market. A bonus is free: its only amount is the value
// shown struck through.
const AMOUNTS = {
  main: { price: 'Precio', reference: 'Precio tachado (opcional)' },
  bonus: { reference: 'Valor de referencia (opcional)', note: 'Se incluyen sin costo. El valor es informativo y nunca se cobra.' },
  upsell: { price: 'Precio', reference: 'Precio tachado (opcional)', note: 'Un extra sin precio no se ofrece en este mercado.' },
  post_purchase: { price: 'Precio', reference: 'Precio tachado (opcional)', note: 'Sin precio, este mercado no muestra la oferta post-compra.' },
};

// The price table of one store: every product of its offer, in the base currency.
export default function StorePricesPage() {
  const { storeId } = useParams();
  const store = useQuery(api.stores.get, { id: storeId });
  const products = useQuery(api.products.list, store ? { offerId: store.offerId } : 'skip');
  const setPrices = useMutation(api.stores.setPrices);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!store || !products || form) return;
    setForm(Object.fromEntries(products.map(product => {
      const entry = store.prices.find(row => row.productId === product._id);
      return [product._id, { price: fromMinor(entry?.price, BASE_CURRENCY), reference: fromMinor(entry?.reference, BASE_CURRENCY) }];
    })));
  }, [store, products, form]);

  if (store === null) return <EmptyState title="Este mercado ya no está disponible" />;
  if (!store || !products || !form) return <PageSkeleton label="Cargando precios" />;
  if (products.length === 0) return <EmptyState title="La oferta todavía no tiene productos">
    <p>Cargá primero el producto principal de la oferta. Después volvé a ponerle precio en este mercado.</p>
    <Button asChild><Link to={productsPath(store.offerId)}>Productos de la oferta</Link></Button>
  </EmptyState>;

  const currency = BASE_CURRENCY;
  const set = (id, change) => { setSaved(false); setForm(current => ({ ...current, [id]: { ...current[id], ...change } })); };
  const input = (props, value, onChange) => <AmountInput {...props} currency={currency} value={value} onChange={onChange} disabled={busy} />;

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setError(''); setSaved(false);
    let prices;
    try {
      prices = products.flatMap(product => {
        const row = form[product._id] ?? {};
        const name = storeProductName(product, store.language);
        const amount = (text, label, min = 1) => typedAmount(text, currency, `${label} de «${name}»`, min);
        const price = AMOUNTS[product.role].price ? amount(row.price, 'Precio') : undefined;
        const reference = AMOUNTS[product.role].reference ? amount(row.reference, product.role === 'bonus' ? 'Valor' : 'Precio tachado', product.role === 'bonus' ? 0 : 1) : undefined;
        if (product.role === 'main' && price === undefined) throw new Error('Cargá el precio del producto principal.');
        return price === undefined && reference === undefined ? [] : [{ productId: product._id, ...(price !== undefined ? { price } : {}), ...(reference !== undefined ? { reference } : {}) }];
      });
    } catch (invalid) { setError(invalid.message); return; }
    setBusy(true);
    try { await setPrices({ id: storeId, prices }); setSaved(true); }
    catch (failure) { setError(errorText(failure, 'No se pudieron guardar los precios. Volvé a intentar.')); }
    finally { setBusy(false); }
  }

  return <form onSubmit={submit} className="mx-auto max-w-3xl space-y-6" aria-busy={busy}>
    <div className="space-y-3">
      <Button asChild variant="ghost" className="-ml-3"><Link to={storePath(storeId)}><ArrowLeft aria-hidden="true" />Inicio del mercado</Link></Button>
      <h1 className="text-3xl font-semibold tracking-tight">Precios</h1>
      <p className="text-sm leading-6 text-muted-foreground"><MarketLabel store={store} /> · Los productos son los de la oferta; acá definís cuánto cuesta cada uno en este mercado. Los cambios se aplican sin volver a publicar. <Link className="underline underline-offset-4" to={productsPath(store.offerId)}>Editar productos</Link></p>
    </div>
    {PRODUCT_ROLES.map(({ role, title }) => {
      const config = AMOUNTS[role];
      const items = products.filter(product => product.role === role);
      if (!items.length) return null;
      return <Card key={role}>
        <CardHeader><CardTitle>{title}</CardTitle>{config.note && <CardDescription>{config.note}</CardDescription>}</CardHeader>
        <CardContent className="space-y-5">{items.map(product => <fieldset key={product._id} className="grid gap-3 sm:grid-cols-[1.4fr_1fr_1fr] sm:items-end">
          <legend className="sr-only">{product.name}</legend>
          <p className="text-sm font-medium break-words sm:pb-3">{storeProductName(product, store.language)}</p>
          {config.price ? <Field label={`${config.price} (${currency})`}>{props => input(props, form[product._id]?.price, price => set(product._id, { price }))}</Field> : <span className="hidden sm:block" />}
          {config.reference ? <Field label={config.reference}>{props => input(props, form[product._id]?.reference, reference => set(product._id, { reference }))}</Field> : <span className="hidden sm:block" />}
        </fieldset>)}</CardContent>
      </Card>;
    })}
    <ErrorAlert>{error}</ErrorAlert>
    <div className="flex flex-wrap items-center gap-3">
      <Button type="submit" size="lg" disabled={busy}>{busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}{busy ? 'Guardando…' : 'Guardar precios'}</Button>
      <p className="text-sm text-muted-foreground" role="status">{saved && <span className="inline-flex items-center gap-2"><Check className="size-4" aria-hidden="true" />Precios guardados.</span>}</p>
    </div>
  </form>;
}
