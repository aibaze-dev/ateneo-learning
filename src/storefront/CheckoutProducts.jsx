import { useRef, useState } from 'react';
import { ChevronDown, Minus, Plus, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { checkoutText } from '../../shared/checkout-copy.js';
import { checkoutTotals, productTotals, priceComparison, productDiscount } from './offer-totals.js';
import { DiscountBadge, ProductCover } from './CheckoutBoosters.jsx';
import { CheckoutClock } from './CheckoutSignals.jsx';

function Prices({ product, money, copy, extra = false, corner = false }) {
  const comparison = priceComparison(product, money.amount);
  return <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
    {comparison.savings > 0 && <del className="text-muted-foreground">{money(product.compareAtPrice)}</del>}
    <strong className="checkout-positive font-extrabold">{extra && '+ '}{money(product.price)}</strong>
    {!corner && <DiscountBadge copy={copy} {...comparison} />}
  </p>;
}

// A row with an empty box to tick, not a filled button: it must not read as the pay button below it.
function ExtraBundle({ items, money, copy, disabled, onAdd }) {
  const { total, reference } = productTotals(items, money.amount);
  const percent = productDiscount(total, reference);
  const action = items.length === 2 ? copy.addBoth : checkoutText(copy, 'addMany', { cantidad: items.length });
  const savings = percent > 0 ? ' ' + checkoutText(copy, 'bundleSavings', { porcentaje: percent }) : '';
  return <Button type="button" className="checkout-bundle" disabled={disabled} onClick={onAdd}>
    <i className="checkout-bundle-box" aria-hidden="true" /><span>{action + savings}</span>
  </Button>;
}

export function CheckoutExtras({ items, selected, money, copy, disabled, onChange }) {
  const lastControl = useRef(null);
  function addAll() {
    // The bundle row disappears. Keep keyboard focus next to the new selection.
    lastControl.current?.focus({ preventScroll: true });
    onChange(items.map(item => item.productId));
  }
  return <section className="checkout-extras" aria-labelledby="checkout-extras">
    <div className="flex items-center justify-center gap-2">
      <h2 id="checkout-extras" className="flex items-center gap-2 text-base font-extrabold">
        <Zap className="size-4 shrink-0 text-primary" aria-hidden="true" />{copy.upsellTitle}
      </h2>
      <CheckoutClock />
    </div>
    {items.map((item, index) => {
      const active = selected.includes(item.productId);
      const action = active ? copy.removeExtra : copy.add;
      const Icon = active ? Minus : Plus;
      return <article key={item.productId} className={active ? 'checkout-extra-selected' : ''}>
        <ProductCover product={item} className="checkout-extra-cover" />
        <div className="min-w-0">
          <div className="checkout-extra-title">
            <h3>{item.name}</h3>
            <DiscountBadge copy={copy} {...priceComparison(item, money.amount)} />
          </div>
          <Prices product={item} money={money} copy={copy} extra corner />
          {item.description && <p className="mt-1 line-clamp-3 text-sm text-muted-foreground">{item.description}</p>}
        </div>
        <Button ref={index === items.length - 1 ? lastControl : null}
          type="button" className="checkout-extra-button" aria-label={`${action} · ${item.name}`} aria-pressed={active}
          disabled={disabled} onClick={() => onChange(active ? selected.filter(id => id !== item.productId) : [...selected, item.productId])}>
          <Icon aria-hidden="true" /><span>{action}</span>
        </Button>
      </article>;
    })}
    {items.length > 1 && selected.length < items.length &&
      <ExtraBundle items={items} money={money} copy={copy} disabled={disabled} onAdd={addAll} />}
  </section>;
}

export function CheckoutSummary({ offer, chosen, money, totalLabel, copy, recovered }) {
  const [open, setOpen] = useState(false);
  const totals = checkoutTotals(offer, chosen, money.amount);
  return <aside className="checkout-sidebar" aria-labelledby="checkout-summary">
    <h2 id="checkout-summary" className="font-bold">
      <button type="button" className="checkout-summary-toggle lg:hidden" aria-expanded={open} aria-controls="checkout-summary-body" onClick={() => setOpen(value => !value)}>
        <span>{copy.summaryTitle}<ChevronDown className={`size-4 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} aria-hidden="true" /></span>
        <strong>{totalLabel}</strong>
      </button>
      <span className="hidden border-b px-5 py-4 text-lg lg:block">{copy.summaryTitle}</span>
    </h2>
    {recovered && !open && chosen.length > 0 && <ul className="space-y-1 px-4 pb-3 text-sm lg:hidden">
      {chosen.map(item => <li className="flex justify-between gap-2" key={item.productId}>
        <span>{item.name}</span><strong className="shrink-0">+ {money(item.price)}</strong>
      </li>)}
    </ul>}
    <div id="checkout-summary-body" className={`space-y-4 p-4 sm:p-5 ${open ? '' : 'max-lg:hidden'}`}>
      <ul className="space-y-4">
        {[offer.main, ...offer.bonuses, ...chosen].map(product => <li key={product.productId} className="flex items-center gap-3">
          <ProductCover product={product} className="h-14 w-11" />
          <div className="min-w-0 space-y-1">
            <h3 className="text-sm leading-snug font-bold">{product.name}</h3>
            {offer.bonuses.includes(product) ? <p className="flex flex-wrap items-center gap-2 text-sm">
              {product.referenceValue > 0 && <del className="text-muted-foreground">{money(product.referenceValue)}</del>}
              <Badge>{copy.free}</Badge>
            </p> : <Prices product={product} money={money} copy={copy} extra={product !== offer.main} />}
          </div>
        </li>)}
      </ul>
      <div className="space-y-3 border-t pt-4">
        <div className="flex items-end justify-between gap-4">
          <span className="text-muted-foreground">{copy.total}</span>
          <span className="grid justify-items-end gap-1 text-right">
            {totals.savings > 0 && <span className="flex flex-wrap items-center justify-end gap-2 text-sm">
              <del className="text-muted-foreground">{money.format(totals.reference)}</del><DiscountBadge copy={copy} {...totals} />
            </span>}
            <strong className="checkout-positive text-2xl font-extrabold">{totalLabel}</strong>
          </span>
        </div>
        {totals.savings > 0 && <p className="checkout-savings rounded-lg px-3 py-2 text-center text-sm font-bold">
          {checkoutText(copy, 'savings', { importe: money.format(totals.savings) })}
        </p>}
      </div>
    </div>
  </aside>;
}
