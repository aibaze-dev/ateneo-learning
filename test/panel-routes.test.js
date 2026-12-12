import { describe, expect, it } from 'vitest';
import { storeSwitchPath } from '../src/lib/panel-routes.js';

describe('switching store context', () => {
  it.each(['analiticas', 'precios', 'landings', 'landing', 'quiz', 'custom', 'checkout', 'contactos', 'cobros', 'fallidos', 'configuracion'])("keeps the %s section in the selected store", section => {
    expect(storeSwitchPath(`/panel/tiendas/first/${section}`, 'second')).toBe(`/panel/tiendas/second/${section}`);
  });
  it.each(['/panel/global', '/panel/ofertas', '/panel/ofertas/nueva', '/panel/ofertas/offer1/productos', '/panel/ofertas/offer1/productos/product123', '/panel/tiendas/first'])('opens the store home from %s', path => {
    expect(storeSwitchPath(path, 'second')).toBe('/panel/tiendas/second');
  });
});
