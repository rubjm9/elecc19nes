import { describe, expect, test } from 'vitest';
import { getElectionsOrdered, moveWithinPrevista, validateElectionReorder } from './electionOrdering';

const ts = (ms: number) => ({ toMillis: () => ms });
const mk = (id: string, status: string, ms = 0) => ({ id, status, createdAt: ts(ms) });

const elections = {
  a: mk('a', 'Cerrada', 1),
  b: mk('b', 'Prevista', 2),
  c: mk('c', 'Abierta', 3),
  d: mk('d', 'Prevista', 4),
  e: mk('e', 'Prevista', 5),
};
const order = ['a', 'b', 'c', 'd', 'e'];

describe('getElectionsOrdered', () => {
  test('usa electionOrder y deja al final las que no figuran, por fecha', () => {
    const list = getElectionsOrdered(elections, ['c', 'a']);
    expect(list.map((e) => e.id)).toEqual(['c', 'a', 'b', 'd', 'e']);
  });
  test('sin electionOrder, por fecha de creación', () => {
    expect(getElectionsOrdered(elections, null).map((e) => e.id)).toEqual(order);
  });
});

describe('validateElectionReorder', () => {
  test('acepta mover solo elecciones Prevista entre sus huecos', () => {
    expect(validateElectionReorder(elections, order, ['a', 'e', 'c', 'b', 'd'])).toBe('OK');
    expect(validateElectionReorder(elections, order, order)).toBe('OK');
  });

  test('rechaza mover una elección abierta o cerrada', () => {
    expect(validateElectionReorder(elections, order, ['b', 'a', 'c', 'd', 'e'])).toBe('ORDER_LOCKED');
    expect(validateElectionReorder(elections, order, ['a', 'b', 'd', 'c', 'e'])).toBe('ORDER_LOCKED');
  });

  test('rechaza lo que no es una permutación del orden actual', () => {
    expect(validateElectionReorder(elections, order, ['a', 'b', 'c', 'd'])).toBe('INVALID_ORDER');
    expect(validateElectionReorder(elections, order, ['a', 'b', 'c', 'd', 'd'])).toBe('INVALID_ORDER');
    expect(validateElectionReorder(elections, order, ['a', 'b', 'c', 'd', 'zzz'])).toBe('INVALID_ORDER');
    expect(validateElectionReorder(elections, order, 'abcde')).toBe('INVALID_ORDER');
    expect(validateElectionReorder(elections, order, ['a', 'b', 'c', 'd', 5])).toBe('INVALID_ORDER');
  });

  test('parte del orden efectivo cuando electionOrder falta o está incompleto', () => {
    expect(validateElectionReorder(elections, null, ['a', 'd', 'c', 'b', 'e'])).toBe('OK');
    expect(validateElectionReorder(elections, ['c'], ['c', 'a', 'e', 'd', 'b'])).toBe('OK');
    expect(validateElectionReorder(elections, ['c'], ['c', 'e', 'd', 'b', 'a'])).toBe('ORDER_LOCKED');
  });
});

describe('moveWithinPrevista', () => {
  const status = Object.fromEntries(Object.values(elections).map((e) => [e.id, e.status]));

  test('intercambia posiciones solo entre las Prevista, sin mover las demás', () => {
    expect(moveWithinPrevista(order, status, 'e', 'b')).toEqual(['a', 'e', 'c', 'b', 'd']);
    expect(moveWithinPrevista(order, status, 'b', 'e')).toEqual(['a', 'd', 'c', 'e', 'b']);
  });

  test('el resultado siempre lo valida el servidor', () => {
    const next = moveWithinPrevista(order, status, 'e', 'b');
    expect(next).not.toBeNull();
    expect(validateElectionReorder(elections, order, next)).toBe('OK');
  });

  test('no mueve elecciones abiertas o cerradas ni a sí misma', () => {
    expect(moveWithinPrevista(order, status, 'a', 'b')).toBeNull();
    expect(moveWithinPrevista(order, status, 'b', 'c')).toBeNull();
    expect(moveWithinPrevista(order, status, 'c', 'd')).toBeNull();
    expect(moveWithinPrevista(order, status, 'b', 'b')).toBeNull();
    expect(moveWithinPrevista(order, status, 'x', 'b')).toBeNull();
  });
});
