/**
 * Comprobaciones de identidad en equipos compartidos (un votante cierra sesión y otro entra con
 * su clave en el mismo navegador). Son puras para poder probarlas sin Firebase.
 */

export interface VoterClaimsExpectation {
  sessionId: string;
  memberId: string;
  voterKey: string;
}

/**
 * ¿El token refrescado lleva exactamente los claims del votante que acaba de canjear su clave?
 * Si no coinciden (token sin refrescar, claims de otra persona) no se debe continuar.
 */
export function claimsMatchVoter(
  claims: { [key: string]: unknown } | null | undefined,
  expected: VoterClaimsExpectation
): boolean {
  if (!claims) return false;
  return (
    claims.role === 'voter' &&
    claims.sessionId === expected.sessionId &&
    claims.memberId === expected.memberId &&
    claims.voterKey === expected.voterKey
  );
}

/**
 * ¿La sesión de Auth del navegador ya no es la de la persona que ve la pantalla? Ocurre si otra
 * pestaña cierra sesión o entra con otra clave (Auth se comparte entre pestañas): sin esta
 * comprobación la pantalla del votante A emitiría el voto con la identidad del votante B.
 */
export function identityLost(expectedUid: string | null, currentUid: string | null): boolean {
  return expectedUid !== null && expectedUid !== currentUid;
}
