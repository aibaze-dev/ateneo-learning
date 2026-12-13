import { Input } from './ui/input';
import { amountHint } from '@/lib/format.js';
import { currencyDigits } from '../../shared/currencies.js';

// An amount typed in a store's currency, as text: `typedAmount` (lib/format.js) reads it.
export default function AmountInput({ currency, value, onChange, ...props }) {
  return <Input {...props} inputMode="decimal" placeholder={currencyDigits(currency) ? '0.00' : '0'} title={amountHint(currency)} value={value ?? ''} onChange={event => onChange(event.target.value)} />;
}
