# Venta desde las apps externas

Guía para integrar una app externa (React/Vite con backend en Convex, alojada en un subdominio de `ateneolearning.store`) con Ateneo: saber qué compró cada persona y venderle más productos de la misma oferta desde adentro de la app. Alcanza para integrar una app nueva sin leer el código de Ateneo. Cómo lo resuelve Ateneo por dentro está en el [README](../README.md#venta-desde-las-apps).

No hay script ni SDK de Ateneo. Son tres peticiones HTTP desde el backend de la app y una navegación del navegador.

## El modelo

La app es el **producto principal** de su oferta en Ateneo. Sus secciones premium son otros productos de esa misma oferta, de tipo app, cada uno con su propio link; los descargables son e-books. Quien compró la app puede comprar esos productos desde adentro, de a uno y en distintos momentos. Desde una app solo se venden productos de su misma oferta.

Ateneo cobra, entrega y es la fuente de verdad de qué tiene cada comprador. La app solo sabe qué `productId` corresponde a cada una de sus secciones, y le pregunta a Ateneo qué productos tiene un email. La única identidad del comprador es el email con el que compró: no hay cuentas ni login nuevos. Ateneo no conoce la estructura interna de la app ni guarda su estado.

```mermaid
sequenceDiagram
  participant N as Navegador (app)
  participant B as Backend de la app
  participant A as Ateneo
  N->>B: ¿qué tiene este email?
  B->>A: POST /api/orders/owned-products
  A-->>B: ownedProductIds + purchasable (con precio)
  B-->>N: secciones desbloqueadas y precios
  N->>B: clic en «Desbloquear»
  B->>A: POST /api/apps/checkout
  A-->>B: url de la página de pago (con el pase)
  B-->>N: url
  N->>A: navega a la url y paga
  A->>N: vuelve a la app con ?ateneo=paid&product=…
  N->>B: ¿qué tiene ahora?
  B->>A: POST /api/orders/owned-products
```

## 1. Configurar en Ateneo

Todo se hace en el panel, en la oferta de la app.

1. **El producto principal** es la app: en su formulario, «Lugar en la oferta» es «Producto principal», «Tipo de producto» es «App» y «Link de la app» es la dirección de la app (por ejemplo `https://fitness.ateneolearning.store`). Ese link es adonde Ateneo devuelve **siempre** al comprador después de pagar. Puede tener ruta, parámetros y fragmento: se conservan. No uses en él parámetros llamados `ateneo` ni `product`: Ateneo escribe los suyos encima.
2. **Cada sección premium** es otro producto de tipo «App», en el lugar «Extra» o «Post-compra», con su **link directo** en «Link de la app» (por ejemplo `https://fitness.ateneolearning.store/calculadora`). Ese link es el que lleva su email de entrega y nada más: la vuelta del pago va siempre al link del principal.
3. **Cada descargable** es un producto de tipo «Ebook», en el lugar «Extra» o «Post-compra», con sus archivos por idioma.
4. **Qué se vende desde la app.** No hay un interruptor por producto. Se vende lo que el mercado del comprador ya vende aparte:
   - los **extras** que tienen precio en ese mercado, a ese precio;
   - el producto de **post-compra**, si está habilitado y tiene precio, al precio que ese comprador tiene desbloqueado (con los descuentos que haya ganado).

   Los bonos y el principal no se venden desde la app. Un extra sin precio en un mercado no se les ofrece a quienes compraron en ese mercado.
5. **Los ids.** En «Configuración» de la oferta, la tarjeta «Venta desde la app» muestra el «ID de la oferta» y el «ID del producto principal», cada uno con su botón «Copiar ID». El «ID del producto» de cada extra y del producto de post-compra está en el formulario de ese producto, una vez guardado. Si el principal no es una app con su link, la tarjeta lo avisa: sin eso no se vende desde la app.
6. **La clave.** Es una sola para todo el Ateneo: la variable `ORDER_LOOKUP_API_KEY` de su deployment, la misma para todas las ofertas y para las tres rutas. No se genera ni se ve en el panel: te la pasa quien administra el Ateneo. Mientras el Ateneo no la tenga configurada, las tres rutas responden 503 `not_configured`.

La clave va **solo en el backend** de la app, como variable de entorno de Convex. Nunca en una variable `VITE_`, en el código, en el repositorio ni en el navegador.

```sh
npx convex env set OFFER_ID "<id de la oferta>"
npx convex env set ORDER_LOOKUP_API_KEY "<ORDER_LOOKUP_API_KEY de ese Ateneo>"
# Opcional: solo para probar contra otro Ateneo, por ejemplo el de desarrollo.
npx convex env set ATENEO_URL "https://<deployment-de-desarrollo>.convex.site"
```

`OFFER_ID` es el id de la oferta y `ORDER_LOOKUP_API_KEY` lleva el mismo nombre y el mismo valor que la variable de Ateneo. `ATENEO_URL` es opcional: la dirección del Ateneo contra el que corre la app, sin barra final. Si falta, la app usa `https://ateneolearning.store`. Para probar contra desarrollo es la dirección `.convex.site` de ese deployment, con la oferta, los ids y la clave de ese entorno: los ids y la clave no se comparten entre desarrollo y producción.

## 2. Accesos

**Una sola petición** dice todo lo que la app necesita de un comprador: `POST /api/orders/owned-products` con el id de la oferta y su email. Responde dos listas:

```json
{
  "ownedProductIds": ["<id del principal>", "<id de un bono>", "<id de la calculadora>"],
  "purchasable": [{ "productId": "<id del plan PDF>", "price": 9, "currency": "USD" }]
}
```

- `ownedProductIds`: los productos a los que ese email tiene acceso en la oferta, cada uno una vez: principal, bonos, extras, post-compra y lo comprado desde la app, sean app o e-book, comprados en cualquier mercado de la oferta.
- `purchasable`: lo que ese email puede comprar **hoy** desde la app, con el importe que se le cobraría (ver «Precios»).

Reglas para la app:

- **Entrar a la app exige que la lista tenga el id del principal.** No alcanza con que la lista tenga algo: puede quedar un adicional sin la compra principal que lo trajo.
- **Cada sección exige además su propio id.** La app guarda un mapa sección → `productId` (ver el ejemplo) y compara contra `ownedProductIds`.
- Una sección que no está en `ownedProductIds` está bloqueada. Se ofrece para comprar solo si está en `purchasable`.
- **Protegé el contenido premium también en el backend de la app.** Ocultar un botón no protege nada: la función del backend que devuelve o calcula el contenido de una sección tiene que consultar a Ateneo y rechazar a quien no tiene el principal y esa sección (`requireProduct` en el ejemplo).
- **Refrescá** la consulta al cargar la app y cuando el navegador la restaura del historial (evento `pageshow` con `persisted`), no solo la primera vez. Si guardás una copia local para pintar rápido, no la uses como verdad.
- **Otro dispositivo.** No hay nada que migrar: el comprador escribe su email de compra y la app consulta de nuevo. Ateneo compara el email sin distinguir mayúsculas ni espacios alrededor. Tiene que ser el email de la compra, que es el que recibió el email de entrega.

El email es la única identidad y no está verificado: quien conoce el email de un comprador ve lo mismo que él. Es una decisión del producto, no algo que la app tenga que resolver.

## 3. Precios

- Mostrá en el botón de cada sección bloqueada el precio que llega en `purchasable`, con la moneda que llega. `price` está en la unidad principal de la moneda (19.99, no 1999) y `currency` es el código ISO:

  ```ts
  new Intl.NumberFormat(navigator.language, { style: 'currency', currency }).format(price);
  ```

- La moneda es la de la compra original de ese comprador, no la del navegador. No conviertas ni redondees: mostrá lo que llega.
- **Ocultá o deshabilitá** las secciones bloqueadas que no están en `purchasable`: hoy no se le pueden vender a ese comprador.
- La respuesta no trae nombres, descripciones ni precio tachado. El nombre de cada sección lo pone la app.
- **El precio es informativo.** El importe lo decide Ateneo al emitir el pase y es el que muestra la página de pago. Puede cambiar entre la lista y el clic (la cotización del día, una edición del precio, un descuento que el comprador desbloqueó).
- Consultar es solo lectura: no crea pedidos ni sesiones de pago. Se puede repetir sin cuidado.

## 4. Compra

1. **Pedí el pase al hacer clic, nunca al mostrar el botón.** Cada pase crea un pedido y una sesión de Stripe. El backend de la app llama a `POST /api/apps/checkout` con el id de la oferta, el `productId` y el email.
2. Si responde **`{ "owned": true }`**, el comprador ya tiene ese producto: no hay nada que pagar. Refrescá los accesos y abrí la sección.
3. Si responde **`{ "url", "expiresAt" }`**:
   - guardá lo que el comprador tenía en curso (un formulario, una calculadora a medio llenar) en `sessionStorage`;
   - navegá a `url` **enseguida y en la misma pestaña**: `window.location.assign(url)`.
4. Si responde un error, mostrá un mensaje según el código (ver «Referencia»). Un 500 se puede reintentar.

Sobre la `url`:

- Lleva el **pase** en el fragmento (`https://ateneolearning.store/app-checkout#<pase>`). Quien tiene el pase ve el producto, el precio y el email del comprador, y puede pagar ese pedido. **No la guardes, no la registres en logs ni en la base de la app, no la mandes a analíticas.** El backend la devuelve al navegador y el navegador navega; nada más.
- Vence: `expiresAt` es el momento, en milisegundos epoch, en que la página deja de aceptar el pago (unos 30 minutos desde que se abre el pedido). No hace falta usarlo: pedí un pase nuevo en cada clic.
- Pedir el pase otra vez no duplica nada: mientras el pedido abierto siga vigente y el precio no haya cambiado, Ateneo devuelve el mismo.
- No la abras en un `iframe`: la página de pago no se muestra dentro de un marco. Tampoco en otra pestaña: el estado guardado en `sessionStorage` y la vuelta son de la pestaña que navegó.

**Lo que pasa en Ateneo.** La página muestra el producto, el precio, el email de la compra original (fijo: ahí se entrega) y el formulario de pago con tarjeta, con Apple Pay y Google Pay donde el dispositivo los ofrece y con Link cuando Stripe decide mostrarlo, más un link «Volver a la app». Una tarjeta rechazada deja al comprador en esa página para reintentar: la app no se entera. Justo antes de cobrar, Ateneo vuelve a comprobar que el producto se le sigue vendiendo a ese comprador y al mismo precio; si algo cambió no cobra, lo dice y ofrece volver a la app.

## 5. Vuelta

Ateneo devuelve al comprador al link del producto principal con dos parámetros:

```
https://fitness.ateneolearning.store/?ateneo=paid&product=<productId>
```

`product` es el id del producto de ese pago: dice a qué sección volver. `ateneo` es uno de cuatro avisos:

| Aviso | Cuándo llega | Qué mostrar |
| --- | --- | --- |
| `paid` | El pedido está pagado | Refrescá accesos. Una sección: abrila. Un descargable: «te lo enviamos por email» |
| `pending` | El pago está en curso: Ateneo esperó hasta 30 segundos y todavía no recibió la confirmación, o el cobro quedó retenido para revisión | «Estamos confirmando tu pago». Reintentá la consulta unos segundos; si no aparece, decí que el acceso se habilita solo cuando se confirme |
| `failed` | Al volver de Stripe el pago no se hizo | «El pago no se completó». El botón sigue disponible: pedir el pase de nuevo retoma el mismo pedido |
| `cancelled` | Tocó «Volver a la app» sin pagar (también desde el aviso de pago vencido o de precio cambiado) | Nada, o un mensaje neutro. No es un error |

Reglas:

- **Ningún aviso concede acceso.** Son una pista para la interfaz y cualquiera puede escribirlos en la barra de direcciones. Después de leer el aviso, la app **siempre** vuelve a consultar `owned-products` y decide con esa respuesta.
- **Con `pending`**, repetí la consulta cada pocos segundos durante un rato (en el ejemplo, cada 3 segundos hasta 30), para que el acceso aparezca solo cuando la confirmación llega tarde. Mientras tanto no ofrezcas comprar de nuevo ese producto.
- **Sección o descargable.** Una sección comprada se desbloquea sola: aparece en `ownedProductIds` y la app la abre. Un descargable no tiene nada que abrir en la app: Ateneo lo envía por email a la dirección de la compra original, en el idioma del mercado donde compró. Decilo en la interfaz. El email de una sección lleva el link directo de esa sección.
- Un valor de `ateneo` que no es uno de los cuatro, o un `product` que la app no conoce, se ignoran.
- **El aviso de un pago puede llegar más de una vez.** Si después de pagar el comprador vuelve con Atrás, cae en la página de pago, que ya no muestra el formulario y lo devuelve a la app otra vez con `paid` (o `pending`). Ateneo no puede saber que fue un Atrás: evitar el mensaje repetido es responsabilidad de la app (ver «Estado e historial», punto 4).

## 6. Estado e historial

Ateneo no guarda nada de la app. Estas cuatro cosas son responsabilidad de la app:

1. **Recuperar y borrar el estado guardado siempre que exista**, al cargar o al restaurarse del historial, **aunque no llegue `?ateneo=`**. Cubre los cuatro avisos y también el botón Atrás desde la página de pago, que vuelve a la app sin ningún parámetro.
2. **Sacar `ateneo` y `product` de la dirección** después de leerlos, con `history.replaceState`, conservando los demás parámetros, el fragmento y el estado del historial. Así una recarga no repite el mensaje de pago.
3. **No procesar dos veces** el retorno ni consultar dos veces los accesos. La carga inicial y `pageshow` pueden dispararse juntas: `pageshow` también ocurre en la carga normal, con `persisted` en `false`.
4. **Anunciar el pago de un producto una sola vez.** Un producto se paga una sola vez, así que su aviso de pago (`paid` o `pending`) se atiende la primera vez que llega a esa pestaña. Si llega de nuevo (Atrás después de pagar), la app saca los parámetros y refresca los accesos como siempre, pero no repite el mensaje. Alcanza con recordar en `sessionStorage` los productos ya anunciados. `failed` y `cancelled` no se recuerdan: un pago puede fallar más de una vez.

```ts
// src/ateneoReturn.ts
const SAVED_KEY = 'fitness:antes-del-pago';
const ANNOUNCED_KEY = 'fitness:pagos-anunciados';
const NOTICES = ['paid', 'failed', 'pending', 'cancelled'] as const;

export type Notice = (typeof NOTICES)[number];
export type Arrival = { notice: Notice; productId: string | null };

// Antes de navegar al pago. `sessionStorage` sobrevive a la ida y vuelta en la misma pestaña.
export function saveProgress(progress: unknown) {
  try { sessionStorage.setItem(SAVED_KEY, JSON.stringify(progress)); } catch { /* sin storage se pierde el progreso, no la compra */ }
}

// Lee y borra en el mismo paso: una segunda llamada no encuentra nada.
export function takeProgress<T>(): T | null {
  try {
    const raw = sessionStorage.getItem(SAVED_KEY);
    if (raw === null) return null;
    sessionStorage.removeItem(SAVED_KEY);
    return JSON.parse(raw) as T;
  } catch { return null; }
}

// El pago de un producto se anuncia una sola vez por pestaña. Si el comprador vuelve con Atrás
// después de pagar, Ateneo lo devuelve con el mismo aviso: esa vez ya está anotado.
function firstPaymentNotice(productId: string | null) {
  try {
    const announced: string[] = JSON.parse(sessionStorage.getItem(ANNOUNCED_KEY) ?? '[]');
    const id = productId ?? '';
    if (announced.includes(id)) return false;
    sessionStorage.setItem(ANNOUNCED_KEY, JSON.stringify([...announced, id]));
  } catch { /* sin storage el mensaje se puede repetir; el acceso no depende de él */ }
  return true;
}

// Lee el aviso y lo saca de la dirección en el mismo paso. Quedan los demás parámetros, el
// fragmento y el estado del historial. Un aviso de pago repetido no devuelve nada: quien llama
// refresca los accesos igual.
export function takeArrival(): Arrival | null {
  const url = new URL(window.location.href);
  const notice = url.searchParams.get('ateneo');
  if (notice === null) return null;
  const productId = url.searchParams.get('product');
  url.searchParams.delete('ateneo');
  url.searchParams.delete('product');
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  if (!(NOTICES as readonly string[]).includes(notice)) return null;
  const payment = notice === 'paid' || notice === 'pending';
  return payment && !firstPaymentNotice(productId) ? null : { notice: notice as Notice, productId };
}
```

Si la app usa un router, reemplazá la dirección con el router (su navegación con `replace`, conservando el estado) para que se entere del cambio; el resultado tiene que ser el mismo.

Cómo se usan, y cómo se evita la doble ejecución, está en el componente del ejemplo: una función `arrive` que corre al montar y en `pageshow` solo cuando `persisted` es `true`, y una consulta de accesos que comparte la petición en curso. El componente no sabe nada del aviso repetido: `takeArrival` no se lo entrega, y `arrive` refresca los accesos con o sin aviso.

## 7. Ejemplo completo

Una app «Fitness» con una sección premium (una calculadora) y un descargable (un plan en PDF). Cuatro archivos.

**`convex/ateneoProducts.ts`**: qué producto de Ateneo es cada parte de la app. Los ids no son secretos; los usan el backend y el navegador.

```ts
// Copiados del panel de Ateneo. Cambian entre el Ateneo de desarrollo y el de producción.
export const PRODUCTS = {
  main: '<id del producto principal>',
  calculadora: '<id de la calculadora>',
  planPdf: '<id del plan PDF>',
} as const;

// Lo que la app vende adentro. `section`: se desbloquea en la app. `download`: llega por email.
export const EXTRAS = [
  { productId: PRODUCTS.calculadora, name: 'Calculadora', kind: 'section' },
  { productId: PRODUCTS.planPdf, name: 'Plan de 30 días (PDF)', kind: 'download' },
] as const;
```

**`convex/ateneo.ts`**: las dos peticiones a Ateneo. La clave no sale de acá.

```ts
import { v } from 'convex/values';
import { action } from './_generated/server';
import { EXTRAS, PRODUCTS } from './ateneoProducts';

export type Access = {
  ownedProductIds: string[];
  purchasable: { productId: string; price: number; currency: string }[];
};
export type Purchase =
  | { result: 'owned' }
  | { result: 'pay'; url: string }
  | { result: 'refused'; reason: string };

async function ateneo(path: string, body: Record<string, string>) {
  const base = process.env.ATENEO_URL || 'https://ateneolearning.store';
  const offerId = process.env.OFFER_ID;
  const key = process.env.ORDER_LOOKUP_API_KEY;
  if (!offerId || !key) throw new Error('Faltan las variables de Ateneo.');
  const response = await fetch(`${base}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ offerId, ...body }),
  });
  const data: Record<string, unknown> = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

