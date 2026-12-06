import { describe, it, expect } from 'vitest';
import {
  computeEligibleIdsAtOpen,
  planElectionOpen,
  getAllowedCandidateIds,
  validateBallot,
  planElectionClose,
  tiebreakerDocId,
  insertAfterInOrder,
  sessionNeedsLiveVotes,
  ELECTION_REJECTIONS as R,
} from './electionAuthority';
import type { SessionView } from './electionAuthority';
import type { ElectionForExclusion, MemberForElectionTally, SessionVotesMap } from './sessionElectedExclusions';
import type { ElectionResultSnapshot } from './electionResults';

// En los fixtures el id coincide con el nombre: las utilidades tratan los ids como valores opacos.
const m = (name: string, partial: Partial<MemberForElectionTally> = {}): MemberForElectionTally => ({
  id: name,
  key: `k${name}`,
  name,
  status: 'Presente',
  isEligible: true,
  ...partial,
});

const res = (partial: Partial<ElectionResultSnapshot>): ElectionResultSnapshot => ({
  electedIds: [],
  tiedIds: [],
  tiebreakerPositions: 0,
  tiedVoteCount: 0,
  tally: [],
  ballotCount: 0,
  presentCount: 0,
  ...partial,
});

const el = (id: string, name: string, partial: Partial<ElectionForExclusion> = {}): ElectionForExclusion => ({
  id,
  name,
  status: 'Prevista',
  positionsToElect: 1,
  ...partial,
});

/** Votos de los votantes v1..vn (miembros que no son candidatos). */
const voters = (n: number) => Array.from({ length: n }, (_, i) => m(`V${i + 1}`, { key: `v${i + 1}`, isEligible: false }));
const ballots = (electionId: string, list: string[][]): SessionVotesMap =>
  Object.fromEntries(list.map((sel, i) => [`v${i + 1}`, { [electionId]: sel }]));

describe('computeEligibleIdsAtOpen', () => {
  it('fija Presentes con isEligible y quita a quien ya salió elegido en cualquier elección cerrada', () => {
    const session: SessionView = {
      members: [m('Ana'), m('Bea'), m('Cid', { status: 'Invitado' }), m('Dan', { isEligible: false })],
      elections: {
        // Elección posterior en el orden pero ya cerrada: igualmente excluye.
        B: el('B', 'Secretaría', { status: 'Cerrada', result: res({ electedIds: ['Bea'] }) }),
        A: el('A', 'Presidencia'),
      },
      electionOrder: ['A', 'B'],
    };
    expect(computeEligibleIdsAtOpen(session, 'A', {})).toEqual(['Ana']);
  });

  it('en un desempate parte de los empatados y retira a quien ya salió elegido en otra elección', () => {
    const session: SessionView = {
      members: [m('P'), m('Q')],
      elections: {
        A: el('A', 'Presidencia', { status: 'Cerrada', result: res({ tiedIds: ['P', 'Q'], tiebreakerPositions: 1 }) }),
        B: el('B', 'Secretaría', { status: 'Cerrada', result: res({ electedIds: ['Q'] }) }),
        TB: el('TB', 'Desempate: Presidencia', { parentElectionId: 'A', round: 1, candidates: ['P', 'Q'] }),
      },
    };
    expect(computeEligibleIdsAtOpen(session, 'TB', {})).toEqual(['P']);
  });
});

