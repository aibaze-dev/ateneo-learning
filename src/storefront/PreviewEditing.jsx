import { createContext, useContext } from 'react';
import { CHECKOUT_SECTIONS } from '../../shared/checkout-sections.js';

const PreviewEditingContext = createContext(null);

// Only the checkout's editor supplies this callback: there, clicking a marked part of the
// preview opens the section that edits it. Public pages keep their normal links and controls.
export function PreviewEditing({ onSelectSection, children }) {
  return <PreviewEditingContext.Provider value={onSelectSection}>
    {children}
  </PreviewEditingContext.Provider>;
}

export function usePreviewSection() {
  const onSelectSection = useContext(PreviewEditingContext);
  function select(event) {
    if (event.target.closest('video, iframe, .purchase-unmute, .wheel-media')) return;
    const section = event.target.closest('[data-editor-section]');
    if (!section) return;
    event.preventDefault();
    event.stopPropagation();
    onSelectSection(section.dataset.editorSection);
  }
  // A part that names no section of the editor stays as it is on the public page.
  return id => onSelectSection && CHECKOUT_SECTIONS[id] ? {
    'data-editor-section': id,
    tabIndex: 0,
    role: 'button',
    title: `Editar: ${CHECKOUT_SECTIONS[id][1]}`,
    'aria-label': `Editar: ${CHECKOUT_SECTIONS[id][1]}`,
    'aria-labelledby': undefined,
    onClickCapture: select,
    onKeyDownCapture: event => {
      if (event.key === 'Enter' || event.key === ' ') select(event);
    },
  } : {};
}
