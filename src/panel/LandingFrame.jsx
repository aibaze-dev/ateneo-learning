import { storeLocale } from '../../shared/languages.js';
import PopupPreview from './PopupPreview.jsx';
import { CheckoutView } from '@/storefront/CheckoutPages.jsx';
import { PreviewEditing } from '@/templates/PreviewEditing.jsx';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import ClassicLanding from '@/templates/ClassicLanding.jsx';
import { PostPurchasePreview } from '@/templates/PostPurchaseContent.jsx';
import { POST_PURCHASE_PREVIEW_STAGES } from '../../shared/post-purchase.js';

// A separate viewport makes the preview use the exact public mobile/desktop styles.
const DOCUMENT = '<!doctype html><html lang="en-US"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="preview-root"></div></body></html>';
export default function LandingFrame({ view, mode, target = 'landing', previewRevision = 0, checkoutState = 'ready', postState = 'offer', postAsModal = true, onPostStageChange, onPreviewExtras, onSelectSection }) {
  const [root, setRoot] = useState(null);
  const viewportRef = useRef(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(viewportRef.current);
    return () => observer.disconnect();
  }, []);
  const frameWidth = mode === 'mobile' ? 390 : 1040;
  const scale = size.width ? Math.min(1, size.width / frameWidth) : 1;
  function ready(event) {
    const doc = event.currentTarget.contentDocument;
    doc.documentElement.lang = storeLocale(view.store?.language);
    doc.head.querySelectorAll('[data-preview-style]').forEach(node => node.remove());
    document.querySelectorAll('style, link[rel="stylesheet"]').forEach(node => {
      const copy = node.cloneNode(true);
      copy.setAttribute('data-preview-style', '');
      doc.head.append(copy);
    });
    setRoot(doc.getElementById('preview-root'));
  }
  let screen;
  if (target.startsWith('popup')) {
    screen = <PopupPreview key={`${target}:${previewRevision}`} view={view} target={target} />;
  } else if (target === 'checkout') {
    screen = <>
      <CheckoutView view={view} preview onPreviewExtras={onPreviewExtras} previewState={checkoutState} />
      {checkoutState === 'exit' && <div className="fixed inset-0 z-50 overflow-auto">
        <PopupPreview key={previewRevision} view={view} target="popup-exit-checkout" />
      </div>}
    </>;
  } else if (target === 'landing') {
    screen = <ClassicLanding view={view} />;
  } else {
    const selected = view.previewExtras;
    const purchase = selected ? { ...view, offer: { ...view.offer, upsells: view.offer.upsells.filter(item => selected.includes(item.productId)) } } : view;
    screen = <PostPurchasePreview key={previewRevision} view={purchase} stage={POST_PURCHASE_PREVIEW_STAGES[target]} modal={postAsModal} state={postState} onStageChange={onPostStageChange} />;
  }
  return <div ref={viewportRef} className={`landing-preview-viewport ${mode === 'mobile' ? 'is-mobile' : ''}`}>
    <div className="landing-preview-canvas" style={{ width: frameWidth * scale }}>
      <iframe title={target === 'checkout' ? 'Vista previa de tu checkout' : 'Vista previa de tu landing'} srcDoc={DOCUMENT} onLoad={ready} style={{ width: frameWidth, height: size.height ? size.height / scale : '100%', transform: `scale(${scale})`, transformOrigin: 'top left' }} />
    </div>
    {root && createPortal(<PreviewEditing onSelectSection={onSelectSection}>{screen}</PreviewEditing>, root)}
  </div>;
}
