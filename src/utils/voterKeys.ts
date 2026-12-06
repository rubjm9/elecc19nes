/** Alfabeto sin 0, O ni Q para evitar confusiones al dictar o leer credenciales (solo ASCII; no incluye ñ). */
export const VOTER_KEY_ALPHABET = '123456789ABCDEFGHIJKLMNPRSTUVWXYZ';
export const VOTER_KEY_LENGTH = 5;

/** Genera una clave aleatoria de 5 caracteres (usa crypto si está disponible). */
export function generateKey(random: () => number = defaultRandom): string {
  let out = '';
  for (let i = 0; i < VOTER_KEY_LENGTH; i++) {
    out += VOTER_KEY_ALPHABET[Math.floor(random() * VOTER_KEY_ALPHABET.length)];
  }
  return out;
}

function defaultRandom(): number {
  const c = (globalThis as { crypto?: { getRandomValues?: (a: Uint32Array) => Uint32Array } }).crypto;
  if (c?.getRandomValues) {
    const buf = new Uint32Array(1);
    c.getRandomValues(buf);
    return buf[0] / 2 ** 32;
  }
  return Math.random();
}

/** Normaliza la clave tecleada: sin espacios y en mayúsculas. */
export function normalizeVoterKey(raw: string): string {
  return raw.replace(/\s+/g, '').toUpperCase();
}

/** true si la clave tiene el formato esperado (evita consultas inútiles en el servidor). */
export function isWellFormedVoterKey(key: string): boolean {
  return key.length === VOTER_KEY_LENGTH && [...key].every((ch) => VOTER_KEY_ALPHABET.includes(ch));
}

/**
 * Genera `count` claves distintas entre sí y distintas de `taken` (claves ya usadas).
 * Lanza un error si no consigue completarlas en un número razonable de intentos.
 */
export function generateUniqueKeys(
  count: number,
  taken: Iterable<string> = [],
  random: () => number = defaultRandom
): string[] {
  const used = new Set(taken);
  const out: string[] = [];
  let attempts = 0;
  const maxAttempts = count * 50 + 100;
  while (out.length < count) {
    if (attempts++ > maxAttempts) throw new Error('No se han podido generar claves únicas');
    const key = generateKey(random);
    if (used.has(key)) continue;
    used.add(key);
    out.push(key);
  }
  return out;
}
