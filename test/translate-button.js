// A translator replaces the actual text node, leaving React's old reference detached.
export function translateButton(button) {
  const text = document.createTreeWalker(button, NodeFilter.SHOW_TEXT).nextNode();
  const translation = document.createElement('font');
  translation.textContent = 'Translated label';
  text.replaceWith(translation);
}
