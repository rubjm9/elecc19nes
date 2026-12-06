/** Estado de un contador de intentos fallidos en una ventana de tiempo fija. */
export interface RateLimitState {
  count: number;
  windowStart: number;
}

/** ¿Está bloqueado ahora? (ventana vigente y fallos >= máximo) */
export function isRateLimited(state: RateLimitState | undefined, now: number, windowMs: number, max: number): boolean {
  if (!state) return false;
  if (now - state.windowStart >= windowMs) return false;
  return state.count >= max;
}

/** Estado tras registrar un fallo (reinicia la ventana si ha caducado). */
export function registerFailure(state: RateLimitState | undefined, now: number, windowMs: number): RateLimitState {
  if (!state || now - state.windowStart >= windowMs) return { count: 1, windowStart: now };
  return { count: state.count + 1, windowStart: state.windowStart };
}
