import { createContext, useContext } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/Field.jsx';
import { productsPath, storePath } from '@/lib/panel-routes.js';
import { findLanguage } from '../../shared/languages.js';

export const StoreWorkspaceContext = createContext({ store: null, offer: null, basePath: '/panel' });
export const useStoreWorkspace = () => useContext(StoreWorkspaceContext);

// A store of an offer, as every list names it: its language.
export function MarketLabel({ store }) {
  const language = findLanguage(store.language);
  return <span className="inline-flex items-center gap-2"><span aria-hidden="true">{language?.flag ?? '🏳️'}</span><span>{language?.name ?? store.language}</span></span>;
}

// The screens that preview a store need what it sells. Until the offer has a main product and
// this store a price for it, they send the seller to complete that first.
export function StoreNotReady({ store }) {
  return <EmptyState title="Esta tienda todavía no tiene qué vender">
    <p>Cargá el producto principal de la oferta y su precio en esta tienda para armar su quiz y su landing.</p>
    <div className="flex flex-wrap justify-center gap-2">
      <Button asChild><Link to={productsPath(store.offerId)}>Productos de la oferta</Link></Button>
      <Button asChild variant="outline"><Link to={`${storePath(store._id)}/precios`}>Precios de esta tienda</Link></Button>
    </div>
  </EmptyState>;
}