describe('validateBallot', () => {
  const base = (): SessionView => ({
    members: [m('Ana'), m('Bea'), m('Cid')],
    elections: {
      A: el('A', 'Presidencia', { status: 'Cerrada', result: res({ electedIds: ['Cid'] }) }),
      B: el('B', 'Junta', { status: 'Abierta', positionsToElect: 2, eligibleIds: ['Ana', 'Bea', 'Cid'] }),
    },
  });

  it('acepta una papeleta válida', () => {
    expect(validateBallot(base(), 'B', {}, ['Ana', 'Bea'])).toBeNull();
  });

  it('rechaza elección inexistente o no abierta', () => {
    expect(validateBallot(base(), 'X', {}, ['Ana'])).toBe(R.ELECTION_NOT_FOUND);
    expect(validateBallot(base(), 'A', {}, ['Ana'])).toBe(R.ELECTION_NOT_OPEN);
  });

  it('rechaza número incorrecto, vacíos, duplicados o tipos no válidos', () => {
    expect(validateBallot(base(), 'B', {}, ['Ana'])).toBe(R.INVALID_SELECTIONS);
    expect(validateBallot(base(), 'B', {}, ['Ana', ''])).toBe(R.INVALID_SELECTIONS);
    expect(validateBallot(base(), 'B', {}, ['Ana', 'Ana'])).toBe(R.INVALID_SELECTIONS);
    expect(validateBallot(base(), 'B', {}, 'Ana')).toBe(R.INVALID_SELECTIONS);
    expect(validateBallot(base(), 'B', {}, ['Ana', 3])).toBe(R.INVALID_SELECTIONS);
  });

  it('rechaza a quien ya salió elegido aunque esté en el censo fijado al abrir', () => {
    // Cid estaba en el censo de B, pero A se cerró después eligiéndolo.
    expect(validateBallot(base(), 'B', {}, ['Ana', 'Cid'])).toBe(R.CANDIDATE_NOT_ELIGIBLE);
    expect(getAllowedCandidateIds(base(), 'B', {})).toEqual(['Ana', 'Bea']);
  });

  it('rechaza nombres fuera del censo', () => {
    expect(validateBallot(base(), 'B', {}, ['Ana', 'Zoe'])).toBe(R.CANDIDATE_NOT_ELIGIBLE);
  });
});

