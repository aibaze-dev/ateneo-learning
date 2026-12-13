import { Link } from 'react-router-dom';
import { useQuery } from 'convex/react';
import { ChevronRight, Plus, Store } from 'lucide-react';
import { api } from '@/lib/api.js';
import { offerPath, offersPath, storePath } from '@/lib/panel-routes.js';
import { formatMoney } from '@/lib/format.js';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { EmptyState, PageSkeleton } from '@/components/Field.jsx';
import { MarketLabel } from './StoreWorkspace.jsx';
import { BASE_CURRENCY } from '../../shared/currencies.js';

export default function OffersPage() {
  const offers = useQuery(api.offers.list, {});
  if (offers === undefined) return <PageSkeleton label="Cargando ofertas" />;
  return <section className="mx-auto max-w-5xl space-y-6" aria-labelledby="offers-title">
    <div className="flex flex-wrap items-end justify-between gap-4">
      <div>
        <h1 id="offers-title" className="text-3xl font-semibold tracking-tight">Ofertas</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">Cada oferta se arma una vez (productos y checkout) y se vende en una tienda por mercado, que es un idioma, con su quiz, su landing, sus precios y su dirección.</p>
      </div>
      <Button asChild><Link to={`${offersPath}/nueva`}><Plus aria-hidden="true" />Nueva oferta</Link></Button>
    </div>
    {offers.length === 0 ? <EmptyState title="Todavía no hay ofertas">
      <p>Creá la primera: después le cargás sus productos y abrís una tienda en cada mercado.</p>
      <Button asChild><Link to={`${offersPath}/nueva`}><Plus aria-hidden="true" />Nueva oferta</Link></Button>
    </EmptyState> : <ul className="space-y-4">{offers.map(offer => <li key={offer._id} className="dashboard-card p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold break-words">{offer.name}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{offer.mainProductName || 'Sin producto principal'} · {offer.products} {offer.products === 1 ? 'producto' : 'productos'}</p>
        </div>
        <Button asChild><Link to={offerPath(offer._id)}>Entrar<span className="sr-only"> a {offer.name}</span><ChevronRight aria-hidden="true" /></Link></Button>
      </div>
      {offer.stores.length === 0
        ? <p className="mt-4 flex items-center gap-2 text-sm text-muted-foreground"><Store className="size-4" aria-hidden="true" />Sin tiendas abiertas.</p>
        : <ul className="mt-4 divide-y border-t">{offer.stores.map(store => <li key={store._id}>
          <Link to={storePath(store._id)} className="flex min-h-12 flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2 text-sm hover:text-primary">
            <span className="font-medium"><MarketLabel store={store} /></span>
            <span className="flex flex-wrap items-center gap-3 text-muted-foreground">
              <span>{store.price ? formatMoney(store.price, BASE_CURRENCY) : 'Sin precio'}</span>
              <span>{store.subdomain || 'Sin dirección'}</span>
              <Badge variant={store.status === 'active' ? 'secondary' : 'outline'}>{store.status === 'active' ? 'Activa' : 'Borrador'}</Badge>
            </span>
          </Link>
        </li>)}</ul>}
    </li>)}</ul>}
  </section>;
}
