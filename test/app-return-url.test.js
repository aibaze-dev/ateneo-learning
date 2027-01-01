import { describe, expect, it } from 'vitest';
import { APP_NOTICES, appReturnUrl } from '../shared/app-checkout.js';

// The address a buyer goes back to the app with: the one the server gave, plus the notice and
// the product it is about.
describe('the way back to the app', () => {
  it('tells the app one of four things, and which product it is about', () => {
    expect(APP_NOTICES).toEqual(['paid', 'failed', 'pending', 'cancelled']);
    for (const notice of APP_NOTICES) {
      expect(appReturnUrl('https://fitness.example.com', notice, 'p1')).toBe(`https://fitness.example.com/?ateneo=${notice}&product=p1`);
    }
  });

  it('keeps the path, the parameters and the fragment the address already has', () => {
    expect(appReturnUrl('https://fitness.example.com/app/inicio', 'paid', 'p1')).toBe('https://fitness.example.com/app/inicio?ateneo=paid&product=p1');
    expect(appReturnUrl('https://fitness.example.com/app?plan=pro&ref=a%20b', 'failed', 'p1')).toBe('https://fitness.example.com/app?plan=pro&ref=a+b&ateneo=failed&product=p1');
    expect(appReturnUrl('https://fitness.example.com/app#calculadora', 'pending', 'p1')).toBe('https://fitness.example.com/app?ateneo=pending&product=p1#calculadora');
    expect(appReturnUrl('https://fitness.example.com/app?plan=pro#/seccion?tab=2', 'cancelled', 'p1')).toBe('https://fitness.example.com/app?plan=pro&ateneo=cancelled&product=p1#/seccion?tab=2');
  });

  it('writes its own two parameters once, over any the address brought', () => {
    const url = new URL(appReturnUrl('https://fitness.example.com/?ateneo=paid&product=old&plan=pro', 'cancelled', 'p1'));
    expect(url.searchParams.getAll('ateneo')).toEqual(['cancelled']);
    expect(url.searchParams.getAll('product')).toEqual(['p1']);
    expect(url.searchParams.get('plan')).toBe('pro');
    expect(appReturnUrl('https://fitness.example.com', 'paid')).toBe('https://fitness.example.com/?ateneo=paid');
  });

  it('leads nowhere without a web address or with a notice the app does not know', () => {
    for (const address of [null, undefined, '', 'fitness', '/app', 'javascript:alert(1)', 'data:text/html,hola']) {
      expect(appReturnUrl(address, 'paid', 'p1'), String(address)).toBeNull();
    }
    for (const notice of ['', 'ended', 'open', undefined]) expect(appReturnUrl('https://fitness.example.com', notice, 'p1'), String(notice)).toBeNull();
  });
});
