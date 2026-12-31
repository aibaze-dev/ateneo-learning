const help = {
  checkout: 'El comprador revisa el pedido, elige los extras disponibles y paga el producto principal.',
  'popup-back-page': 'El comprador ve el producto principal y sus bonos al precio con descuento, sin extras. Al aceptar, se abre el formulario de pago.',
  'post-thanks': 'Después del pago, el comprador ve sus accesos, el recibo y el enlace a soporte.',
  email: 'Así se ve el email de entrega en el idioma del mercado. La vista previa no envía correos.',
};

export default function PopupJourney({ target, entry }) {
  if (!entry && !help[target]) return null;
  return <div role="status" className="space-y-1 text-xs leading-5 text-muted-foreground">
    <p><strong className="text-foreground">Cómo funciona</strong> {entry?.trigger ?? help[target]}</p>
    {entry && <>
      <p><strong>Al aceptar</strong> {entry.accept}</p>
      <p><strong>Al rechazar</strong> {entry.decline}</p>
    </>}
  </div>;
}