describe('planElectionClose', () => {
  it('sin empate: resultado y sin desempate', () => {
    const session: SessionView = {
      members: [...voters(3), m('P'), m('Q')],
      elections: { A: el('A', 'Presidencia', { status: 'Abierta', eligibleIds: ['P', 'Q'] }) },
    };
    const plan = planElectionClose(session, 'A', ballots('A', [['P'], ['P'], ['Q']]), 'S1')!;
    expect(plan.result.electedIds).toEqual(['P']);
    expect(plan.tiebreaker).toBeNull();
  });

  it('con empate crea un desempate determinista con parentElectionId y round', () => {
    const session: SessionView = {
      members: [...voters(4), m('P'), m('Q'), m('R')],
      elections: { A: el('A', 'Presidencia', { status: 'Abierta', eligibleIds: ['P', 'Q', 'R'] }) },
    };
    const plan = planElectionClose(session, 'A', ballots('A', [['P'], ['P'], ['Q'], ['Q']]), 'S1')!;
    expect(plan.tiebreaker).not.toBeNull();
    expect(plan.tiebreaker!.id).toBe('A_tb1');
    expect(plan.tiebreaker!.data).toMatchObject({
      name: 'Desempate: Presidencia',
      parentElectionId: 'A',
      round: 1,
      status: 'Prevista',
      positionsToElect: 1,
      sessionId: 'S1',
    });
    expect([...plan.tiebreaker!.data.candidates].sort()).toEqual(['P', 'Q']);
    // Doble disparo: mismo ID (idempotente).
    expect(planElectionClose(session, 'A', ballots('A', [['P'], ['P'], ['Q'], ['Q']]), 'S1')!.tiebreaker!.id).toBe('A_tb1');
  });

  it('empate en el desempate: la siguiente ronda cuelga del desempate con round 2 y el ID de la elección original', () => {
    const session: SessionView = {
      members: [...voters(2), m('P'), m('Q')],
      elections: {
        A: el('A', 'Presidencia', { status: 'Cerrada', result: res({ tiedIds: ['P', 'Q'], tiebreakerPositions: 1 }) }),
        A_tb1: el('A_tb1', 'Desempate: Presidencia', {
          status: 'Abierta',
          parentElectionId: 'A',
          round: 1,
          candidates: ['P', 'Q'],
          eligibleIds: ['P', 'Q'],
        }),
      },
    };
    const plan = planElectionClose(session, 'A_tb1', ballots('A_tb1', [['P'], ['Q']]), 'S1')!;
    expect(plan.tiebreaker!.id).toBe('A_tb2');
    expect(plan.tiebreaker!.data).toMatchObject({ parentElectionId: 'A_tb1', round: 2, name: 'Desempate: Desempate: Presidencia' });
  });

  it('si un empatado ya salió elegido en otra elección, se descarta y no hace falta desempate', () => {
    // A vota con P y Q empatados a 2, pero B (cerrada mientras A seguía abierta) ya eligió a Q.
    const session: SessionView = {
      members: [...voters(4), m('P'), m('Q')],
      elections: {
        A: el('A', 'Presidencia', { status: 'Abierta', eligibleIds: ['P', 'Q'] }),
        B: el('B', 'Secretaría', { status: 'Cerrada', result: res({ electedIds: ['Q'] }) }),
      },
    };
    const plan = planElectionClose(session, 'A', ballots('A', [['P'], ['P'], ['Q'], ['Q']]), 'S1')!;
    expect(plan.result.electedIds).toEqual(['P']);
    expect(plan.result.tally.map((t) => t.id)).not.toContain('Q');
    expect(plan.tiebreaker).toBeNull();
  });

  it('empate múltiple con un empatado ya elegido: el desempate solo incluye a los elegibles', () => {
    const session: SessionView = {
      members: [...voters(3), m('P'), m('Q'), m('R')],
      elections: {
        A: el('A', 'Presidencia', { status: 'Abierta', eligibleIds: ['P', 'Q', 'R'] }),
        B: el('B', 'Secretaría', { status: 'Cerrada', result: res({ electedIds: ['R'] }) }),
      },
    };
    const plan = planElectionClose(session, 'A', ballots('A', [['P'], ['Q'], ['R']]), 'S1')!;
    expect([...plan.tiebreaker!.data.candidates].sort()).toEqual(['P', 'Q']);
  });

  it('quien sale elegido sigue pudiendo votar: su papeleta cuenta', () => {
    // V1 (votante) es además el ya elegido "P" en B; su voto en A cuenta igual.
    const p = m('P', { key: 'v1' });
    const session: SessionView = {
      members: [p, m('Q', { key: 'v2' }), m('R', { key: 'v3' })],
      elections: {
        A: el('A', 'Presidencia', { status: 'Abierta', eligibleIds: ['Q', 'R'] }),
        B: el('B', 'Secretaría', { status: 'Cerrada', result: res({ electedIds: ['P'] }) }),
      },
    };
    const plan = planElectionClose(session, 'A', ballots('A', [['Q'], ['Q'], ['R']]), 'S1')!;
    expect(plan.result.ballotCount).toBe(3);
    expect(plan.result.electedIds).toEqual(['Q']);
  });
});

describe('utilidades', () => {
  it('tiebreakerDocId usa la elección original y la ronda siguiente', () => {
    const a = el('A', 'X');
    const tb1 = el('A_tb1', 'Desempate: X', { parentElectionId: 'A', round: 1 });
    expect(tiebreakerDocId(a, [a, tb1])).toBe('A_tb1');
    expect(tiebreakerDocId(tb1, [a, tb1])).toBe('A_tb2');
  });

  it('insertAfterInOrder coloca el desempate tras su padre sin duplicar', () => {
    expect(insertAfterInOrder(['A', 'B'], 'A', 'A_tb1')).toEqual(['A', 'A_tb1', 'B']);
    expect(insertAfterInOrder(['A', 'A_tb1', 'B'], 'A', 'A_tb1')).toEqual(['A', 'A_tb1', 'B']);
    expect(insertAfterInOrder(['B'], 'A', 'A_tb1')).toEqual(['B', 'A_tb1']);
  });

  it('sessionNeedsLiveVotes solo si hay elecciones cerradas antiguas sin resultado fijado', () => {
    expect(sessionNeedsLiveVotes({ members: [], elections: { A: el('A', 'X', { status: 'Cerrada', result: res({}) }) } })).toBe(false);
    expect(sessionNeedsLiveVotes({ members: [], elections: { A: el('A', 'X', { status: 'Cerrada' }) } })).toBe(true);
  });
});

