import { storeLocale } from '../../../shared/languages.js';
import PopupPreview from './PopupPreview.jsx';
import { PreviewEditing } from '@/storefront/PreviewEditing.jsx';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PostPurchasePreview } from './PostPurchasePreview.jsx';
import { POST_PURCHASE_PREVIEW_STAGES } from '../../../shared/post-purchase.js';
import { colorFocusCss, colorRow } from './color-roles.js';

// The checkout's editor preview: /checkout, its popups and /post-purchase.
// A separate viewport makes it use the exact public mobile/desktop styles.
// `colorFocus` is the color the seller is editing: what it paints is outlined and brought into
// view, and `onColorTarget` asks for the page that shows it when the current one does not.
const DOCUMENT = '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="preview-root"></div></body></html>';
export default function CheckoutFrame({ view, mode, target = 'checkout', previewRevision = 0, checkoutState = 'ready', postState = 'offer', postAsModal = true, onPostStageChange, onPreviewExtras, onSelectSection, onTargetChange, colorFocus = null, onColorTarget, onPreviewPay, purchasePrice }) {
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
  // The frame shows the editor's own stylesheets. One can arrive, or change, after the frame
  // loaded (a screen opened later): each copy follows its original, without reloading the rest.
  const copies = useRef(new Map());
  function syncStyles(doc) {
    const sources = new Set(document.querySelectorAll('style, link[rel="stylesheet"]'));
    for (const [source, copy] of copies.current) {
      if (sources.has(source) && copy.ownerDocument === doc && copy.isConnected) continue;
      copy.remove();
      copies.current.delete(source);
    }
    for (const source of sources) {
      const copy = copies.current.get(source);
      if (!copy) {
        const added = source.cloneNode(true);
        added.setAttribute('data-preview-style', '');
        doc.head.append(added);
        copies.current.set(source, added);
      } else if (source.tagName === 'STYLE' && copy.textContent !== source.textContent) copy.textContent = source.textContent;
    }
  }
  const [frameDocument, setFrameDocument] = useState(null);
  function ready(event) {
    const doc = event.currentTarget.contentDocument;
    doc.documentElement.lang = storeLocale(view.store?.language);
    doc.head.querySelectorAll('[data-preview-style]').forEach(node => node.remove());
    copies.current.clear();
    syncStyles(doc);
    setFrameDocument(doc);
    setRoot(doc.getElementById('preview-root'));
  }
  useEffect(() => {
    if (!frameDocument) return;
    let frame = 0;
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => syncStyles(frameDocument));
    });
    observer.observe(document.head, { childList: true, subtree: true, characterData: true });
    return () => { observer.disconnect(); cancelAnimationFrame(frame); };
  }, [frameDocument]);
  // What the color being edited paints: outlined, and scrolled into view once per page.
  const pointed = useRef('');
  useEffect(() => {
    const doc = root?.ownerDocument;
    if (!doc) return;
    let style = doc.head.querySelector('style[data-color-focus]');
    if (!style) {
      style = doc.createElement('style');
      style.setAttribute('data-color-focus', '');
      doc.head.append(style);
    }
    style.textContent = colorFocusCss(colorFocus);
    const row = colorRow(colorFocus);
    if (!row?.marks.length) { pointed.current = ''; return; }
    const frame = requestAnimationFrame(() => {
      // A browser that does not read one of the selectors still finds the others.
      const first = row.marks.map(mark => { try { return doc.querySelector(mark); } catch { return null; } }).find(Boolean);
      const here = `${colorFocus}:${target}:${previewRevision}`;
      if (first && pointed.current !== here) {
        pointed.current = here;
        first.scrollIntoView({ block: 'center', behavior: 'smooth' });
      } else if (!first && target !== row.target && pointed.current !== colorFocus) {
        // Ask once: a market without that page keeps the one it shows.
        pointed.current = colorFocus;
        onColorTarget?.(row.target);
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [root, colorFocus, target, previewRevision]); // eslint-disable-line react-hooks/exhaustive-deps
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
