// The sections of the checkout's editor ([number, title]) and the tab that holds each one. A
// link to the editor may name one of them after the # to open it.
export const CHECKOUT_SECTIONS = {
  checkoutColor: ['', 'Colores'],
  checkoutLegal: ['§', 'Marca, enlaces legales y garantía'],
  popupCheckout: ['01', 'Salida del checkout'],
  popupBack: ['02', 'Oferta al volver atrás'],
  popupPost: ['03', 'Popups después del pago'],
  postPurchaseCopy: ['01', 'Textos y estados de post-compra'],
  postPurchase: ['02', 'Post-compra · Presentación'],
  postPurchaseBenefits: ['03', 'Post-compra · Beneficios'],
  postPurchaseVideo: ['04', 'Post-compra · Video VSL'],
  postPurchaseDownsell: ['05', 'Post-compra · Una oportunidad más'],
  postPurchaseFinal: ['06', 'Post-compra · Última oportunidad'],
};

export const CHECKOUT_TABS = [
  { id: 'checkout', label: 'Checkout' },
  { id: 'popups', label: 'Popups' },
  { id: 'post', label: 'Post-compra' },
];

export function checkoutSectionTab(id = '') {
  if (id.startsWith('popup')) return 'popups';
  if (id.startsWith('postPurchase')) return 'post';
  return 'checkout';
}
