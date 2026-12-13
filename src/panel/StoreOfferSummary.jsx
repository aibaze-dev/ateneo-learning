import { storeProductName } from '../../shared/product-copy.js';
import { Link } from 'react-router-dom';
import { ArrowUpRight, BookOpen, Gift, Sparkles, Tag } from 'lucide-react';
import { formatMoney } from '@/lib/format.js';
import { offerPath, productsPath, storePath } from '@/lib/panel-routes.js';

// What this store sells: the offer's products at this store's prices.
export default function StoreOfferSummary({ store, products, openInNewTab = false }) {
  const base = storePath(store._id);
  const linkProps = openInNewTab ? { target: '_blank', rel: 'noreferrer' } : {};
  const name = id => storeProductName(products.find(product => product._id === id), store.language) || 'Producto no disponible';
  const sections = [
    { title: 'Producto principal', icon: BookOpen, items: [{ productId: store.offer.mainProductId, price: store.offer.price }] },
    { title: 'Bonos gratis', icon: Gift, items: store.offer.bonuses, free: true, empty: 'Sin bonos incluidos.' },
    { title: 'Upsells en checkout', icon: Tag, items: [...store.offer.upsells].sort((a, b) => a.displayOrder - b.displayOrder), empty: 'Sin extras opcionales.' },
    { title: 'Oferta post-compra', to: `${offerPath(store.offerId)}/post-compra`, icon: Sparkles, items: store.postPurchase.enabled ? [store.postPurchase] : [], empty: 'Oferta desactivada.' },
  ];
  return <section className="dashboard-card p-5 sm:p-7" aria-label="Oferta asociada a esta tienda">
    <h2 className="text-lg font-semibold">Oferta de esta tienda</h2>
    <p className="mt-2 text-sm leading-6 text-muted-foreground">La landing presenta el producto y los bonos. El checkout usa estos precios y permite sumar upsells; la oferta post-compra aparece después del pago.</p>
    <div className="mt-5 grid gap-4 sm:grid-cols-2">{sections.map(({ title, to = `${base}/precios`, icon: Icon, items, free, empty }) => <div key={title} className="min-w-0 rounded-xl border p-4">
      <Link {...linkProps} to={to} className="flex min-h-10 items-center gap-2 text-sm font-semibold hover:text-primary"><Icon className="size-4 shrink-0 text-primary" aria-hidden="true" /><span className="flex-1">{title}</span><ArrowUpRight className="size-4 shrink-0" aria-hidden="true" /></Link>
      {items.length ? <ul className="mt-2 divide-y">{items.map(item => <li key={item.productId} className="flex flex-wrap items-baseline justify-between gap-2 py-3 text-sm"><Link {...linkProps} className="min-w-0 break-words underline decoration-border underline-offset-4 hover:text-primary" to={`${productsPath(store.offerId)}/${item.productId}`}>{name(item.productId)}</Link><span className="shrink-0 font-medium">{free ? 'Gratis' : formatMoney(item.price, store.currency)}</span></li>)}</ul> : <p className="py-3 text-sm text-muted-foreground">{empty}</p>}
    </div>)}</div>
    <p className="mt-4 text-xs leading-6 text-muted-foreground">Los productos son los de la oferta; los precios, los de esta tienda. Sus cambios se aplican sin volver a publicar la landing. Las compras anteriores conservan sus importes.</p>
  </section>;
}
