import { checkoutConfig } from './checkout-copy.js';
import { POST_EMAIL_DESCRIPTION, POST_FINAL_DELAY, popupOptions } from './purchase-copy.js';

// The same availability rules as the public components; previews never invent an offer.
export function popupJourney(view) {
  const options = popupOptions(view.content);
  const exit = checkoutConfig(view).showExit;
  const discount = exit && options.backCheckout && Boolean(view.downsell);
  const post = view.postPurchaseOffer;
  const hasPost = Boolean(post);
  const reopens = options.postOnReturn || options.postOnExit;
  const hasDiscount = Boolean(hasPost && options.postDownsell && post.downsellPrice);
  return [
    { target: 'popup-exit-checkout', enabled: exit, trigger: 'Al tocar «Volver a la oferta», salir con el mouse o volver atrás en móvil. Hasta dos veces por pestaña y mercado.', accept: 'Vuelve al formulario de pago.', decline: 'Si hay descuento, se puede pedir la oferta.' },
    { target: 'popup-back-checkout', enabled: discount, trigger: 'El comprador pide un descuento en el aviso del checkout.', accept: 'Abre /oferta.', decline: 'Vuelve al checkout.' },
    { target: 'popup-offer-final', enabled: Boolean(view.downsell && view.downsell.finalPrice < view.downsell.price), trigger: 'El comprador rechaza el precio inicial en /oferta.', accept: 'Abre el pago del producto principal al precio final.', decline: 'Sale de la oferta.' },
    { target: 'post', enabled: hasPost, trigger: 'Se abre sobre /post-purchase al terminar u omitir la animación de compra confirmada, y en cada recarga mientras no se haya girado la ruleta. La página muestra la misma oferta.', accept: 'Con tarjeta guardada, compra el adicional en un clic. Sin tarjeta guardada o si elige otro medio, se abre el formulario de pago.', decline: hasDiscount ? 'Cierra el modal; la página baja hasta la ruleta.' : 'Cierra el modal; la página sigue con la oferta.' },
    { target: 'post-wheel', enabled: hasDiscount, reopens, trigger: `Aparece en la página, arriba de la oferta, al cerrar el modal o al entrar desde un email. Siempre cae en el descuento configurado, que es el más alto de la rueda.${reopens ? ' Si el comprador se va sin girarla, puede reaparecer una vez al volver a la pestaña y dos al salir con el mouse, según las opciones activas.' : ''}`, accept: 'Al girar, se guarda el descuento sin cobrar. Después puede comprar en un clic con la tarjeta guardada o abrir el formulario de pago.', decline: 'Sigue en la página para girarla después.' },
    { target: 'post-downsell', enabled: hasDiscount, trigger: 'Cuando la ruleta se detiene cambia el precio de la página. La ruleta queda al lado, detenida en el premio, también al recargar o desde otro dispositivo.', accept: 'Con tarjeta guardada, compra en un clic al precio reducido. Sin tarjeta guardada o si elige otro medio, se abre el formulario con ese precio.', decline: 'La página sigue con el precio ganado. En el celular, una barra lo repite con el botón.' },
    { target: 'post-final', enabled: Boolean(hasPost && options.postEmails && options.postFinal), trigger: `${POST_EMAIL_DESCRIPTION} A las ${POST_FINAL_DELAY} se desbloquea el último descuento en la página, incluso si falla el envío.`, accept: 'Abre el formulario con el precio final calculado.', decline: 'Conserva el precio y puede recibir el último recordatorio comercial.' },
  ];
}
