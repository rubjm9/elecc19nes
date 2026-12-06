import { describe, it, expect } from 'vitest';
import { tiebreakerElectionName } from './electionResults';
import {
  getExcludedNamesForElection,
  getElectedNamesForClosedElection,
  getCandidateNamesForElectionTally,
  getBallotBaseMembers,
  getElectionOutcome,
  buildElectionResultSnapshot,
  findTiebreakerElection,
  voteSelectionsConflictWithPriorSessionElected,
} from './sessionElectedExclusions';
import type { ElectionForExclusion, MemberForElectionTally, SessionVotesMap } from './sessionElectedExclusions';

function member(partial: Partial<MemberForElectionTally> & Pick<MemberForElectionTally, 'key' | 'name'>): MemberForElectionTally {
  return {
    status: 'Presente',
    isEligible: true,
    ...partial,
  };
}

describe('getCandidateNamesForElectionTally', () => {
  it('usa lista explícita si existe', () => {
    const m = [member({ key: '1', name: 'Ana' }), member({ key: '2', name: 'Bea' })];
    const e: ElectionForExclusion = {
      id: 'x',
      name: 'E',
      status: 'Abierta',
      positionsToElect: 1,
      candidates: ['Ana'],
    };
    expect(getCandidateNamesForElectionTally(e, m)).toEqual(['Ana']);
  });

  it('sin lista explícita usa Presente e isEligible', () => {
    const m = [
      member({ key: '1', name: 'Ana' }),
      member({ key: '2', name: 'Bea', isEligible: false }),
      member({ key: '3', name: 'Cid', status: 'Invitado' }),
    ];
    const e: ElectionForExclusion = { id: 'x', name: 'E', status: 'Abierta', positionsToElect: 1 };
    expect(getCandidateNamesForElectionTally(e, m)).toEqual(['Ana']);
  });
});

describe('getExcludedNamesForElection', () => {
  it('excluye ganadores de elecciones anteriores cerradas en el orden de sesión', () => {
    const members = [
      member({ key: 'k1', name: 'Candidato 3' }),
      member({ key: 'k2', name: 'Candidato 8' }),
      member({ key: 'k3', name: 'Otro' }),
    ];
    const e1: ElectionForExclusion = {
      id: 'elec1',
      name: 'Primera',
      status: 'Cerrada',
      positionsToElect: 1,
    };
    const e2: ElectionForExclusion = {
      id: 'elec2',
      name: 'Segunda',
      status: 'Abierta',
      positionsToElect: 1,
    };
    const session = {
      elections: { elec1: e1, elec2: e2 } as { [id: string]: ElectionForExclusion },
      members,
      electionOrder: ['elec1', 'elec2'],
    };
    const votes: SessionVotesMap = {
      k1: { elec1: ['Candidato 3'] },
      k2: { elec1: ['Candidato 3'] },
      k3: { elec1: ['Candidato 3'] },
    };
    const ex = getExcludedNamesForElection(session, 'elec2', votes);
    expect(ex.has('Candidato 3')).toBe(true);
    expect(ex.has('Candidato 8')).toBe(false);
  });

  it('acumula varias elecciones cerradas anteriores', () => {
    const members = [
      member({ key: 'a', name: 'Uno' }),
      member({ key: 'b', name: 'Dos' }),
      member({ key: 'c', name: 'Tres' }),
    ];
    const e1: ElectionForExclusion = { id: 'e1', name: 'A', status: 'Cerrada', positionsToElect: 1 };
    const e2: ElectionForExclusion = { id: 'e2', name: 'B', status: 'Cerrada', positionsToElect: 1 };
    const e3: ElectionForExclusion = { id: 'e3', name: 'C', status: 'Abierta', positionsToElect: 1 };
    const session = {
      elections: { e1, e2, e3 },
      members,
      electionOrder: ['e1', 'e2', 'e3'],
    };
    const votes: SessionVotesMap = {
      a: { e1: ['Uno'], e2: ['Dos'] },
      b: { e1: ['Uno'], e2: ['Dos'] },
      c: { e1: ['Uno'], e2: ['Dos'] },
    };
    const ex = getExcludedNamesForElection(session, 'e3', votes);
    expect([...ex].sort()).toEqual(['Dos', 'Uno']);
  });

  it('el orden no importa: quien sale elegido en cualquier elección cerrada deja de ser elegible en las demás', () => {
    const members = [member({ key: 'x', name: 'Solo' }), member({ key: 'y', name: 'Otra' })];
    const e1: ElectionForExclusion = { id: 'e1', name: 'Primera', status: 'Abierta', positionsToElect: 1 };
    const e2: ElectionForExclusion = { id: 'e2', name: 'Segunda', status: 'Cerrada', positionsToElect: 1 };
    const session = {
      elections: { e1, e2 },
      members,
      electionOrder: ['e1', 'e2'],
    };
    const votes: SessionVotesMap = {
      x: { e2: ['Solo'] },
      y: { e2: ['Solo'] },
    };
    // e2 va después en el orden, pero ya está cerrada y eligió a Solo.
    expect(getExcludedNamesForElection(session, 'e1', votes).has('Solo')).toBe(true);
    // Una elección nunca se excluye a sí misma.
    expect(getExcludedNamesForElection(session, 'e2', votes).size).toBe(0);
  });
});

