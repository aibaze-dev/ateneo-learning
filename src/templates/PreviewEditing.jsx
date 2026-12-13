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
    const section = event.target.closest('[data-editor-section]');
    if (!section) return;
    event.preventDefault();
    event.stopPropagation();
    onSelectSection(section.dataset.editorSection);
  }
  return id => onSelectSection ? {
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
