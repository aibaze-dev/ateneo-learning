import { storeLocale } from '../../../shared/languages.js';
import PopupPreview from './PopupPreview.jsx';
import { PreviewEditing } from '@/storefront/PreviewEditing.jsx';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PostPurchasePreview } from './PostPurchasePreview.jsx';
import { POST_PURCHASE_PREVIEW_STAGES } from '../../../shared/post-purchase.js';

// The checkout's editor preview: /checkout, its popups and /post-purchase.
// A separate viewport makes it use the exact public mobile/desktop styles.
const DOCUMENT = '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="preview-root"></div></body></html>';
export default function CheckoutFrame({ view, mode, target = 'checkout', previewRevision = 0, checkoutState = 'ready', postState = 'offer', postAsModal = true, onPostStageChange, onPreviewExtras, onSelectSection, onTargetChange, onPreviewPay, purchasePrice }) {
  const [root, setRoot] = useState(null);
  const viewportRef = useRef(null);
  const [controls, setControls] = useState(null);
  useEffect(() => {
    root?.ownerDocument.defaultView.scrollTo({ top: 0, behavior: 'instant' });
  }, [root, previewRevision]);
  // Keep the same virtual device at every scale. In the sticky column fit it
  // below the controls as well, so the bottom of a modal remains reachable.
  const [frameWidth, frameHeight] = mode === 'mobile' ? [390, 844] : [1280, 832];
  const [scale, setScale] = useState(1);
  useEffect(() => {
    const viewport = viewportRef.current;
    const panel = viewport.closest('.editor-preview-panel');
    function resize() {
      const style = getComputedStyle(viewport);
      const width = viewport.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      if (!width) return;
      const controlsHeight = viewport.offsetTop + parseFloat(style.paddingTop) + parseFloat(style.paddingBottom);
      const limit = parseFloat(getComputedStyle(panel).maxHeight);
      const height = limit ? Math.max(480, limit - controlsHeight - 2) : frameHeight;
      setScale(Math.min(1, width / frameWidth, height / frameHeight));
    }
    const observer = new ResizeObserver(resize);
    observer.observe(panel);
    observer.observe(viewport);
    window.addEventListener('resize', resize);
    resize();
    return () => { observer.disconnect(); window.removeEventListener('resize', resize); };
  }, [frameWidth, frameHeight]);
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
  if (target.startsWith('post')) {
    const selected = view.previewExtras ?? [];
    const purchase = { ...view, offer: { ...view.offer,
      main: { ...view.offer.main, price: purchasePrice ?? view.offer.main.price },
      upsells: purchasePrice == null ? view.offer.upsells.filter(item => selected.includes(item.productId)) : [],
    } };
    screen = <PostPurchasePreview key={previewRevision} view={purchase}
      stage={POST_PURCHASE_PREVIEW_STAGES[target]} modal={postAsModal} state={postState} controls={controls} onStageChange={onPostStageChange} />;
  } else {
    screen = <PopupPreview key={previewRevision} view={view} target={target} checkoutState={checkoutState}
      onTargetChange={onTargetChange} onPreviewPay={onPreviewPay} onPreviewExtras={onPreviewExtras} />;
  }
  return <>
    <div ref={setControls} />
    <div ref={viewportRef} className="editor-preview-viewport">
      <div className="editor-preview-canvas" style={{ width: frameWidth * scale, height: frameHeight * scale }}>
        <iframe title="Vista previa de tu checkout" srcDoc={DOCUMENT} onLoad={ready} style={{ width: frameWidth, height: frameHeight, transform: `scale(${scale})`, transformOrigin: 'top left' }} />
      </div>
      {root && createPortal(<PreviewEditing onSelectSection={onSelectSection}>{screen}</PreviewEditing>, root)}
    </div>
  </>;
}
