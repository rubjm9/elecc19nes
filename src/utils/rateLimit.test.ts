import { describe, expect, it } from 'vitest';
import { isRateLimited, registerFailure } from './rateLimit';

const WINDOW = 15 * 60 * 1000;

describe('límite de intentos fallidos', () => {
  it('sin historial no bloquea', () => {
    expect(isRateLimited(undefined, 0, WINDOW, 10)).toBe(false);
  });

  it('bloquea al alcanzar el máximo dentro de la ventana', () => {
    let state = registerFailure(undefined, 1000, WINDOW);
    for (let i = 1; i < 10; i++) state = registerFailure(state, 1000 + i, WINDOW);
    expect(state.count).toBe(10);
    expect(isRateLimited(state, 2000, WINDOW, 10)).toBe(true);
    expect(isRateLimited({ ...state, count: 9 }, 2000, WINDOW, 10)).toBe(false);
  });

  it('la ventana caduca y el contador se reinicia', () => {
    const state = { count: 10, windowStart: 0 };
    expect(isRateLimited(state, WINDOW, WINDOW, 10)).toBe(false);
    expect(registerFailure(state, WINDOW + 5, WINDOW)).toEqual({ count: 1, windowStart: WINDOW + 5 });
  });

  it('dentro de la ventana conserva el inicio', () => {
    expect(registerFailure({ count: 3, windowStart: 100 }, 200, WINDOW)).toEqual({ count: 4, windowStart: 100 });
  });
});
