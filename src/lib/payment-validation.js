// Checkout can return only a localized message and code: null. Match whole
// field validations, never a generic word like "card" or "incomplete".
const cardValidationCodes = new Set([
  'validation_error', 'incomplete_number', 'incomplete_expiry', 'incomplete_cvc', 'incomplete_zip',
  'invalid_number', 'invalid_expiry_month', 'invalid_expiry_year', 'invalid_cvc', 'invalid_zip',
  'incorrect_number', 'incorrect_cvc', 'expired_card',
]);
const cardValidationMessages = [
  /^(?:el (?:número|código de seguridad)|la fecha de (?:caducidad|vencimiento|expiración)) de (?:tu|su|la) tarjeta (?:está incomplet|es incorrect|es inválid|no es válid)[oa]\.?$/i,
  /^el código de seguridad está incompleto\.?$/i,
  /^votre (?:numéro de carte|code de sécurité|date d'expiration) est (?:incomplet|incomplète|incorrecte?|invalide)\.?$/i,
  /^(?:le code de sécurité|la date d'expiration) de votre carte est (?:incomplet|incomplète|incorrecte?|invalide)\.?$/i,
  /^your card(?: number|'s (?:expiration date|expiry date|security code)) is (?:incomplete|incorrect|invalid|not valid)\.?$/i,
  /^your card's expiration year is in the past\.?$/i,
  /^(?:o (?:número|código de segurança)|a data de validade) do (?:seu )?cartão (?:está|é) (?:incomplet|incorret|inválid)[oa]\.?$/i,
];

export function paymentDataInvalid(error) {
  if (error?.type === 'validation_error') return true;
  if (error?.type && error.type !== 'card_error') return false;
  if (error?.code != null) return cardValidationCodes.has(error.code);
  const message = typeof error?.message === 'string' ? error.message.trim().replaceAll('’', "'") : '';
  return cardValidationMessages.some(pattern => pattern.test(message));
}
