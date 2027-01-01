import { Link } from 'react-router-dom';
import { CircleAlert } from 'lucide-react';
import { newProductPath, productPath, productsPath } from '@/lib/panel-routes.js';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { CopyField } from '@/components/CopyLinkButton.jsx';
import { appAddress } from '../../../shared/app-checkout.js';

const LINK = 'underline underline-offset-4';

// What the app of an offer needs to sell from inside: the ids it asks with. Its key is the
// deployment's (ORDER_LOOKUP_API_KEY), which the panel never sees. `offer` is the one the panel
// edits (offers.get) and `products` its products.
export function AppSaleCard({ offer, products }) {
  const main = products.find(product => product.role === 'main');

  return <Card>
    <CardHeader>
      <CardTitle>Venta desde la app</CardTitle>
      <CardDescription>La app de esta oferta puede vender desde adentro lo que cada mercado ya vende aparte: los extras con precio y el producto de post-compra. El comprador paga en una página de Ateneo y vuelve automáticamente a la app.</CardDescription>
    </CardHeader>
    <CardContent className="space-y-6">
      {!appAddress(main) && <p className="flex items-start gap-2 text-sm leading-6">
        <CircleAlert className="mt-1 size-4 shrink-0 text-destructive" aria-hidden="true" />
        <span>{main ? 'El producto principal de esta oferta no es una app con su link.' : 'Esta oferta todavía no tiene producto principal.'} Sin un producto principal de tipo app, con su link, no se puede vender desde la app: a ese link vuelve el comprador después de pagar. <Link className={LINK} to={main ? productPath(offer._id, main._id) : newProductPath(offer._id, 'main')}>{main ? 'Editar el producto principal' : 'Agregar el producto principal'}</Link></span>
      </p>}

      <p className="text-sm leading-6 text-muted-foreground">La app se autentica con la clave del deployment (<code className="font-mono text-xs">ORDER_LOOKUP_API_KEY</code>), la misma para todas las ofertas. Va solo en el backend de la app, como variable de entorno.</p>

      <CopyField label="ID de la oferta" value={offer._id} what="id" of="la oferta" />
      {main
        ? <CopyField label="ID del producto principal" value={main._id} what="id" of="su producto principal" hint="Con este ID la app sabe quién puede entrar." />
        : <div className="space-y-2">
          <p className="text-sm font-medium">ID del producto principal</p>
          <p className="text-sm leading-6 text-muted-foreground">Aparece acá cuando la oferta tenga su producto principal.</p>
        </div>}
      <p className="text-sm leading-6 text-muted-foreground">El ID de cada extra y del producto de post-compra está en la pantalla de ese producto, en <Link className={LINK} to={productsPath(offer._id)}>Productos de la oferta</Link>.</p>
    </CardContent>
  </Card>;
}
