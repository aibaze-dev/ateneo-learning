// Where a visitor is, to the currency they pay in (ISO 3166-1 alpha-2 to ISO 4217). A visitor
// elsewhere is charged in theirs, when Stripe can charge the account's customers in it and the
// day has a rate for it (convex/fx.ts): otherwise in the store's own.
const BY_CURRENCY = {
  EUR: 'AD AT BE BG CY DE EE ES FI FR GR HR IE IT LT LU LV MC ME MT NL PT SI SK SM VA XK AX BL GF GP MF MQ PM RE YT TF',
  USD: 'US AS BQ EC FM GU IO MH MP PR PW SV TC TL UM VG VI',
  GBP: 'GB GG IM JE GS', AUD: 'AU CC CX HM KI NF NR TV', NZD: 'NZ CK NU PN TK', DKK: 'DK FO GL', NOK: 'NO BV SJ', CHF: 'CH LI',
  XOF: 'BJ BF CI GW ML NE SN TG', XAF: 'CM CF TD CG GQ GA', XCD: 'AG AI DM GD KN LC MS VC', XPF: 'PF NC WF', XCG: 'CW SX',
  ILS: 'IL PS', MAD: 'MA EH',
  AED: 'AE', AFN: 'AF', ALL: 'AL', AMD: 'AM', AOA: 'AO', ARS: 'AR', AWG: 'AW', AZN: 'AZ', BAM: 'BA', BBD: 'BB', BDT: 'BD', BHD: 'BH',
  BIF: 'BI', BMD: 'BM', BND: 'BN', BOB: 'BO', BRL: 'BR', BSD: 'BS', BTN: 'BT', BWP: 'BW', BYN: 'BY', BZD: 'BZ', CAD: 'CA', CDF: 'CD',
  CLP: 'CL', CNY: 'CN', COP: 'CO', CRC: 'CR', CUP: 'CU', CVE: 'CV', CZK: 'CZ', DJF: 'DJ', DOP: 'DO', DZD: 'DZ', EGP: 'EG', ERN: 'ER',
  ETB: 'ET', FJD: 'FJ', FKP: 'FK', GEL: 'GE', GHS: 'GH', GIP: 'GI', GMD: 'GM', GNF: 'GN', GTQ: 'GT', GYD: 'GY', HKD: 'HK', HNL: 'HN',
  HTG: 'HT', HUF: 'HU', IDR: 'ID', INR: 'IN', IQD: 'IQ', IRR: 'IR', ISK: 'IS', JMD: 'JM', JOD: 'JO', JPY: 'JP', KES: 'KE', KGS: 'KG',
  KHR: 'KH', KMF: 'KM', KPW: 'KP', KRW: 'KR', KWD: 'KW', KYD: 'KY', KZT: 'KZ', LAK: 'LA', LBP: 'LB', LKR: 'LK', LRD: 'LR', LSL: 'LS',
  LYD: 'LY', MDL: 'MD', MGA: 'MG', MKD: 'MK', MMK: 'MM', MNT: 'MN', MOP: 'MO', MRU: 'MR', MUR: 'MU', MVR: 'MV', MWK: 'MW', MXN: 'MX',
  MYR: 'MY', MZN: 'MZ', NAD: 'NA', NGN: 'NG', NIO: 'NI', NPR: 'NP', OMR: 'OM', PAB: 'PA', PEN: 'PE', PGK: 'PG', PHP: 'PH', PKR: 'PK',
  PLN: 'PL', PYG: 'PY', QAR: 'QA', RON: 'RO', RSD: 'RS', RUB: 'RU', RWF: 'RW', SAR: 'SA', SBD: 'SB', SCR: 'SC', SDG: 'SD', SEK: 'SE',
  SGD: 'SG', SHP: 'SH', SLE: 'SL', SOS: 'SO', SRD: 'SR', SSP: 'SS', STN: 'ST', SYP: 'SY', SZL: 'SZ', THB: 'TH', TJS: 'TJ', TMT: 'TM',
  TND: 'TN', TOP: 'TO', TRY: 'TR', TTD: 'TT', TWD: 'TW', TZS: 'TZ', UAH: 'UA', UGX: 'UG', UYU: 'UY', UZS: 'UZ', VES: 'VE', VND: 'VN',
  VUV: 'VU', WST: 'WS', YER: 'YE', ZAR: 'ZA', ZMW: 'ZM', ZWG: 'ZW',
};
const CURRENCY_OF = Object.fromEntries(Object.entries(BY_CURRENCY).flatMap(([currency, countries]) => countries.split(' ').map(country => [country, currency])));

export const COUNTRIES = Object.keys(CURRENCY_OF);
export const COUNTRY_CURRENCIES = Object.keys(BY_CURRENCY);

// The currency of a visitor's country, or undefined for a code that is no country's.
export const countryCurrency = country => (typeof country === 'string' && Object.hasOwn(CURRENCY_OF, country.toUpperCase()) ? CURRENCY_OF[country.toUpperCase()] : undefined);

// A country's code as it is kept on an order, or undefined for anything that is no country's.
export const countryCode = country => (countryCurrency(country) ? country.toUpperCase() : undefined);

// Exchange rates older than this price nothing: everyone then pays in the store's currency.
export const RATES_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
