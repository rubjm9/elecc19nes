import { describe, expect, it } from 'vitest';
import { claimsMatchVoter, identityLost } from './voterIdentity';

const expected = { sessionId: 's1', memberId: 'm1', voterKey: 'ABCDE' };

describe('claimsMatchVoter', () => {
  it('acepta los claims del votante que canjeó la clave', () => {
    expect(claimsMatchVoter({ role: 'voter', ...expected }, expected)).toBe(true);
  });

  it('rechaza un token sin refrescar (sin claims)', () => {
    expect(claimsMatchVoter({}, expected)).toBe(false);
    expect(claimsMatchVoter(null, expected)).toBe(false);
  });

  it('rechaza claims de otro miembro, otra clave u otra sesión', () => {
    expect(claimsMatchVoter({ role: 'voter', ...expected, memberId: 'm2' }, expected)).toBe(false);
    expect(claimsMatchVoter({ role: 'voter', ...expected, voterKey: 'ZZZZZ' }, expected)).toBe(false);
    expect(claimsMatchVoter({ role: 'voter', ...expected, sessionId: 's2' }, expected)).toBe(false);
  });

  it('rechaza un rol distinto de votante', () => {
    expect(claimsMatchVoter({ role: 'admin', ...expected }, expected)).toBe(false);
  });
});

describe('identityLost', () => {
  it('no hay identidad esperada: nada que perder', () => {
    expect(identityLost(null, null)).toBe(false);
    expect(identityLost(null, 'u1')).toBe(false);
  });

  it('misma sesión de Auth: se conserva', () => {
    expect(identityLost('u1', 'u1')).toBe(false);
  });

  it('otra pestaña cerró sesión o entró otra persona: se pierde', () => {
    expect(identityLost('u1', null)).toBe(true);
    expect(identityLost('u1', 'u2')).toBe(true);
  });
});
