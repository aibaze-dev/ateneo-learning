import { createContext, useContext } from 'react';
import { Link } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/Field.jsx';
import { STORE_SECTIONS, productsPath, storeSectionPath } from '@/lib/panel-routes.js';
import { findLanguage } from '../../shared/languages.js';

export const PanelContext = createContext({ store: null, offer: null });
export const usePanelContext = () => useContext(PanelContext);

// A store of an offer, as every list names it: its language.
export function MarketLabel({ store }) {
  const language = findLanguage(store.language);
  return <span className="inline-flex items-center gap-2"><span aria-hidden="true">{language?.flag ?? '🏳️'}</span><span>{language?.name ?? store.language}</span></span>;
}

// The screens that preview a store need what it sells. Until the offer has a main product and
// this store a price for it, they send the seller to complete that first.
export function StoreNotReady({ store }) {
  return <EmptyState title="Este mercado todavía no tiene qué vender">
    <p>Cargá el producto principal de la oferta y su precio en este mercado para armar su quiz y su landing.</p>
    <div className="flex flex-wrap justify-center gap-2">
      <Button asChild><Link to={productsPath(store.offerId)}>Productos de la oferta</Link></Button>
      <Button asChild variant="outline"><Link to={storeSectionPath(store._id, STORE_SECTIONS.prices)}>Precios de este mercado</Link></Button>
    </div>
  </EmptyState>;
}
