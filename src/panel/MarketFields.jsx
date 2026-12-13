import { Field } from '@/components/Field.jsx';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { STORE_LANGUAGES } from '../../shared/languages.js';
import { BASE_CURRENCY } from '../../shared/currencies.js';
import { sentSubdomain, typedSubdomain } from '../../shared/subdomain.js';

// A market as its form holds it: `{ language, subdomain }`.
export function marketArgs(market) {
  const subdomain = sentSubdomain(market.subdomain);
  return { language: market.language, ...(subdomain ? { subdomain } : {}) };
}

// What a market is opened with: its language and, if the seller already knows it, its address.
// The first market of an offer and every one opened later ask for the same. `taken` are the
// languages the offer already sells in: it has one market in each.
export function MarketFields({ market, onChange, taken = [], disabled = false }) {
  return <>
    <Field label="Idioma" className="sm:col-span-2" hint={`La tienda muestra la oferta en este idioma. No se cambia después. Sus precios se cargan en ${BASE_CURRENCY}: en el checkout, quien compra desde otro país puede pagar en su moneda.`}>{props => <NativeSelect {...props} value={market.language} onChange={event => onChange({ language: event.target.value })} disabled={disabled} required>
      {STORE_LANGUAGES.map(({ code, name, flag, nativeName }) => <option key={code} value={code} disabled={taken.includes(code)}>{flag} {name}{nativeName !== name ? ` · ${nativeName}` : ''}{taken.includes(code) ? ' (ya abierto)' : ''}</option>)}
    </NativeSelect>}</Field>
    <Field label="Subdominio (opcional)" className="sm:col-span-2" hint="La dirección pública de la tienda. Letras sin acentos, números y guiones. Podés definirlo después en su configuración.">{props => <Input {...props} value={market.subdomain} onChange={event => onChange({ subdomain: typedSubdomain(event.target.value) })} maxLength={63} autoCapitalize="none" spellCheck={false} disabled={disabled} />}</Field>
  </>;
}
