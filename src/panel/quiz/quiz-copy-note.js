// What the seller reads after a market's quiz was copied from the original market's
// (`quizzes.createFromOriginal`). Empty when nothing was copied.
export function quizCopyNote({ created, published, kept }) {
  if (!created) return '';
  if (published) return 'Quiz copiado y publicado en este mercado.';
  if (kept) return `Quiz copiado como borrador: ${kept} ${kept === 1 ? 'texto quedó' : 'textos quedaron'} sin traducir. Revisalo y publicalo.`;
  return 'Quiz copiado como borrador. Revisalo y publicalo.';
}
