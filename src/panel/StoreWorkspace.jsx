import { createContext, useContext } from 'react';
import { Link } from 'react-router-dom';
import { useAction, useConvex } from 'convex/react';
import { api } from '@/lib/api.js';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/Field.jsx';
import { offerPath, productsPath, storePath } from '@/lib/panel-routes.js';
import { findLanguage } from '../../shared/languages.js';

export const StoreWorkspaceContext = createContext({ store: null, offer: null, basePath: '/panel' });
export const useStoreWorkspace = () => useContext(StoreWorkspaceContext);

// A store of an offer, as every list names it: its language.
export function MarketLabel({ store }) {
  const language = findLanguage(store.language);
  return <span className="inline-flex items-center gap-2"><span aria-hidden="true">{language?.flag ?? '🏳️'}</span><span>{language?.name ?? store.language}</span></span>;
}

// The store the offer is written in: its landing and quiz are edited there, and the
// stores in other languages show them translated.
export const sourceStoreOf = offer => offer?.stores.find(store => store.language === offer.sourceLanguage) ?? null;

// The screens that preview a store need what it sells. Until the offer has a main product and
// this store a price for it, they send the seller to complete that first.
export function StoreNotReady({ store }) {
  return <EmptyState title="Esta tienda todavía no tiene qué vender">
    <p>Cargá el producto principal de la oferta y su precio en esta tienda para armar su landing y su quiz.</p>
    <div className="flex flex-wrap justify-center gap-2">
      <Button asChild><Link to={productsPath(store.offerId)}>Productos de la oferta</Link></Button>
      <Button asChild variant="outline"><Link to={`${storePath(store._id)}/precios`}>Precios de esta tienda</Link></Button>
    </div>
  </EmptyState>;
}

// A store in another language than the offer's does not edit the landing or the quiz: it shows them translated. `section` is the editor to open in the original store.
export function EditedInOriginal({ store, offer, section }) {
  const original = sourceStoreOf(offer);
  const language = findLanguage(offer?.sourceLanguage)?.name.toLowerCase() ?? 'el idioma original';
  const own = findLanguage(store.language)?.name.toLowerCase() ?? 'su idioma';
  return <EmptyState title={`Esto se edita en ${language}`}>
    <p>La landing y el quiz se escriben una sola vez, en {language}. Esta tienda los muestra traducidos a {own}: lo que cambies en el original se traduce solo al publicar.</p>
    <div className="flex flex-wrap justify-center gap-2">
      {original && <Button asChild><Link to={`${storePath(original._id)}/${section}`}>Editar el original</Link></Button>}
      <Button asChild variant="outline"><Link to={`${offerPath(store.offerId)}/idiomas?idioma=${store.language}`}>Revisar la traducción</Link></Button>
      <Button asChild variant="outline"><a href={`${storePath(store._id)}/vista-previa`} target="_blank" rel="noreferrer">Vista previa en {own}</a></Button>
    </div>
  </EmptyState>;
}

// Before the original goes live, every other language of the offer gets what is new in it
// translated. A language that could not be translated does not stop the publication: it stays
// pending in Idiomas, and the returned note (empty when all went well) tells the seller so.
export function useTranslatePending(offerId) {
  const convex = useConvex();
  const translate = useAction(api.translations.translatePending);
  return async (checkoutOnly = false) => {
    if (!offerId) return '';
    const status = await convex.query(api.translations.status, { offerId });
    const failed = [];
    for (const row of status?.languages ?? []) {
      if (!row.pending) continue;
      try { await translate({ offerId, language: row.language, checkoutOnly }); } catch { failed.push(row.language); }
    }
    if (!failed.length) return '';
    const names = failed.map(code => findLanguage(code)?.name.toLowerCase() ?? code).join(', ');
    return `No se pudo traducir a ${names}: revisá los pendientes en Idiomas.`;
  };
}