// Qué tiene y qué puede comprar un email. Para usar desde cualquier función del backend.
export async function readAccess(email: string): Promise<Access> {
  const { status, data } = await ateneo('/api/orders/owned-products', { email });
  if (status !== 200) throw new Error(`Ateneo respondió ${status} al consultar los accesos.`);
  return data as Access;
}

// La protección del contenido premium: el principal y, además, ese producto.
export async function requireProduct(email: string, productId: string) {
  const { ownedProductIds } = await readAccess(email);
  if (!ownedProductIds.includes(PRODUCTS.main) || !ownedProductIds.includes(productId)) throw new Error('Sin acceso.');
}

export const access = action({
  args: { email: v.string() },
  handler: async (_ctx, { email }): Promise<Access> => readAccess(email),
});

// El pase de un producto. Se llama al hacer clic. La `url` no se guarda ni se registra.
export const startPurchase = action({
  args: { email: v.string(), productId: v.string() },
  handler: async (_ctx, { email, productId }): Promise<Purchase> => {
    if (!EXTRAS.some(extra => extra.productId === productId)) return { result: 'refused', reason: 'not_available' };
    const { status, data } = await ateneo('/api/apps/checkout', { email, productId });
    if (status === 200 && data.owned === true) return { result: 'owned' };
    if (status === 200 && typeof data.url === 'string') return { result: 'pay', url: data.url };
    return { result: 'refused', reason: typeof data.error === 'string' ? data.error : 'unavailable' };
  },
});
```

**`convex/calculadora.ts`**: el contenido premium, protegido en el backend.

```ts
import { v } from 'convex/values';
import { action } from './_generated/server';
import { requireProduct } from './ateneo';
import { PRODUCTS } from './ateneoProducts';