describe('desempates: los empatados deben seguir Presentes al abrir', () => {
  const tied = (members: MemberForElectionTally[], positions = 1): SessionView => ({
    members,
    elections: {
      A: el('A', 'Junta', { status: 'Cerrada', positionsToElect: positions + 1, result: res({ electedIds: ['X'], tiedIds: ['P', 'Q', 'R'], tiebreakerPositions: positions }) }),
      TB: el('TB', 'Desempate: Junta', { parentElectionId: 'A', round: 1, candidates: ['P', 'Q', 'R'], positionsToElect: positions }),
    },
  });

  it('retira del censo a los empatados que ya no están presentes', () => {
    const s = tied([m('X'), m('P'), m('Q', { status: 'Invitado' }), m('R')]);
    expect(computeEligibleIdsAtOpen(s, 'TB', {})).toEqual(['P', 'R']);
    expect(planElectionOpen(s, 'TB', {})).toEqual({ kind: 'open', eligibleIds: ['P', 'R'], candidateNames: { P: 'P', R: 'R' } });
  });

  it('no exige isEligible a los empatados (ya compitieron), solo presencia', () => {
    const s = tied([m('X'), m('P', { isEligible: false }), m('Q'), m('R')]);
    expect(computeEligibleIdsAtOpen(s, 'TB', {})).toEqual(['P', 'Q', 'R']);
  });

  it('si quedan tantos elegibles como plazas, se resuelve sin votación', () => {
    const s = tied([m('X'), m('P'), m('Q', { status: 'Invitado' }), m('R', { status: 'Invitado' })]);
    const plan = planElectionOpen(s, 'TB', {})!;
    expect(plan.kind).toBe('resolved');
    if (plan.kind !== 'resolved') return;
    expect(plan.result.electedIds).toEqual(['P']);
    expect(plan.result.resolvedWithoutVote).toBe(true);
    expect(plan.result.tiedIds).toEqual([]);
  });

  it('combina presencia y exclusión por elegidos en otra elección', () => {
    const s = tied([m('X'), m('P'), m('Q'), m('R', { status: 'Invitado' })]);
    s.elections.B = el('B', 'Secretaría', { status: 'Cerrada', result: res({ electedIds: ['Q'] }) });
    const plan = planElectionOpen(s, 'TB', {})!;
    expect(plan).toMatchObject({ kind: 'resolved', eligibleIds: ['P'] });
  });

  it('si no queda nadie, la plaza queda vacante (sin elegidos)', () => {
    const s = tied([m('X'), m('P', { status: 'Invitado' }), m('Q', { status: 'Invitado' }), m('R', { status: 'Invitado' })]);
    const plan = planElectionOpen(s, 'TB', {})!;
    expect(plan.kind).toBe('resolved');
    if (plan.kind === 'resolved') expect(plan.result.electedIds).toEqual([]);
  });

  it('una elección ordinaria con pocos elegibles se abre igualmente (no es desempate)', () => {
    const s: SessionView = { members: [m('P')], elections: { A: el('A', 'Presidencia', { positionsToElect: 1 }) } };
    expect(planElectionOpen(s, 'A', {})).toEqual({ kind: 'open', eligibleIds: ['P'], candidateNames: { P: 'P' } });
  });
});
