import { describe, expect, it, vi } from 'vitest';
import { loadRequired } from '../src/lib/stale-build.js';

describe('page opened before a deploy', () => {
  function fakeWindow() {
    const storage = new Map();
    return {
      sessionStorage: { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, value) },
      location: { reload: vi.fn() },
    };
  }

  it('reloads once for a missing required chunk even without a URL and preserves the original failure', async () => {
    const win = fakeWindow();
    const error = new TypeError('Importing a module script failed.');
    const missing = () => Promise.reject(error);
    await expect(loadRequired(missing, win)).rejects.toBe(error);
    expect(win.location.reload).toHaveBeenCalledTimes(1);
    await expect(loadRequired(missing, win)).rejects.toBe(error);
    expect(win.location.reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload on success or risk a reload loop when storage is blocked', async () => {
    const win = fakeWindow();
    await expect(loadRequired(async () => 'screen', win)).resolves.toBe('screen');
    win.sessionStorage.setItem = () => { throw Error('Blocked'); };
    await expect(loadRequired(async () => { throw Error('Missing locale'); }, win)).rejects.toThrow('Missing locale');
    expect(win.location.reload).not.toHaveBeenCalled();
  });
});
