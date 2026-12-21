// Labels shared by the sales panel and the Discord alert.
export const PANEL_LOCALE = 'es-AR';

let countries;
export function formatCountry(code) {
  countries ??= new Intl.DisplayNames(PANEL_LOCALE, { type: 'region' });
  return countries.of(code);
}

export const platformLabels = {
  devices: { mobile: 'Celular', desktop: 'Computadora', tablet: 'Tablet' },
  systems: { ios: 'iPhone', ipados: 'iPad', android: 'Android', windows: 'Windows', macos: 'macOS', chromeos: 'ChromeOS', linux: 'Linux', other: 'Otro' },
  browsers: { facebook: 'Facebook', instagram: 'Instagram', chrome: 'Chrome', safari: 'Safari', edge: 'Edge', firefox: 'Firefox', other: 'Otro' },
};

/** @param {{ operatingSystem?: keyof typeof platformLabels.systems, browser?: keyof typeof platformLabels.browsers }} platform */
export function formatPlatform({ operatingSystem, browser }) {
  return [platformLabels.systems[operatingSystem], platformLabels.browsers[browser]].filter(Boolean).join(' · ') || 'Sin identificar';
}
