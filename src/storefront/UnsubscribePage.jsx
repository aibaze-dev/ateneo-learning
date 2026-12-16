import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery } from 'convex/react';
import { LoaderCircle } from 'lucide-react';
import { api } from '@/lib/api.js';
import { Button } from '@/components/ui/button';
import { ErrorAlert, PageSkeleton } from '@/components/Field.jsx';
import { PurchaseLanding, PurchaseSection } from '@/storefront/PostPurchaseContent.jsx';
import { offerEmailCopy } from '../../shared/purchase-copy.js';
import { browserLanguage } from '../../shared/languages.js';
import { storefrontCopy } from '../../shared/storefront-copy.js';
import { useStoreDocument } from './useStoreDocument.js';

// Where the «unsubscribe» link of the promotional emails leads. It asks first: mail clients and
// antivirus open the links of an email on their own.
export default function UnsubscribePage() {
  const [params] = useSearchParams();
  const id = params.get('id') || '';
  const data = useQuery(api.postPurchaseEmails.unsubscribePage, { id });
  const unsubscribe = useMutation(api.postPurchaseEmails.unsubscribe);
  async function stop() { if (!await unsubscribe({ id })) throw new Error('unknown email'); }
  return <UnsubscribeView data={data} onStop={stop} />;
}

// The page itself: `data` undefined while loading, null when the link is not one of ours.
export function UnsubscribeView({ data, onStop }) {
  const language = data?.presentation.language || browserLanguage();
  const copy = offerEmailCopy(language);
  const fallback = storefrontCopy(language);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useStoreDocument({ language, title: copy.pageTitle });
  async function confirm() {
    if (busy) return;
    setBusy(true); setError('');
    try { await onStop(); } catch { setError(copy.pageError); } finally { setBusy(false); }
  }
  const title = data === undefined ? fallback.loading : data ? copy.pageTitle : fallback.unavailableTitle;
  return <PurchaseLanding presentation={{ ...data?.presentation, language }} storeName={data?.storeName} title={title}>
    <PurchaseSection><div className="purchase-notice offer-page grid gap-5">
      {data === undefined ? <PageSkeleton label={fallback.loading} />
        : !data ? <p role="status">{fallback.errorText}</p>
        : data.stopped ? <p role="status">{copy.pageDone}</p>
        : <>
          <p>{copy.pageText}</p>
          <ErrorAlert>{error}</ErrorAlert>
          <Button type="button" size="lg" className="h-auto min-h-12 justify-self-center whitespace-normal" onClick={confirm} disabled={busy}>{busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}{copy.unsubscribe}</Button>
        </>}
    </div></PurchaseSection>
  </PurchaseLanding>;
}
