import { useQuery } from 'convex/react';
import business from '@/config/businessData.json';
import { api } from '@/lib/api.js';
import CurrencySelect from '@/components/CurrencySelect.jsx';
import { Field } from '@/components/Field.jsx';
import { Input } from '@/components/ui/input';
import { NativeSelect } from '@/components/ui/native-select';
import { STORE_LANGUAGES } from '../../shared/languages.js';
import { storeCurrencies } from '../../shared/currencies.js';
import { sentSubdomain, typedSubdomain } from '../../shared/subdomain.js';

// The currencies a store can charge in, and the one each language suggests.
export function useMarketCurrencies() {
  const verification = useQuery(api.currencies.status, {});
  const currencies = storeCurrencies(verification?.codes);
  const suggested = code => {
    const currency = STORE_LANGUAGES.find(language => language.code === code)?.currency;
    return currencies.some(row => row.code === currency) ? currency : business.currency;
  };
  return { ready: verification !== undefined, currencies, suggested };
}

// A market as its form holds it: `{ language, currency, subdomain }`. An empty currency follows
// the language until the seller picks one.
export const marketCurrency = (market, suggested) => market.currency || suggested(market.language);
export function marketArgs(market, suggested) {
  const subdomain = sentSubdomain(market.subdomain);
  return { language: market.language, currency: marketCurrency(market, suggested), ...(subdomain ? { subdomain } : {}) };
}

// What a market is opened with: its language, its currency and, if the seller already knows
// it, its address. The first market of an offer and every one opened later ask for the same.
export function MarketFields({ market, onChange, currencies, suggested, disabled = false }) {
  return <>
    <Field label="Idioma" hint="La tienda muestra la oferta en este idioma. No se cambia después.">{props => <NativeSelect {...props} value={market.language} onChange={event => onChange({ language: event.target.value })} disabled={disabled} required>
      {STORE_LANGUAGES.map(({ code, name, flag, nativeName }) => <option key={code} value={code}>{flag} {name}{nativeName !== name ? ` · ${nativeName}` : ''}</option>)}
    </NativeSelect>}</Field>
    <Field label="Moneda" hint="Los precios de la tienda se muestran y se cobran en esta moneda. No se cambia después.">{props => <CurrencySelect {...props} currencies={currencies} value={marketCurrency(market, suggested)} onChange={currency => onChange({ currency })} required disabled={disabled} />}</Field>
    <Field label="Subdominio (opcional)" className="sm:col-span-2" hint="La dirección pública de la tienda. Letras sin acentos, números y guiones. Podés definirlo después en su configuración.">{props => <Input {...props} value={market.subdomain} onChange={event => onChange({ subdomain: typedSubdomain(event.target.value) })} maxLength={63} autoCapitalize="none" spellCheck={false} disabled={disabled} />}</Field>
  </>;
}
