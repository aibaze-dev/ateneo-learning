import { sentSubdomain, typedSubdomain } from '../../../shared/subdomain.js';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { ArrowLeft, Check, CircleDashed, LoaderCircle } from 'lucide-react';
import { api } from '@/lib/api.js';
import { errorText } from '@/lib/format.js';
import { STORE_SECTIONS, offerPath, offersPath, productsPath, storePath, storeSectionPath } from '@/lib/panel-routes.js';
import { stripeLanguage } from '../../../shared/languages.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { EmptyState, ErrorAlert, Field, PageSkeleton } from '@/components/Field.jsx';
import { MarketLabel } from '../PanelContext.jsx';
import MarketCampaigns from '../analytics/MarketCampaigns.jsx';

// A store's own settings: its address, whether it sells and which Meta campaigns are its own.
// Its language is the market it was opened for; the name, the products and the pixel belong to
// the offer. The campaigns are saved as they are chosen, so they sit outside the form.
export default function StoreSettingsPage() {
  const { storeId } = useParams();
  const navigate = useNavigate();
  const store = useQuery(api.stores.get, { id: storeId });
  const adStatus = useQuery(api.adSpend.status, { storeId });
  const setSubdomain = useMutation(api.stores.setSubdomain);
  const setStatus = useMutation(api.stores.setStatus);
  const remove = useMutation(api.stores.remove);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  useEffect(() => { if (store && !form) setForm({ subdomain: store.subdomain ?? '', status: store.status }); }, [store, form]);
  if (store === null) return <EmptyState title="Este mercado ya no existe"><Button asChild variant="outline"><Link to={offersPath}>Ver ofertas</Link></Button></EmptyState>;
  if (!store || !form) return <PageSkeleton label="Cargando mercado" />;
  const set = change => { setSaved(false); setForm(current => ({ ...current, ...change })); };

  async function submit(event) {
    event.preventDefault();
    if (busy) return;
    setBusy(true); setError(''); setSaved(false);
    try {
      const subdomain = sentSubdomain(form.subdomain);
      // The address is validated first, so a taken or invalid one stops the whole save.
      if (subdomain && subdomain !== (store.subdomain ?? '')) await setSubdomain({ id: storeId, subdomain });
      if (form.status !== store.status) await setStatus({ id: storeId, status: form.status });
      // An emptied address keeps the saved one: show what was saved.
      setForm(current => ({ ...current, subdomain: subdomain || (store.subdomain ?? '') }));
      setSaved(true);
    } catch (failure) { setError(errorText(failure, 'No se pudo guardar el mercado. Volvé a intentar.')); }
    finally { setBusy(false); }
  }
  async function removeStore() {
    if (busy || !window.confirm('¿Eliminar este mercado? Se borran su dirección, sus precios, su quiz y su landing custom. Los productos y el checkout son de la oferta y quedan. No se puede deshacer.')) return;
    setBusy(true); setError('');
    try { await remove({ id: storeId }); navigate(offerPath(store.offerId)); }
    catch (failure) { setError(errorText(failure, 'No se pudo eliminar el mercado.')); setBusy(false); }
  }

  return <div className="mx-auto max-w-3xl space-y-6"><form onSubmit={submit} className="space-y-6" aria-busy={busy}>
    <div className="space-y-3">
      <Button asChild variant="ghost" className="-ml-3"><Link to={storePath(storeId)}><ArrowLeft aria-hidden="true" />Inicio del mercado</Link></Button>
      <h1 className="text-3xl font-semibold tracking-tight">Configuración del mercado</h1>
    </div>
    <Card>
      <CardHeader><CardTitle>Mercado</CardTitle><CardDescription>Este mercado vende la oferta <Link className="underline underline-offset-4" to={offerPath(store.offerId)}>{store.name}</Link> en un idioma. Para venderla en otro, abrí otro mercado desde la oferta.</CardDescription></CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p className="font-medium"><MarketLabel store={store} /></p>
        {stripeLanguage(store.language) !== store.language && <p className="text-muted-foreground">Los campos de Stripe se muestran en inglés. El resto del checkout sigue el idioma del mercado.</p>}
      </CardContent>
    </Card>
    <Card>
      <CardHeader><CardTitle>Dirección y estado</CardTitle><CardDescription>El mercado nace activo y empieza a vender solo cuando no le falta nada: su producto principal con precio, sus archivos, su dirección y la landing o el quiz publicados (o el checkout abierto por separado). Pasalo a borrador para sacarlo del aire.</CardDescription></CardHeader>
      <CardContent className="grid gap-5 sm:grid-cols-2">
        <Field label="Subdominio" hint="Letras sin acentos, números y guiones: el espacio escribe un guion y los acentos se quitan solos. Es la dirección pública del mercado; guardar un cambio lo aplica de inmediato." className="sm:col-span-2">{props => <Input {...props} value={form.subdomain} onChange={event => set({ subdomain: typedSubdomain(event.target.value) })} maxLength={63} autoCapitalize="none" spellCheck={false} disabled={busy} />}</Field>
        <Field label="Estado">{props => <NativeSelect {...props} value={form.status} onChange={event => set({ status: event.target.value })} disabled={busy}>
          <option value="draft">Borrador</option><option value="active">Activo</option>
        </NativeSelect>}</Field>
        {store.problems.length > 0 && <div className="space-y-2 sm:col-span-2">
          <p className="text-sm font-medium">Para empezar a vender le falta:</p>
          <ul className="space-y-1 text-sm text-muted-foreground">{store.problems.map(problem => <li key={problem} className="flex items-start gap-2"><CircleDashed className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{problem}</li>)}</ul>
          <p className="text-sm"><Link className="underline underline-offset-4" to={storeSectionPath(storeId, STORE_SECTIONS.prices)}>Precios de este mercado</Link> · <Link className="underline underline-offset-4" to={productsPath(store.offerId)}>Productos de la oferta</Link></p>
        </div>}
      </CardContent>
    </Card>
    <ErrorAlert>{error}</ErrorAlert>
    <div className="flex flex-wrap items-center gap-3">
      <Button type="submit" size="lg" disabled={busy}>{busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}{busy ? 'Guardando…' : 'Guardar cambios'}</Button>
      <p className="flex-1 text-sm text-muted-foreground" role="status">{saved && <span className="inline-flex items-center gap-2"><Check className="size-4" aria-hidden="true" />Cambios guardados.</span>}</p>
      <Button type="button" variant="ghost" className="text-destructive" disabled={busy} onClick={removeStore}>Eliminar mercado</Button>
    </div>
  </form>
    <MarketCampaigns store={store} status={adStatus} expanded />
  </div>;
}
