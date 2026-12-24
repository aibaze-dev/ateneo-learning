import { useEffect, useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '@/lib/api.js';
import { COLOR_ROLES } from '../../../shared/purchase-theme.js';

// The delivery email in the editor's preview, as the server writes it for an example purchase:
// with the colors of the form, saved or not, and the brand and links the draft has saved.
// Nothing is sent. `sample` names the store and the product the purchase is of.
export function EmailPreview({ offerId, storeId, style, sample, mode }) {
  // Follow the color picker without asking the server on every movement.
  const wanted = JSON.stringify(Object.fromEntries(COLOR_ROLES.map(role => [role, typeof style?.[role] === 'string' ? style[role] : ''])));
  const [shown, setShown] = useState(wanted);
  useEffect(() => {
    const timer = setTimeout(() => setShown(wanted), 250);
    return () => clearTimeout(timer);
  }, [wanted]);
  const html = useQuery(api.offerCheckout.previewEmail, { offerId, storeId, style: JSON.parse(shown),
    sample: { storeName: String(sample.storeName ?? ''), productName: String(sample.productName ?? ''), price: Number(sample.price) || 0 } });
  return <div className="editor-preview-viewport">
    {html === undefined ? <p className="p-6 text-sm text-muted-foreground" role="status">Preparando el email…</p>
      : !html ? <p className="p-6 text-sm">No se pudo armar el email de este mercado.</p>
      : <div className="editor-preview-canvas" style={{ width: mode === 'mobile' ? 390 : 680, maxWidth: '100%' }}>
        {/* Sandboxed: its links and buttons do nothing here. */}
        <iframe title="Vista previa del email de entrega" sandbox="" srcDoc={html} style={{ width: '100%', height: 760 }} />
      </div>}
  </div>;
}
