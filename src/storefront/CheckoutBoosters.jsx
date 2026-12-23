import { useState } from 'react';
import { BookOpen, Download, Gift, LockKeyhole, ShieldCheck, Fingerprint } from 'lucide-react';
import { checkoutText } from '../../shared/checkout-copy.js';
import { priceComparison, productDiscount } from './offer-totals.js';

export function ProductCover({ product, className }) {
  const [broken, setBroken] = useState(null);
  if (product.coverUrl && product.coverUrl !== broken) {
    return <img src={product.coverUrl} alt="" className={`checkout-thumb ${className}`} onError={() => setBroken(product.coverUrl)} />;
  }
  return <span className={`checkout-thumb ${className}`} aria-hidden="true"><BookOpen /></span>;
}

export function DiscountBadge({ copy, total, reference }) {
  const percent = productDiscount(total, reference);
  return percent > 0 ? <span className="checkout-discount">{checkoutText(copy, 'discount', { porcentaje: percent })}</span> : null;
}

export function CheckoutProductHeader({ product, bonuses, money, copy }) {
  const { savings } = priceComparison(product, money.amount);
  return <section className="checkout-product-header" aria-labelledby="checkout-product">
    <div className="flex items-center gap-3.5">
      <ProductCover product={product} className="checkout-product-cover" />
      <div className="min-w-0">
        <h2 id="checkout-product" className="text-base leading-tight font-extrabold sm:text-xl">{product.name}</h2>
        {bonuses > 0 && <p className="mt-1 flex items-center gap-1.5 text-sm font-bold text-primary">
          <Gift className="size-4 shrink-0" aria-hidden="true" />{checkoutText(copy, bonuses === 1 ? 'oneBonus' : 'manyBonuses', { cantidad: bonuses })}
        </p>}
        <p className="checkout-product-price">
          <strong>{money.named(product.price)}</strong>
          {savings > 0 && <del>{money(product.compareAtPrice)}</del>}
        </p>
      </div>
    </div>
    <div className="checkout-product-terms">
      <p><ShieldCheck aria-hidden="true" />{copy.lifetimeGuarantee}</p>
      <p>{copy.exitSinglePayment} · {copy.confirmedAccess}</p>
    </div>
  </section>;
}

export function CheckoutTrustGrid({ copy }) {
  const seals = [
    [LockKeyhole, copy.secure],
    [Fingerprint, copy.dataProtected],
    [ShieldCheck, copy.lifetimeGuarantee],
    [Download, copy.downloadLabel],
  ];
  return <div className="checkout-reassurance">
    <p className="text-center text-sm font-bold">{copy.singlePayment}</p>
    <div className="flex items-start gap-3">
      <ShieldCheck className="checkout-positive size-6 shrink-0" aria-hidden="true" />
      <div>
        <p className="font-extrabold">{copy.lifetimeGuarantee}</p>
        <p className="mt-1 text-sm">{copy.refundHelp}</p>
      </div>
    </div>
    <ul className="checkout-trust-grid">
      {seals.map(([Icon, label]) => <li key={label}><span aria-hidden="true"><Icon /></span>{label}</li>)}
    </ul>
  </div>;
}

export function StepNumber({ value }) {
  return <span className="checkout-step-number" aria-hidden="true">{value}</span>;
}
