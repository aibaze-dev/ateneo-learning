import { CHECKOUT_FLAGS, CHECKOUT_SECONDS, CHECKOUT_SHOPPERS } from '../../../shared/checkout-copy.js';
import { sessionTimeLeft } from '../../../shared/checkout-session.js';
import { Button } from '@/components/ui/button';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router-dom';
import { OptionFields } from './OptionFields.jsx';

const start = sessionTimeLeft(CHECKOUT_SECONDS * 1000, 0);

// The fixed presentation is shared by every offer. Only show controls for
// settings the seller can actually change in the checkout.
export default function CheckoutContentFields({ copy, onChange, disabled, pricesPath, onOpenPopups, children }) {
  return <>
    <section className="dashboard-card space-y-5 p-5 sm:p-6">
      <div className="space-y-1.5"><h2 className="text-lg font-semibold">Presentación del checkout</h2>
        <p className="text-sm leading-6 text-muted-foreground">El pago exprés aparece antes del email si Stripe detecta una billetera compatible. Si el comprador deja el campo vacío, usamos el email de la billetera. En celulares puede desplegar el resumen para ver los bonos.</p></div>
      <ul className="list-disc space-y-2 pl-5 text-sm leading-6 text-muted-foreground">
        <li>«Pago seguro» y los extras comparten un contador que empieza en {start} y se oculta en 00:00. El precio y la sesión de pago siguen igual.</li>
        <li>En compras nuevas con oferta post-compra, el guardado de la tarjeta empieza activado en el checkout y en la oferta con descuento. El comprador puede cambiarlo debajo del botón de pago.</li>
        <li>Debajo del botón se muestran {CHECKOUT_SHOPPERS} personas comprando ahora y cuatro sellos de confianza.</li>
      </ul>
      <OptionFields fields={{ notifications: CHECKOUT_FLAGS.notifications }} hints={{ notifications: 'Los nombres y las ciudades son ficticios. Los avisos no generan pedidos ni métricas.' }} value={copy} onChange={onChange} disabled={disabled} />
      <p className="text-sm text-muted-foreground">El formulario usa el idioma del mercado. Si Stripe no lo admite, sus campos se muestran en inglés.</p>
      {pricesPath && <Link className="text-sm underline underline-offset-4" to={pricesPath}>Editar los precios de este mercado</Link>}
    </section>
    {children}
    {onOpenPopups && <Button type="button" variant="outline" className="justify-between" onClick={onOpenPopups}>Configurar popup de salida<ArrowRight aria-hidden="true" /></Button>}
  </>;
}
