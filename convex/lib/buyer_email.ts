import { emailKey } from '../../shared/limits.js';
export { emailKey };

// Fields to patch onto an order so its buyer is also searchable by `emailKey`.
export function buyerFields(buyer: { email: string; name: string }) {
  return { buyer, buyerEmailKey: emailKey(buyer.email) };
}
