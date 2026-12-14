import { storeProductName } from '../../../shared/product-copy.js';
import { Link } from 'react-router-dom';
import { ArrowUpRight } from 'lucide-react';
import { formatMoney } from '@/lib/format.js';
import { OFFER_SECTIONS, STORE_SECTIONS, offerSectionPath, productPath, storeSectionPath } from '@/lib/panel-routes.js';
import { BASE_CURRENCY } from '../../../shared/currencies.js';
import { PRODUCT_ROLES } from '../products/product-roles.js';

// What this store sells: the offer's products at this store's prices.
export default function MarketPricesSummary({ store, products }) {
  const prices = storeSectionPath(store._id, STORE_SECTIONS.prices);
  const name = id => storeProductName(products.find(product => product._id === id), store.language) || 'Producto no disponible';
  // What the store sells of each role. Bonuses are free; the post-purchase offer is set up in the offer.
  const sold = {
    main: { items: [{ productId: store.offer.mainProductId, price: store.offer.price }] },
    bonus: { items: store.offer.bonuses, free: true },
    upsell: { items: [...store.offer.upsells].sort((a, b) => a.displayOrder - b.displayOrder) },
    post_purchase: { items: store.postPurchase.enabled ? [store.postPurchase] : [], to: offerSectionPath(store.offerId, OFFER_SECTIONS.postPurchase) },
  };
  return <section className="dashboard-card p-5 sm:p-7" aria-label="Oferta asociada a este mercado">
    <h2 className="text-lg font-semibold">Oferta de este mercado</h2>
    <p className="mt-2 text-sm leading-6 text-muted-foreground">El checkout usa estos precios y permite sumar extras; la oferta post-compra aparece después del pago.</p>
    <div className="mt-5 grid gap-4 sm:grid-cols-2">{PRODUCT_ROLES.map(({ role, title, icon: Icon, marketEmpty }) => {
      const { items, free, to = prices } = sold[role];
      return <div key={role} className="min-w-0 rounded-xl border p-4">
        <Link to={to} className="flex min-h-10 items-center gap-2 text-sm font-semibold hover:text-primary"><Icon className="size-4 shrink-0 text-primary" aria-hidden="true" /><span className="flex-1">{title}</span><ArrowUpRight className="size-4 shrink-0" aria-hidden="true" /></Link>
        {items.length ? <ul className="mt-2 divide-y">{items.map(item => <li key={item.productId} className="flex flex-wrap items-baseline justify-between gap-2 py-3 text-sm"><Link className="min-w-0 break-words underline decoration-border underline-offset-4 hover:text-primary" to={productPath(store.offerId, item.productId)}>{name(item.productId)}</Link><span className="shrink-0 font-medium">{free ? 'Gratis' : formatMoney(item.price, BASE_CURRENCY)}</span></li>)}</ul> : <p className="py-3 text-sm text-muted-foreground">{marketEmpty}</p>}
      </div>;
    })}</div>
    <p className="mt-4 text-xs leading-6 text-muted-foreground">Los productos son los de la oferta; los precios, los de este mercado. Sus cambios se aplican sin volver a publicar nada. Las compras anteriores conservan sus importes.</p>
  </section>;
}