export const calcular = action({
  args: { email: v.string(), peso: v.number(), altura: v.number() },
  handler: async (_ctx, { email, peso, altura }) => {
    await requireProduct(email, PRODUCTS.calculadora);
    return { imc: peso / (altura / 100) ** 2 };
  },
});
```

**`src/Extras.tsx`**: muestra las secciones con su precio, navega al pago y maneja la vuelta. Usa `src/ateneoReturn.ts` de la sección anterior. `email` es el email de compra que la app ya le pidió al comprador.

```tsx
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAction } from 'convex/react';
import { api } from '../convex/_generated/api';
import type { Access } from '../convex/ateneo';
import { EXTRAS, PRODUCTS } from '../convex/ateneoProducts';
import { saveProgress, takeArrival, takeProgress, type Arrival } from './ateneoReturn';

// Lo que el comprador tenía en curso y no debe perder al ir a pagar.
type Progress = { peso: string; altura: string };
const EMPTY: Progress = { peso: '', altura: '' };

const PENDING_TRIES = 10;
const PENDING_EVERY_MS = 3000;
const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

const money = (price: number, currency: string) =>
  new Intl.NumberFormat(navigator.language, { style: 'currency', currency }).format(price);

const REFUSALS: Record<string, string> = {
  not_eligible: 'No encontramos una compra vigente de la app con este email.',
  not_available: 'Este contenido no está disponible para tu compra.',
  pending_review: 'Ya hay un pago tuyo por este contenido en revisión.',
  currency_unavailable: 'No pudimos preparar el pago en tu moneda. Probá de nuevo más tarde.',
  unavailable: 'No pudimos abrir el pago. Probá de nuevo.',
};

