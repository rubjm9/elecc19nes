import { describe, expect, it } from 'vitest';
import {
  VOTER_KEY_ALPHABET,
  VOTER_KEY_LENGTH,
  generateKey,
  generateUniqueKeys,
  isWellFormedVoterKey,
  normalizeVoterKey,
} from './voterKeys';

describe('claves de votante', () => {
  it('generateKey produce claves del alfabeto y longitud esperados', () => {
    for (let i = 0; i < 200; i++) {
      const key = generateKey();
      expect(key).toHaveLength(VOTER_KEY_LENGTH);
      expect(isWellFormedVoterKey(key)).toBe(true);
      expect([...key].every((c) => VOTER_KEY_ALPHABET.includes(c))).toBe(true);
    }
  });

  it('el alfabeto evita caracteres confundibles', () => {
    for (const c of ['0', 'O', 'Q']) expect(VOTER_KEY_ALPHABET).not.toContain(c);
  });

  it('normalizeVoterKey quita espacios y pasa a mayúsculas', () => {
    expect(normalizeVoterKey(' ab c d1 ')).toBe('ABCD1');
  });

  it('isWellFormedVoterKey rechaza longitudes y caracteres no válidos', () => {
    expect(isWellFormedVoterKey('ABCD')).toBe(false);
    expect(isWellFormedVoterKey('ABCDEF')).toBe(false);
    expect(isWellFormedVoterKey('ABCD0')).toBe(false);
    expect(isWellFormedVoterKey('abcde')).toBe(false);
  });

  it('generateUniqueKeys no repite claves ni usa las ya tomadas', () => {
    const taken = new Set(['AAAAA', 'BBBBB']);
    const keys = generateUniqueKeys(500, taken);
    expect(new Set(keys).size).toBe(500);
    expect(keys.some((k) => taken.has(k))).toBe(false);
  });

  it('generateUniqueKeys esquiva colisiones aunque el generador las produzca', () => {
    // Generador que repite la misma secuencia: primero produce una clave tomada.
    const seq = [0, 0, 0, 0, 0, 0.5, 0.5, 0.5, 0.5, 0.5, 0, 0, 0, 0, 0, 0.9, 0.9, 0.9, 0.9, 0.9];
    let i = 0;
    const random = () => seq[i++ % seq.length];
    const first = VOTER_KEY_ALPHABET[0].repeat(5);
    const keys = generateUniqueKeys(2, [first], random);
    expect(keys).toHaveLength(2);
    expect(keys).not.toContain(first);
    expect(new Set(keys).size).toBe(2);
  });

  it('generateUniqueKeys falla en vez de devolver duplicados si no hay claves libres', () => {
    expect(() => generateUniqueKeys(2, [], () => 0)).toThrow();
  });
});
