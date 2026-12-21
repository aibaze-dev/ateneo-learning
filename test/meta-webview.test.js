import { runInNewContext } from 'node:vm';
import { expect, it, vi } from 'vitest';
import { customDocument, customPriceValues, LANDING_ERROR_MESSAGE } from '../shared/custom-landing.js';

const gone = 'Error invoking postMessage: Java object is gone';

it.each([true, false])('leaves native Meta logging intact and opens checkout once (monitor=%s)', monitor => {
  const html = customDocument({
    html: '<a href="/checkout">Comprar</a>', language: 'es', monitor,
    values: customPriceValues({ price: 100, currency: 'USD' }),
  });
  const native = { postMessage: vi.fn(() => { throw new Error(gone); }) };
  const parent = { postMessage: vi.fn() };
  const handlers = {};
  const listen = (type, fn) => { handlers[type] = fn; };
  const standard = vi.fn();
  const win = {
    navigationPerformanceLoggerJavascriptInterface: native,
    document: { readyState: 'loading' }, postMessage: standard, addEventListener: listen,
  };
  for (const [, script] of html.matchAll(/<script>([\s\S]*?)<\/script>/g)) {
    runInNewContext(script, { window: win, document: { addEventListener: listen }, parent });
  }
  handlers.load?.();
  expect(win.navigationPerformanceLoggerJavascriptInterface).toBe(native);
  expect(win.postMessage).toBe(standard);
  expect(() => native.postMessage('sample')).toThrow(gone);
  const error = { message: gone, lineno: 2, colno: 7, preventDefault: vi.fn() };
  handlers.error?.(error);
  expect(error.preventDefault).not.toHaveBeenCalled();
  if (monitor) expect(parent.postMessage).toHaveBeenCalledWith({
    type: LANDING_ERROR_MESSAGE, kind: 'webview-postmessage', line: 2, column: 7, message: gone,
  }, '*');
  expect(parent.postMessage).toHaveBeenCalledTimes(monitor ? 1 : 0);

  handlers.click({ target: { closest: () => ({ getAttribute: () => '/checkout' }) }, preventDefault: vi.fn() });
  expect(parent.postMessage).toHaveBeenCalledTimes(monitor ? 2 : 1);
  expect(parent.postMessage).toHaveBeenLastCalledWith({ type: 'ateneo:checkout' }, '*');
});