function noticeText(arrival: Arrival | null, confirming: boolean, owns: (productId: string) => boolean, email: string) {
  if (!arrival || arrival.notice === 'cancelled') return null;
  if (arrival.notice === 'failed') return 'El pago no se completó. Podés intentarlo de nuevo.';
  const extra = EXTRAS.find(item => item.productId === arrival.productId);
  if (!extra) return null; // un producto que la app no conoce
  // `paid` y `pending` no alcanzan: lo que decide es la lista de accesos.
  if (owns(extra.productId)) {
    return extra.kind === 'section' ? `Listo: ya tenés ${extra.name}.` : `Listo: te enviamos ${extra.name} a ${email}.`;
  }
  return confirming ? 'Estamos confirmando tu pago…'
    : 'Tu pago todavía se está confirmando. El acceso se habilita solo cuando se confirme: volvé a entrar en unos minutos.';
}

export function Extras({ email }: { email: string }) {
  const readAccess = useAction(api.ateneo.access);
  const startPurchase = useAction(api.ateneo.startPurchase);
  const [access, setAccess] = useState<Access | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [arrival, setArrival] = useState<Arrival | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [progress, setProgress] = useState<Progress>(EMPTY);
  const [buying, setBuying] = useState<string | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const inFlight = useRef<Promise<Access | null> | null>(null);

  // Una consulta a la vez: quien la pide mientras hay una en curso recibe esa misma.
  const refresh = useCallback(() => {
    inFlight.current ??= readAccess({ email })
      .then(
        result => { setAccess(result); setLoadFailed(false); return result; },
        () => { setLoadFailed(true); return null; },
      )
      .finally(() => { inFlight.current = null; });
    return inFlight.current;
  }, [readAccess, email]);

  // Al cargar y al restaurarse del historial. Leer y borrar van juntos, así que una segunda
  // pasada no encuentra ni estado guardado ni aviso.
  const arrive = useCallback(async () => {
    setBuying(null);
    const saved = takeProgress<Progress>();
    if (saved) setProgress(saved);
    const back = takeArrival();
    if (back) { setArrival(back); setRefusal(null); }
    let current = await refresh();
    if (back?.notice !== 'pending' || !back.productId) return;
    setConfirming(true);
    for (let tries = 0; tries < PENDING_TRIES && current && !current.ownedProductIds.includes(back.productId); tries++) {
      await wait(PENDING_EVERY_MS);
      current = await refresh();
    }
    setConfirming(false);
  }, [refresh]);

  useEffect(() => {
    void arrive();
    // `pageshow` también ocurre en la carga normal, con `persisted` en false: esa ya la cubre la
    // línea de arriba. Con `persisted` en true el navegador restauró la página del historial.
    const restored = (event: PageTransitionEvent) => { if (event.persisted) void arrive(); };
    window.addEventListener('pageshow', restored);
    return () => window.removeEventListener('pageshow', restored);
  }, [arrive]);

  async function buy(productId: string) {
    setBuying(productId);
    setRefusal(null);
    setArrival(null);
    try {
      const purchase = await startPurchase({ email, productId });
      if (purchase.result === 'pay') {
        saveProgress(progress);
        window.location.assign(purchase.url);
        return; // el botón queda ocupado hasta que el navegador se va
      }
      if (purchase.result === 'owned') await refresh();
      else setRefusal(purchase.reason);
    } catch {
      setRefusal('unavailable');
    }
    setBuying(null);
  }

  if (!access) {
    return loadFailed
      ? <p>No pudimos comprobar tus accesos. <button type="button" onClick={() => void refresh()}>Reintentar</button></p>
      : <p>Cargando…</p>;
  }
  const owns = (productId: string) => access.ownedProductIds.includes(productId);
  // Entrar exige el principal: no alcanza con tener algún producto.
  if (!owns(PRODUCTS.main)) return <p>No encontramos una compra de la app con {email}.</p>;

  const notice = noticeText(arrival, confirming, owns, email);
  return (
    <section>
      {notice && <p role="status">{notice}</p>}
      {refusal && <p role="alert">{REFUSALS[refusal] ?? REFUSALS.unavailable}</p>}

      <label>Peso (kg) <input value={progress.peso} onChange={event => setProgress({ ...progress, peso: event.target.value })} /></label>
      <label>Altura (cm) <input value={progress.altura} onChange={event => setProgress({ ...progress, altura: event.target.value })} /></label>

      <ul>
        {EXTRAS.map(extra => {
          if (owns(extra.productId)) {
            return <li key={extra.productId}>{extra.name}: {extra.kind === 'section' ? 'desbloqueada' : 'comprado, te lo enviamos por email'}</li>;
          }
          const offer = access.purchasable.find(item => item.productId === extra.productId);
          // Bloqueada y fuera de `purchasable`: hoy no se le vende, así que no se ofrece.
          if (!offer) return null;
          return (
            <li key={extra.productId}>
              {extra.name}
              <button type="button" disabled={buying !== null || confirming} onClick={() => void buy(extra.productId)}>
                {buying === extra.productId ? 'Abriendo el pago…' : `Desbloquear por ${money(offer.price, offer.currency)}`}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
```

Dónde se usa la sección desbloqueada queda a cargo de la app: con `owns(PRODUCTS.calculadora)` muestra la calculadora, que llama a `api.calculadora.calcular`. Si el navegador miente sobre el acceso, esa función lo rechaza.

## 8. Referencia

### Las tres direcciones

| Dirección | Ejemplo | Para qué |
| --- | --- | --- |
| App principal | `https://fitness.ateneolearning.store` | El link del producto principal. Es adonde Ateneo devuelve siempre al comprador, con `?ateneo=…&product=…` |
| Entrega de una sección | `https://fitness.ateneolearning.store/calculadora` | El link de ese producto. Es el que lleva su email de entrega y nada más |
| Página de pago y retorno | `https://ateneolearning.store/app-checkout` y `/app-checkout/return` | Las arma Ateneo. La primera es la `url` del pase; la segunda es adonde vuelve Stripe, que devuelve sola a la app. La app nunca las arma ni le pasa a Ateneo una dirección de retorno |

### Las tres rutas

Todas son `POST`, con `Content-Type: application/json`, cuerpo JSON y `Authorization: Bearer <clave>` (con `Bearer` escrito así). Se llaman desde el backend de la app. Toda respuesta es JSON; los errores son `{ "error": "<código>" }`.

La clave es la del deployment de Ateneo (`ORDER_LOOKUP_API_KEY`): una sola, que sirve para las tres rutas y para cualquier oferta. Se comprueba antes de leer el cuerpo: sin clave configurada en Ateneo la respuesta es 503, y con una clave mala 401, aunque el cuerpo también esté mal.

**`POST /api/orders/owned-products`**

Cuerpo: `{ "offerId": "…", "email": "…" }`.

Respuesta 200: `{ "ownedProductIds": string[], "purchasable": [{ "productId", "price", "currency" }] }`. Las dos listas pueden venir vacías: un email que no compró responde 200 con las dos vacías, no un error.

- Un producto está en `purchasable` **si y solo si** pedir su pase devolvería una `url`: la lista y el pase salen de la misma regla. Nunca incluye algo que está en `ownedProductIds`.
- `purchasable` viene vacía entera cuando el comprador no puede comprar nada desde la app: no tiene una compra principal pagada, el Ateneo no tiene los pagos configurados, el principal de la oferta no es una app con link, el mercado donde compró no está vendiendo, o hoy no se puede cobrar en su moneda.

| Estado | Código | Cuándo |
| --- | --- | --- |
| 400 | `invalid_request` | La clave es buena pero `offerId` o `email` faltan, no son texto o están vacíos, el email tiene más de 320 caracteres, o el cuerpo no es un objeto JSON |
| 401 | `unauthorized` | La clave no es la del deployment, o falta la cabecera |
| 503 | `not_configured` | El Ateneo no tiene `ORDER_LOOKUP_API_KEY` configurada |

Un `offerId` que no es de ninguna oferta responde 200 con las dos listas vacías.

**`POST /api/apps/checkout`**

Cuerpo: `{ "offerId": "…", "productId": "…", "email": "…" }`.

Respuesta 200: `{ "owned": true }`, o `{ "url": "…", "expiresAt": 1767225600000 }`.

| Estado | Código | Cuándo | Qué hace la app |
| --- | --- | --- | --- |
| 400 | `invalid_request` | La clave es buena pero `offerId`, `productId` o `email` faltan, no son texto o están vacíos, el email tiene más de 320 caracteres, o el cuerpo no es un objeto JSON | Es un error de la integración |
| 401 | `unauthorized` | La clave no es la del deployment, o falta la cabecera | Revisar la clave |
| 403 | `not_eligible` | Ese email no tiene una compra principal pagada de la oferta: nunca compró, se le reembolsó entera o perdió una disputa, o `offerId` no es de ninguna oferta | Decir que no hay una compra vigente con ese email |
| 409 | `not_available` | El producto no se le vende hoy a ese comprador: no es de la oferta, no es un extra con precio ni la post-compra habilitada en el mercado donde compró, ese mercado no está vendiendo, o el principal de la oferta no es una app con link | No ofrecerlo |
| 409 | `pending_review` | Ya hay un cobro de ese comprador por ese producto retenido para revisión | Decir que su pago anterior está en revisión |
| 409 | `currency_unavailable` | Hoy no se puede cobrar en la moneda de su compra original. No se crea nada | Reintentar más tarde |
| 500 | `unavailable` | Falla inesperada (por ejemplo, Stripe no responde) | Reintentar: el pedido siguiente retoma el mismo |
| 503 | `not_configured` | El Ateneo no tiene `ORDER_LOOKUP_API_KEY` o no tiene los pagos configurados | Avisar a quien administra el Ateneo |

**`POST /api/orders/paid-exists`** (integraciones anteriores)

Es la consulta que usaban las apps antes de `owned-products` y sigue funcionando igual. Cuerpo: `{ "offerId", "email", "productId"? }`. Responde `{ "exists": true | false }`: con `productId`, si ese email tiene acceso a ese producto; sin él, si tiene acceso a **algo** de la oferta, que no es lo mismo que tener el principal. Misma clave y mismos errores que `owned-products`; además responde 400 si `productId` viene y no es texto. Una app nueva no la necesita.

### Qué puede comprar un comprador

Una sola regla decide el pase, la lista `purchasable` y la comprobación previa al cobro, así que no pueden contradecirse. Las comprobaciones corren **en este orden**:

1. El Ateneo tiene los pagos configurados. Si no: `not_configured`.
2. El email tiene una compra principal en estado pagado. Se usa **la más reciente**: su mercado, su idioma, su moneda y los descuentos que desbloqueó. Si no tiene: `not_eligible`.
3. No tiene acceso al producto. Si lo tiene: `{ "owned": true }`.
4. No tiene un cobro de ese producto retenido para revisión. Si lo tiene: `pending_review`.
5. El producto se vende aparte en ese mercado hoy (ver «Configurar en Ateneo», punto 4). Si no: `not_available`.
6. Se puede cobrar en la moneda de esa compra. Si no: `currency_unavailable`. No se cobra en otra moneda.

«Ya lo tiene» y «en revisión» van antes que «se vende ahí»: un producto que el comprador ya tiene responde `{ "owned": true }` aunque hoy no se venda (se le quitó el precio, se pausó el mercado, se deshabilitó la post-compra).

El precio de un extra es el de la tabla de precios del mercado donde compró; el de la post-compra, el de la etapa que ese comprador desbloqueó. Si su compra fue en otra moneda, es ese precio a la cotización del día, redondeado para abajo y sin decimales.

### Reembolsos y disputas

| Situación | Accesos (`ownedProductIds`) | Comprar desde la app |
| --- | --- | --- |
| Principal con reembolso parcial | Los conserva | Puede |
| Principal reembolsada entera o con disputa perdida, con el acceso ya concedido | Los conserva | No: `not_eligible`, y `purchasable` vacía |
| Compró el principal dos veces y se reembolsó la más nueva | Los conserva | Puede, por la compra que sigue pagada |
| Adicional reembolsado con el acceso ya concedido | Lo conserva | `{ "owned": true }` |
| Extra reembolsado que nunca dio acceso | No lo tiene | Puede comprarlo de nuevo |
| Post-compra reembolsada que nunca dio acceso | No la tiene | No: `not_available` |
| Pago pendiente, rechazado o retenido para revisión | No da acceso | En revisión: `pending_review` |

Una compra reembolsada que ya había dado acceso lo conserva: no programes la app para quitar accesos por tu cuenta, mostrá lo que dice `ownedProductIds`.

### Qué pasa del lado de Ateneo con una compra desde la app

- Es un pedido aparte, unido a la compra original. Hereda su email, su moneda, su país y su campaña.
- Se entrega como cualquier compra: un email con solo lo comprado, a la dirección de la compra original (aunque pague otra persona), en el idioma del mercado. La página de esa compra original suma también lo comprado después.
- No dispara Meta Pixel ni Conversions API, ni emails de carrito, de abandono o de oferta.
- Comprar desde la app el producto de post-compra hace que Ateneo deje de ofrecérselo a ese comprador.

## 9. Checklist de integración

**En Ateneo**

- [ ] El producto principal es de tipo app y su link es la dirección de la app, sin parámetros `ateneo` ni `product`.
- [ ] Cada sección premium es un producto de tipo app con su link directo; cada descargable, un e-book con sus archivos en cada idioma.
- [ ] Cada producto a vender tiene precio en los mercados donde se quiere vender (extras) o la post-compra está habilitada y con precio.
- [ ] El Ateneo tiene `ORDER_LOOKUP_API_KEY` configurada y la app la guarda solo en su backend.

**En el backend de la app**

- [ ] `OFFER_ID` y `ORDER_LOOKUP_API_KEY` son variables de Convex, no `VITE_`. `ATENEO_URL` es opcional: sin ella la app usa `https://ateneolearning.store`.
- [ ] Una sola petición a `owned-products` resuelve los accesos.
- [ ] Toda función que devuelve contenido premium comprueba el principal y el producto de esa sección.
- [ ] El pase se pide solo al hacer clic, y su `url` no se guarda ni se registra.

**En el navegador**

- [ ] Entrar exige el id del principal en `ownedProductIds`; cada sección, además el suyo.
- [ ] Los botones muestran el precio y la moneda de `purchasable`; lo que no está en `purchasable` no se ofrece.
- [ ] `{ "owned": true }` refresca los accesos y abre la sección, sin navegar.
- [ ] Antes de navegar se guarda el estado en `sessionStorage`; se navega en la misma pestaña.
- [ ] Al volver se leen `ateneo` y `product`, se sacan de la dirección y **siempre** se vuelve a consultar `owned-products`.
- [ ] El pago de un producto (`paid` o `pending`) se anuncia una sola vez por pestaña, aunque el aviso llegue de nuevo.
- [ ] Con `pending` se reintenta la consulta unos segundos.
- [ ] La interfaz distingue una sección (se desbloquea) de un descargable (llega por email).
- [ ] Los accesos se refrescan al cargar y en `pageshow` con `persisted`, sin consultas duplicadas.

**Comprobaciones propias de la app**

- [ ] Volver con Atrás sin pagar conserva el progreso.
- [ ] Recargar después de pagar no repite el mensaje de éxito.
- [ ] Volver con Atrás después de pagar no repite el mensaje de éxito: la página de pago devuelve a la app con el mismo aviso y la app no lo anuncia de nuevo.
- [ ] Volver con cualquiera de los cuatro avisos recupera el estado.

**Pagos de prueba contra desarrollo**, en un celular y en un escritorio, con emails `dev+<nombre-del-test>@aibaze.agency`:

- [ ] Dos extras distintos y el producto de post-compra, cada uno por separado: se paga, se vuelve con `paid`, se desbloquea solo y llega su email.
- [ ] Tarjeta sin verificación y con 3D Secure; verificación cancelada.
- [ ] Apple Pay y Google Pay donde existan.
- [ ] Tarjeta rechazada y reintento en la misma página.
- [ ] Confirmación demorada: vuelta con `pending` y acceso que aparece solo después.
- [ ] Atrás después de pagar: no se puede pagar de nuevo, y la app no repite el mensaje de éxito.
- [ ] «Volver a la app» sin pagar: vuelta con `cancelled`.

## 10. Que la app se pueda instalar

No forma parte de la venta desde la app, pero es lo que el comprador hace apenas compra: ponerla en la pantalla de inicio del celular. Cuando el producto principal de la compra es una app, Ateneo ya le explica los pasos, con un texto fijo en el idioma del mercado: en la página de la compra (los de su teléfono; en una computadora, los de Android y los de iPhone) y en el email de entrega (los dos). La app no tiene que mostrar nada de eso, pero sí tiene que poder instalarse:

- **Manifiesto web** enlazado en cada página (`<link rel="manifest">`), con `name` y `short_name`, `icons` de 192×192 y 512×512 px (conviene sumar uno `maskable`), `start_url` y `display: "standalone"`.
- **Service worker** registrado. Chrome ya no lo exige para ofrecer la instalación, pero otros navegadores de Android sí, y es lo que permite que la app abra sin conexión.
- **HTTPS** en todas las páginas, como en cualquier subdominio de producción.
- **Android.** Con eso, Chrome ofrece «Instalar» y suma «Instalar app» a su menú. Si la app quiere su propio botón «Instalar», escucha `beforeinstallprompt`, guarda el evento y llama a `prompt()` cuando el comprador lo toca.
- **iPhone y iPad.** La instalación es siempre manual: «Compartir» → «Agregar a Inicio» en Safari. No existe un aviso del sistema ni una forma de abrirlo desde el código. Sumá `<link rel="apple-touch-icon">` (180×180 px) para que el ícono se vea bien. Si la app muestra su propia ayuda, que sea solo cuando no está instalada (`display-mode: standalone` no coincide).
- **Navegadores embebidos.** Un link abierto dentro de otra app (la del correo, Instagram, Facebook) no puede instalar nada. Ateneo le pide al comprador que lo abra primero en Chrome o en Safari.
- **La sesión no se comparte.** En iPhone, la app instalada no comparte cookies ni almacenamiento con Safari: el comprador entra de nuevo la primera vez que la abre desde el ícono. El acceso tiene que poder recuperarse con su email (sección 2).
