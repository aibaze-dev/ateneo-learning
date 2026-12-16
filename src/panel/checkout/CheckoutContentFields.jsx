import { CHECKOUT_BOOST_COLORS, CHECKOUT_BOOST_FLAGS, CHECKOUT_BOOST_NUMBERS, CHECKOUT_FLAGS } from '../../../shared/checkout-copy.js';
import { Field } from '@/components/Field.jsx';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ArrowRight, Flame, RotateCcw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { OptionFields } from './OptionFields.jsx';

const { showExit, ...presentationFlags } = CHECKOUT_FLAGS;
const FLAG_HINTS = {
  showActivity: 'Simulada: entre 2 y 15 personas.',
  showTimer: 'Simulado: vuelve a empezar al llegar a cero; no cambia precios.',
  notifications: 'Nombres y ciudades ficticios; no generan órdenes ni métricas.',
};
const BOOST_HINTS = {
  showUrgencyBar: 'Simulada por visitante: vuelve a empezar al llegar a cero; no cambia precios ni vence el pago. Con la barra activa se oculta el contador chico de los extras.',
  showProductHeader: 'Portada, nombre del producto principal, total del pedido y descuento. Arriba de todo en celulares.',
  numberedSteps: 'Reemplaza los íconos de «Datos de contacto» y «Medio de pago» por 1 y 2.',
  showSpots: 'La cantidad de cupos es simulada.',
  spotsDecrease: 'Apagado, el número queda fijo en los cupos al entrar.',
  showTrustGrid: 'Necesita «Mostrar sellos de confianza» activo. El sello de garantía requiere una garantía activa.',
  compactSummary: 'En celulares el resumen queda en una línea con el total; se despliega al tocarlo.',
};
// Emptying the field leaves the number unset (its default applies), so it can be retyped.
const clamp = (field, value) => Math.min(field.max, Math.max(field.min, Math.round(Number(value))));

// Each piece with its own settings right under its switch, shown while it is on.
function BoostFields({ copy, onChange, disabled }) {
  const settingsOf = flag => [
    ...Object.entries(CHECKOUT_BOOST_NUMBERS).filter(([, field]) => field.flag === flag).map(([key, field]) => <Field key={key} label={field.label} hint={field.hint ?? `Vacío usa ${field.value}.`}>{ids => <Input {...ids} type="number" inputMode="numeric" min={field.min} max={field.max} step="1" placeholder={String(field.value)} value={copy[key] ?? ''} disabled={disabled}
      onChange={event => onChange({ [key]: event.target.value === '' ? undefined : clamp(field, event.target.value) })} />}</Field>),
    ...Object.entries(CHECKOUT_BOOST_COLORS).filter(([, field]) => field.flag === flag).map(([key, field]) => <Field key={key} label={field.label} hint={copy[key] ? 'El texto ajusta su contraste solo.' : 'Rojo de aviso por defecto.'}>{ids => <div className="flex flex-wrap items-center gap-3">
      <input {...ids} type="color" className="h-11 w-14 cursor-pointer rounded border" value={copy[key] || field.fallback} disabled={disabled} onChange={event => onChange({ [key]: event.target.value })} />
      {copy[key] && <Button type="button" variant="ghost" size="sm" disabled={disabled} onClick={() => onChange({ [key]: '' })}><RotateCcw aria-hidden="true" />Volver al rojo</Button>}
    </div>}</Field>),
  ];
  return <section id="checkout-boost-options" className="dashboard-card space-y-5 p-5 sm:p-6">
    <div className="space-y-1.5"><h2 className="flex items-center gap-2 text-lg font-semibold"><Flame className="size-5 text-primary" aria-hidden="true" />Impulso de conversión</h2>
      <p className="text-sm leading-6 text-muted-foreground">La barra de urgencia y la tarjeta del producto vienen activadas por defecto. Podés ajustar cada opción por separado.</p></div>
    <div className="boost-list">{Object.entries(CHECKOUT_BOOST_FLAGS).filter(([key]) => key !== 'spotsDecrease').map(([key, label]) => {
      const settings = settingsOf(key);
      const on = Boolean(copy[key]);
      return <div key={key} className="boost-item" data-on={on || undefined}>
        <OptionFields fields={{ [key]: label }} hints={BOOST_HINTS} value={copy} onChange={onChange} disabled={disabled} />
        {on && (settings.length > 0 || key === 'showSpots') && <div className="boost-settings">
          {key === 'showSpots' && <OptionFields fields={{ spotsDecrease: CHECKOUT_BOOST_FLAGS.spotsDecrease }} hints={BOOST_HINTS} value={{ spotsDecrease: copy.spotsDecrease !== false }} onChange={onChange} disabled={disabled} />}
          {settings.length > 0 && <div className="grid gap-4 sm:grid-cols-2">{key === 'showSpots' && copy.spotsDecrease === false ? settings.slice(0, 1) : settings}</div>}
        </div>}
      </div>;
    })}</div>
  </section>;
}

// `pricesPath`: the price table of the market the preview shows.
export default function CheckoutContentFields({ copy, onChange, disabled, pricesPath, onOpenPopups, children }) {
  return <>
    <section className="dashboard-card space-y-5 p-5 sm:p-6">
      <div className="space-y-1.5"><h2 className="text-lg font-semibold">Presentación del checkout</h2>
        <p className="text-sm leading-6 text-muted-foreground">Los cambios se ven al instante en la vista previa. «Publicar checkout» los aplica a todos los mercados.</p></div>
      <OptionFields fields={presentationFlags} hints={FLAG_HINTS} value={copy} onChange={onChange} disabled={disabled} />
      <p className="text-sm text-muted-foreground">El formulario usa el idioma del mercado. Si Stripe no lo admite, sus campos se muestran en inglés.</p>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        {pricesPath && <Link className="underline underline-offset-4" to={pricesPath}>Editar los precios de este mercado</Link>}
        {onOpenPopups && <button type="button" className="underline underline-offset-4" onClick={onOpenPopups}>Configurar el popup al salir</button>}
      </div>
    </section>
    <BoostFields copy={copy} onChange={onChange} disabled={disabled} />
    {children}
    {onOpenPopups && <Button type="button" variant="outline" className="justify-between" onClick={onOpenPopups}>Configurar popup de salida<ArrowRight aria-hidden="true" /></Button>}
  </>;
}