describe('getElectedNamesForClosedElection con desempate', () => {
  it('incluye al ganador del desempate cuando el padre quedó en empate', () => {
    const parentName = 'Elección principal';
    const tbName = tiebreakerElectionName(parentName);
    const members = [
      member({ key: '1', name: 'A' }),
      member({ key: '2', name: 'B' }),
    ];
    const parent: ElectionForExclusion = {
      id: 'parent',
      name: parentName,
      status: 'Cerrada',
      positionsToElect: 1,
    };
    const tb: ElectionForExclusion = {
      id: 'tb',
      name: tbName,
      status: 'Cerrada',
      positionsToElect: 1,
      candidates: ['A', 'B'],
    };
    const allElections = [parent, tb];
    const votes: SessionVotesMap = {
      '1': { parent: ['A'], tb: ['B'] },
      '2': { parent: ['B'], tb: ['B'] },
    };
    const names = getElectedNamesForClosedElection(parent, votes, members, allElections);
    expect(names).toContain('B');
  });
});

describe('voteSelectionsConflictWithPriorSessionElected', () => {
  it('detecta conflicto con lista explícita de candidatos en la elección actual', () => {
    const members = [
      member({ key: 'k1', name: 'Ana' }),
      member({ key: 'k2', name: 'Bea' }),
    ];
    const e1: ElectionForExclusion = {
      id: 'e1',
      name: 'Primera',
      status: 'Cerrada',
      positionsToElect: 1,
    };
    const e2: ElectionForExclusion = {
      id: 'e2',
      name: 'Segunda',
      status: 'Abierta',
      positionsToElect: 1,
      candidates: ['Ana', 'Bea'],
    };
    const session = {
      elections: { e1, e2 },
      members,
      electionOrder: ['e1', 'e2'],
    };
    const votes: SessionVotesMap = {
      k1: { e1: ['Ana'] },
      k2: { e1: ['Ana'] },
    };
    expect(voteSelectionsConflictWithPriorSessionElected(session, 'e2', votes, ['Ana'])).toBe(true);
    expect(voteSelectionsConflictWithPriorSessionElected(session, 'e2', votes, ['Bea'])).toBe(false);
  });

  it('excluye a los dos elegidos cuando positionsToElect es 2', () => {
    const members = [
      member({ key: 'a', name: 'Uno' }),
      member({ key: 'b', name: 'Dos' }),
      member({ key: 'c', name: 'Tres' }),
    ];
    const e1: ElectionForExclusion = {
      id: 'e1',
      name: 'Junta',
      status: 'Cerrada',
      positionsToElect: 2,
    };
    const e2: ElectionForExclusion = { id: 'e2', name: 'Otro cargo', status: 'Abierta', positionsToElect: 1 };
    const session = {
      elections: { e1, e2 },
      members,
      electionOrder: ['e1', 'e2'],
    };
    const votes: SessionVotesMap = {
      a: { e1: ['Uno', 'Dos'] },
      b: { e1: ['Uno', 'Dos'] },
      c: { e1: ['Uno', 'Dos'] },
    };
    const ex = getExcludedNamesForElection(session, 'e2', votes);
    expect([...ex].sort()).toEqual(['Dos', 'Uno']);
    expect(voteSelectionsConflictWithPriorSessionElected(session, 'e2', votes, ['Uno'])).toBe(true);
    expect(voteSelectionsConflictWithPriorSessionElected(session, 'e2', votes, ['Tres'])).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Fase 1: empates, desempates enlazados, exclusiones por posición del padre y resultado fijado
// ---------------------------------------------------------------------------

/** Elección con createdAt controlado para fijar el orden cronológico sin electionOrder. */
function el(
  id: string,
  name: string,
  createdAt: number,
  partial: Partial<ElectionForExclusion> = {}
): ElectionForExclusion {
  return {
    id,
    name,
    status: 'Cerrada',
    positionsToElect: 1,
    createdAt: { toMillis: () => createdAt },
    ...partial,
  };
}

/** n votantes (v1..vn); `ballots[i]` es el voto del votante i+1 en la elección. */
function ballots(electionId: string, list: string[][], base: SessionVotesMap = {}): SessionVotesMap {
  const votes: SessionVotesMap = JSON.parse(JSON.stringify(base));
  list.forEach((sel, i) => {
    const key = `v${i + 1}`;
    votes[key] = { ...(votes[key] ?? {}), [electionId]: sel };
  });
  return votes;
}

function voters(n: number, extra: MemberForElectionTally[] = []): MemberForElectionTally[] {
  const list = Array.from({ length: n }, (_, i) => member({ key: `v${i + 1}`, name: `Votante ${i + 1}` }));
  return [...list, ...extra];
}

describe('buildElectionResultSnapshot: empates', () => {
  const people = ['P', 'Q', 'R', 'S'].map((n) => member({ key: `k${n}`, name: n }));

  it('empate simple en la única plaza: ambos pasan a desempate sin ganadores claros', () => {
    const members = [...voters(4), ...people];
    const a = el('A', 'Presidencia', 1, { status: 'Abierta' });
    const votes = ballots('A', [['P'], ['P'], ['Q'], ['Q']]);
    const r = buildElectionResultSnapshot({ elections: { A: a }, members, electionOrder: null }, 'A', votes)!;
    expect(r.electedNames).toEqual([]);
    expect([...r.tiedNames].sort()).toEqual(['P', 'Q']);
    expect(r.tiebreakerPositions).toBe(1);
    expect(r.tiedVoteCount).toBe(2);
    expect(r.ballotCount).toBe(4);
  });

  it('empate múltiple en el corte: 2 plazas, uno claro y tres empatados por la plaza restante', () => {
    const members = [...voters(6), ...people];
    const a = el('A', 'Junta', 1, { status: 'Abierta', positionsToElect: 2 });
    // P: 6 votos; Q, R, S: 2 votos cada uno -> P elegido, Q/R/S compiten por 1 plaza.
    const votes = ballots('A', [['P', 'Q'], ['P', 'Q'], ['P', 'R'], ['P', 'R'], ['P', 'S'], ['P', 'S']]);
    const r = buildElectionResultSnapshot({ elections: { A: a }, members, electionOrder: null }, 'A', votes)!;
    expect(r.electedNames).toEqual(['P']);
    expect([...r.tiedNames].sort()).toEqual(['Q', 'R', 'S']);
    expect(r.tiebreakerPositions).toBe(1);
  });

  it('sin empate en el corte no genera desempate', () => {
    const members = [...voters(3), ...people];
    const a = el('A', 'Tesorería', 1, { status: 'Abierta' });
    const votes = ballots('A', [['P'], ['P'], ['Q']]);
    const r = buildElectionResultSnapshot({ elections: { A: a }, members, electionOrder: null }, 'A', votes)!;
    expect(r.electedNames).toEqual(['P']);
    expect(r.tiedNames).toEqual([]);
  });

  it('el recuento no incluye a quienes ya estaban elegidos (sin falsos empates a 0)', () => {
    const members = [...voters(3), ...people];
    const a = el('A', 'Primera', 1, { result: { electedNames: ['P'], tiedNames: [], tiebreakerPositions: 0, tiedVoteCount: 0, tally: [], ballotCount: 0, presentCount: 0 } });
    const b = el('B', 'Segunda', 2, { status: 'Abierta', eligibleNames: ['P', 'Q', 'R', 'S'] });
    const votes = ballots('B', [['Q'], ['Q'], ['R']]);
    const r = buildElectionResultSnapshot({ elections: { A: a, B: b }, members, electionOrder: null }, 'B', votes)!;
    expect(r.tally.map((t) => t.name)).not.toContain('P');
    expect(r.electedNames).toEqual(['Q']);
  });
});

describe('desempates enlazados y exclusiones por posición del padre', () => {
  const members = [
    ...voters(4),
    ...['P', 'Q', 'R'].map((n) => member({ key: `k${n}`, name: n })),
  ];

  it('quien sale elegido en otra elección mientras el desempate está pendiente deja de ser elegible en el desempate', () => {
    // A (presidencia) empata P/Q. Antes de resolverlo se vota B (secretaría) y sale Q. Después se abre A-desempate.
    const a = el('A', 'Presidencia', 1, {
      result: { electedNames: [], tiedNames: ['P', 'Q'], tiebreakerPositions: 1, tiedVoteCount: 2, tally: [], ballotCount: 4, presentCount: 4 },
    });
    const b = el('B', 'Secretaría', 2, {
      result: { electedNames: ['Q'], tiedNames: [], tiebreakerPositions: 0, tiedVoteCount: 0, tally: [], ballotCount: 4, presentCount: 4 },
    });
    const tb = el('TB', 'Desempate: Presidencia', 3, {
      status: 'Abierta',
      parentElectionId: 'A',
      candidates: ['P', 'Q'],
    });
    const session = { elections: { A: a, B: b, TB: tb }, members, electionOrder: null };
    const excluded = getExcludedNamesForElection(session, 'TB', {});
    expect(excluded.has('Q')).toBe(true);
    expect(excluded.has('P')).toBe(false);
    expect(voteSelectionsConflictWithPriorSessionElected(session, 'TB', {}, ['Q'])).toBe(true);
    expect(voteSelectionsConflictWithPriorSessionElected(session, 'TB', {}, ['P'])).toBe(false);
  });

  it('la exclusión del desempate no depende de dónde quede en electionOrder', () => {
    const a = el('A', 'Presidencia', 1, { result: { electedNames: [], tiedNames: ['P', 'Q'], tiebreakerPositions: 1, tiedVoteCount: 2, tally: [], ballotCount: 4, presentCount: 4 } });
    const b = el('B', 'Secretaría', 2, { result: { electedNames: ['Q'], tiedNames: [], tiebreakerPositions: 0, tiedVoteCount: 0, tally: [], ballotCount: 4, presentCount: 4 } });
    const tb = el('TB', 'Desempate: Presidencia', 3, { status: 'Abierta', parentElectionId: 'A', candidates: ['P', 'Q'] });
    for (const electionOrder of [null, ['A', 'B'], ['A', 'TB', 'B'], ['TB', 'B', 'A']]) {
      const session = { elections: { A: a, B: b, TB: tb }, members, electionOrder };
      expect([...getExcludedNamesForElection(session, 'TB', {})]).toEqual(['Q']);
    }
  });

  it('compatibilidad con desempates antiguos enlazados solo por nombre', () => {
    const a = el('A', 'Presidencia', 1, { result: { electedNames: ['R'], tiedNames: ['P', 'Q'], tiebreakerPositions: 1, tiedVoteCount: 2, tally: [], ballotCount: 4, presentCount: 4 } });
    const tbLegacy = el('TB', 'Desempate: Presidencia', 3, { status: 'Abierta', candidates: ['P', 'Q'] });
    const session = { elections: { A: a, TB: tbLegacy }, members, electionOrder: null };
    // El desempate antiguo se reconoce como parte de la cadena de A: no se excluye a sí mismo por A.
    expect(getExcludedNamesForElection(session, 'TB', {}).size).toBe(0);
    expect(findTiebreakerElection(a, Object.values(session.elections))?.id).toBe('TB');
  });

  it('el enlace por parentElectionId sobrevive a renombrar la elección padre', () => {
    const a = el('A', 'Presidencia (renombrada)', 1);
    const tb = el('TB', 'Desempate: Presidencia', 3, { parentElectionId: 'A', candidates: ['P', 'Q'] });
    expect(findTiebreakerElection(a, [a, tb])?.id).toBe('TB');
  });

  it('las elecciones posteriores al padre sí excluyen al ganador del desempate cerrado', () => {
    const a = el('A', 'Presidencia', 1, { result: { electedNames: [], tiedNames: ['P', 'Q'], tiebreakerPositions: 1, tiedVoteCount: 2, tally: [], ballotCount: 4, presentCount: 4 } });
    const tb = el('TB', 'Desempate: Presidencia', 2, {
      parentElectionId: 'A',
      candidates: ['P', 'Q'],
      result: { electedNames: ['P'], tiedNames: [], tiebreakerPositions: 0, tiedVoteCount: 0, tally: [], ballotCount: 4, presentCount: 4 },
    });
    const c = el('C', 'Tesorería', 3, { status: 'Abierta' });
    const session = { elections: { A: a, TB: tb, C: c }, members, electionOrder: null };
    expect([...getExcludedNamesForElection(session, 'C', {})]).toEqual(['P']);
  });

  it('empate dentro del desempate: sin ganador de la ronda 2 solo cuenta lo que ya estaba claro', () => {
    const a = el('A', 'Presidencia', 1, { result: { electedNames: ['R'], tiedNames: ['P', 'Q'], tiebreakerPositions: 1, tiedVoteCount: 2, tally: [], ballotCount: 4, presentCount: 4 } });
    const tb1 = el('TB1', 'Desempate: Presidencia', 2, {
      parentElectionId: 'A',
      candidates: ['P', 'Q'],
      result: { electedNames: [], tiedNames: ['P', 'Q'], tiebreakerPositions: 1, tiedVoteCount: 2, tally: [], ballotCount: 4, presentCount: 4 },
    });
    const tb2 = el('TB2', 'Desempate: Desempate: Presidencia', 3, { parentElectionId: 'TB1', candidates: ['P', 'Q'], status: 'Abierta' });
    const c = el('C', 'Tesorería', 4, { status: 'Abierta' });
    const all = [a, tb1, tb2, c];

    // Mientras la ronda 2 está abierta, solo R está elegido.
    expect(getElectedNamesForClosedElection(a, {}, members, all)).toEqual(['R']);
    // La ronda 2 se vota excluyendo solo lo anterior a la elección original (nada).
    const session = { elections: { A: a, TB1: tb1, TB2: tb2, C: c }, members, electionOrder: null };
    expect(getExcludedNamesForElection(session, 'TB2', {}).size).toBe(0);

    // Al cerrarse la ronda 2 con P ganador, A resulta en R y P.
    const tb2Closed = { ...tb2, status: 'Cerrada' as const, result: { electedNames: ['P'], tiedNames: [], tiebreakerPositions: 0, tiedVoteCount: 0, tally: [], ballotCount: 4, presentCount: 4 } };
    expect(getElectedNamesForClosedElection(a, {}, members, [a, tb1, tb2Closed, c]).sort()).toEqual(['P', 'R']);
  });
});

describe('resultado y censo fijados', () => {
  it('el resultado cerrado no cambia si luego se desacredita o cambia isEligible de un miembro', () => {
    const open = [
      ...voters(4),
      member({ key: 'kP', name: 'P' }),
      member({ key: 'kQ', name: 'Q' }),
    ];
    const a = el('A', 'Presidencia', 1, { status: 'Abierta', eligibleNames: ['P', 'Q'] });
    const votes = ballots('A', [['P'], ['P'], ['Q'], ['Q']]);
    const result = buildElectionResultSnapshot({ elections: { A: a }, members: open, electionOrder: null }, 'A', votes)!;
    expect([...result.tiedNames].sort()).toEqual(['P', 'Q']);

    const closed = { ...a, status: 'Cerrada' as const, result };
    // P se desacredita y Q deja de ser elegible después del cierre.
    const after = open.map((m) =>
      m.name === 'P' ? { ...m, status: 'Invitado' } : m.name === 'Q' ? { ...m, isEligible: false } : m
    );
    const outcome = getElectionOutcome(closed, after, votes);
    expect(outcome.fromSnapshot).toBe(true);
    expect([...outcome.tiedCandidates].sort()).toEqual(['P', 'Q']);
    expect(outcome.totalPapeletas).toBe(result.presentCount);
    expect(getElectedNamesForClosedElection(closed, votes, after, [closed])).toEqual([]);

    // Sin resultado fijado (elección antigua) el recuento en vivo sí cambiaría: es lo que se evita.
    const legacy = getElectionOutcome({ ...a, status: 'Cerrada', eligibleNames: undefined }, after, votes);
    expect(legacy.fromSnapshot).toBe(false);
    expect([...legacy.tiedCandidates].sort()).not.toEqual(['P', 'Q']);
  });

  it('el censo fijado al abrir manda sobre cambios posteriores de miembros', () => {
    const members = [
      member({ key: '1', name: 'Ana' }),
      member({ key: '2', name: 'Bea', status: 'Invitado' }),
      member({ key: '3', name: 'Cid', isEligible: false }),
    ];
    const e: ElectionForExclusion = { id: 'x', name: 'E', status: 'Abierta', positionsToElect: 1, eligibleNames: ['Ana', 'Cid'] };
    expect(getCandidateNamesForElectionTally(e, members)).toEqual(['Ana', 'Cid']);
    expect(getBallotBaseMembers(members, e).map((m) => m.name)).toEqual(['Ana', 'Cid']);
    // Un censo vacío fijado es un censo real (no cae al cálculo en vivo).
    expect(getCandidateNamesForElectionTally({ eligibleNames: [] }, members)).toEqual([]);
  });

  it('el censo fijado al abrir prevalece sobre la lista explícita del desempate (ya viene filtrado)', () => {
    const members = [member({ key: '1', name: 'Ana' }), member({ key: '2', name: 'Bea' })];
    const e: ElectionForExclusion = { id: 'x', name: 'E', status: 'Abierta', positionsToElect: 1, candidates: ['Ana', 'Bea'], eligibleNames: ['Bea'] };
    expect(getCandidateNamesForElectionTally(e, members)).toEqual(['Bea']);
    // Desempate antiguo sin censo fijado: usa la lista explícita.
    expect(getCandidateNamesForElectionTally({ candidates: ['Ana', 'Bea'] }, members)).toEqual(['Ana', 'Bea']);
  });
});
