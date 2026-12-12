import { CHECKOUT_BOOST_COLORS, CHECKOUT_BOOST_FLAGS, CHECKOUT_BOOST_NUMBERS, CHECKOUT_DEFAULTS, CHECKOUT_FIELDS, CHECKOUT_FLAGS, CHECKOUT_GROUPS, CHECKOUT_OPTIONAL_FIELDS } from '../../shared/checkout-copy.js';
import { findLanguage, stripeLanguage } from '../../shared/languages.js';
import { Field } from '@/components/Field.jsx';
import { NativeSelect } from '@/components/ui/native-select';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { ArrowRight, ChevronDown, Flame, RotateCcw } from 'lucide-react';
import { Link } from 'react-router-dom';
import { CopyFields, OptionFields } from './PurchaseCopyFields.jsx';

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
  showSpots: 'Simulado. Si dejás vacío su texto, no se muestra.',
  spotsDecrease: 'Apagado, el número queda fijo en los cupos al entrar.',
  showTrustGrid: 'Necesita «Mostrar sellos de confianza» activo. Vaciá las dos líneas de un sello para ocultarlo; el de garantía aparece solo si la oferta tiene garantía.',
  compactSummary: 'En celulares el resumen queda en una línea con el total; se despliega al tocarlo.',
};
// Opens the texts group of these pieces (the details with id checkout-boost) and goes to it.
function openBoostTexts() {
  const group = document.getElementById('checkout-boost');
  if (!group) return;
  group.open = true;
  group.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
// Emptying the field leaves the number unset (its default applies), so it can be retyped.
const clamp = (field, value) => Math.min(field.max, Math.max(field.min, Math.round(Number(value))));

// Each piece with its own settings right under its switch, shown while it is on.
// Its texts are in the «Urgencia, cupos y sellos» group below.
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
      <p className="text-sm leading-6 text-muted-foreground">Piezas opcionales para empujar la compra. Todas empiezan apagadas; al activar una aparecen sus ajustes. Los textos se editan en «Urgencia, cupos y sellos», más abajo.</p></div>
    <div className="boost-list">{Object.entries(CHECKOUT_BOOST_FLAGS).filter(([key]) => key !== 'spotsDecrease').map(([key, label]) => {
      const settings = settingsOf(key);
      const on = Boolean(copy[key]);
      return <div key={key} className="boost-item" data-on={on || undefined}>
        <OptionFields fields={{ [key]: label }} hints={BOOST_HINTS} value={copy} onChange={onChange} disabled={disabled} />
        {on && (settings.length > 0 || key === 'showSpots') && <div className="boost-settings">
          {key === 'showSpots' && <OptionFields fields={{ spotsDecrease: CHECKOUT_BOOST_FLAGS.spotsDecrease }} hints={BOOST_HINTS} value={{ spotsDecrease: copy.spotsDecrease !== false }} onChange={onChange} disabled={disabled} />}
          {settings.length > 0 && <div className="grid gap-4 sm:grid-cols-2">{key === 'showSpots' && copy.spotsDecrease === false ? settings.slice(0, 1) : settings}</div>}
          {key === 'showUrgencyBar' || key === 'showSpots' || key === 'showTrustGrid' ? <button type="button" className="w-fit text-sm underline underline-offset-4" onClick={openBoostTexts}>Editar sus textos</button> : null}
        </div>}
      </div>;
    })}</div>
  </section>;
}

// The exit popup texts live in the Popups tab, next to the other popups.
const GROUPS = Object.entries(CHECKOUT_GROUPS).filter(([group]) => group !== 'exit');

// `defaults`: the texts the checkout starts with in `language`, the one the draft is written in.
export default function CheckoutContentFields({ copy, defaults = CHECKOUT_DEFAULTS, language, onChange, disabled, storeId, onOpenPopups, children }) {
  const storeLanguage = findLanguage(language);
  const payment = stripeLanguage(language);
  return <>
    <section className="dashboard-card space-y-5 p-5 sm:p-6">
      <div className="space-y-1.5"><h2 className="text-lg font-semibold">Presentación del checkout</h2>
        <p className="text-sm leading-6 text-muted-foreground">Los cambios se ven al instante en la vista previa. «Guardar y publicar» los aplica al checkout público.</p></div>
      <OptionFields fields={presentationFlags} hints={FLAG_HINTS} value={copy} onChange={onChange} disabled={disabled} />
      <Field label="Idioma de los campos de Stripe" hint="Stripe controla los textos y errores dentro del medio de pago. Si Stripe no admite el idioma de la tienda, se usa inglés. También podés elegir el idioma del navegador.">{ids => <NativeSelect {...ids} value={copy.paymentLocale === 'auto' ? 'auto' : 'store'} disabled={disabled} onChange={event => onChange({ paymentLocale: event.target.value === 'auto' ? 'auto' : payment })}>
        <option value="store">{storeLanguage && payment !== language ? 'Inglés (Stripe no ofrece este idioma)' : `El de la tienda (${storeLanguage?.name.toLowerCase() ?? language})`}</option><option value="auto">Idioma del navegador</option></NativeSelect>}</Field>
      <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
        <Link className="underline underline-offset-4" to={`/panel/tiendas/${storeId}/precios`}>Editar los precios de esta tienda</Link>
        {onOpenPopups && <button type="button" className="underline underline-offset-4" onClick={onOpenPopups}>Editar el popup al salir</button>}
      </div>
    </section>
    <BoostFields copy={copy} onChange={onChange} disabled={disabled} />
    {children}
    {GROUPS.map(([group, title], index) => {
      const fields = Object.fromEntries(Object.entries(CHECKOUT_FIELDS).filter(([, field]) => field.group === group));
      return <details id={`checkout-${group}`} key={group} className="landing-form-section" open={group === 'header' || undefined}>
        <summary><span className="landing-section-number">{String(index + 2).padStart(2, '0')}</span><span><strong>{title}</strong><small>{Object.keys(fields).length} textos del checkout</small></span><ChevronDown aria-hidden="true" /></summary>
        <div className="landing-section-fields"><CopyFields fields={fields} value={copy} defaults={defaults} optional={CHECKOUT_OPTIONAL_FIELDS} maxLength={600} onChange={onChange} disabled={disabled} /></div>
      </details>;
    })}
    {onOpenPopups && <Button type="button" variant="outline" className="justify-between" onClick={onOpenPopups}>Textos del popup al salir del checkout<ArrowRight aria-hidden="true" /></Button>}
  </>;
}
