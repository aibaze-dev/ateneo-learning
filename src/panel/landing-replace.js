// The classic landing belongs to the whole offer; a custom one is pasted HTML for one language.
// Both answer at the store's address: while the custom one of a language is published, its
// stores show it in place of the classic one, which stays published for the other languages
// and comes back when the custom one is unpublished. The panel says so before the seller clicks.
const typeOf = row => row.template === 'quiz' || row.template === 'custom' ? row.template : 'classic';
const isLive = row => Boolean(typeOf(row) === 'custom' ? row.customPublicationId : row.published);
const live = (rows, type) => rows.some(row => typeOf(row) === type && isLive(row));

// The landing that stops showing at the address when `type` is published: only a custom
// landing takes the place of the classic one.
export const replacedBy = (rows, type) => (type === 'custom' && live(rows, 'classic') ? 'classic' : null);
// The landing that keeps showing at the address although `type` is published: the classic
// one stays behind a published custom one.
export const hiddenBy = (rows, type) => (type === 'classic' && live(rows, 'custom') ? 'custom' : null);
const landingName = type => type === 'classic' ? 'clásica' : 'custom';
export const replaceLabel = other => `Publicar en lugar de la ${landingName(other)}`;
