import { BookOpen, Gift, Sparkles, Tag } from 'lucide-react';
import { ROLE_LIMITS } from '../../../shared/limits.js';

// The four places a product takes in an offer, as the panel names them: every screen reads the
// role from here, so it is called the same everywhere. In the order the panel lists them.
//   title        the group, as a heading                       singular   one product, in a sentence
//   label        one product, on its own (the role card)       short      the tag next to a product
//   withArticle  one product, after a preposition              limit      how many an offer takes
//   description  what the role is, on the products screen      note       the same, in one line
//   empty        the offer has none                            marketEmpty  a market sells none
export const PRODUCT_ROLES = [
  {
    role: 'main', icon: BookOpen, limit: ROLE_LIMITS.main,
    title: 'Producto principal', label: 'Producto principal', singular: 'producto principal', short: 'Principal', withArticle: 'el producto principal',
    description: 'Lo que vende la oferta. Cada mercado le pone su precio.', note: 'Lo que vende la oferta.',
    empty: 'Falta el producto principal.', marketEmpty: 'Falta el producto principal.',
  },
  {
    role: 'bonus', icon: Gift, limit: ROLE_LIMITS.bonus,
    title: 'Bonos gratis', label: 'Bono', singular: 'bono', short: 'Bono', withArticle: 'un bono',
    description: 'Se entregan sin costo con el producto principal.', note: 'Gratis con el producto principal.',
    empty: 'Sin bonos.', marketEmpty: 'Sin bonos incluidos.',
  },
  {
    role: 'upsell', icon: Tag, limit: ROLE_LIMITS.upsell,
    title: 'Extras en el checkout', label: 'Extra', singular: 'extra', short: 'Extra', withArticle: 'un extra',
    description: 'Opcionales con precio propio. El comprador los suma al mismo pago, en este orden.', note: 'Opcional, con precio propio en el checkout.',
    empty: 'Sin extras.', marketEmpty: 'Sin extras opcionales.',
  },
  {
    role: 'post_purchase', icon: Sparkles, limit: ROLE_LIMITS.post_purchase,
    title: 'Oferta post-compra', label: 'Post-compra', singular: 'producto de post-compra', short: 'Post-compra', withArticle: 'la post-compra',
    description: 'Se ofrece después del primer pago, con un segundo cobro.', note: 'Se ofrece después del pago, con otro cobro.',
    empty: 'Sin producto de post-compra.', marketEmpty: 'Oferta desactivada.',
  },
];

export const PRODUCT_ROLE = Object.fromEntries(PRODUCT_ROLES.map(item => [item.role, item]));
