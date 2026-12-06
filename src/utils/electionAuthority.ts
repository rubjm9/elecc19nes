/**
 * Decisiones autoritativas sobre elecciones (abrir, votar, cerrar), sin E/S.
 * Las usan las Cloud Functions (servidor) y el cliente para validar de forma idéntica.
 */
import {
  buildElectionResultSnapshot,
  findParentElection,
  findRootElection,
  getCandidateNamesForElectionTally,
  getExcludedNamesForElection,
} from './sessionElectedExclusions';
import type {
  ElectionForExclusion,
  MemberForElectionTally,
  SessionVotesMap,
} from './sessionElectedExclusions';
import { tiebreakerElectionName } from './electionResults';
import type { ElectionResultSnapshot } from './electionResults';

/** Motivos de rechazo comunes a servidor y cliente. */
export const ELECTION_REJECTIONS = {
  MISSING_SESSION: 'MISSING_SESSION',
  ELECTION_NOT_FOUND: 'ELECTION_NOT_FOUND',
  ELECTION_NOT_OPEN: 'ELECTION_NOT_OPEN',
  ELECTION_INVALID_TRANSITION: 'ELECTION_INVALID_TRANSITION',
  VOTER_NOT_FOUND: 'VOTER_NOT_FOUND',
  VOTER_NOT_PRESENT: 'VOTER_NOT_PRESENT',
  INVALID_SELECTIONS: 'INVALID_SELECTIONS',
  CANDIDATE_NOT_ELIGIBLE: 'CANDIDATE_NOT_ELIGIBLE',
} as const;
export type ElectionRejection = (typeof ELECTION_REJECTIONS)[keyof typeof ELECTION_REJECTIONS];

export interface SessionView {
  elections: { [id: string]: ElectionForExclusion };
  members: MemberForElectionTally[];
  electionOrder?: string[] | null;
}

/** true si algún cálculo necesita votos en vivo (elección cerrada antigua sin resultado fijado). */
export function sessionNeedsLiveVotes(session: SessionView): boolean {
  return Object.values(session.elections).some((e) => e.status === 'Cerrada' && !e.result);
}

/** true si la elección es una ronda de desempate (enlazada a un padre o con lista explícita de empatados). */
export function isTiebreakElection(election: ElectionForExclusion, allElections: ElectionForExclusion[]): boolean {
  return Boolean(findParentElection(election, allElections)) || Boolean(election.candidates && election.candidates.length > 0);
}

/**
 * Censo elegible a fijar al abrir, quitando a quienes ya han salido elegidos en cualquier
 * elección cerrada de la sesión:
 * - elección ordinaria: miembros Presente con isEligible;
 * - desempate: los empatados que siguen siendo miembros con status Presente.
 */
export function computeEligibleNamesAtOpen(
  session: SessionView,
  electionId: string,
  votes: SessionVotesMap
): string[] {
  const election = session.elections[electionId];
  if (!election) return [];
  let base: string[];
  if (election.candidates && election.candidates.length > 0) {
    const present = new Set(session.members.filter((m) => m.status === 'Presente').map((m) => m.name));
    base = election.candidates.filter((n) => present.has(n));
  } else {
    base = session.members.filter((m) => m.status === 'Presente' && m.isEligible).map((m) => m.name);
  }
  const excluded = getExcludedNamesForElection(session, electionId, votes);
  return [...new Set(base)].filter((n) => !excluded.has(n));
}

export type ElectionOpenPlan =
  | { kind: 'open'; eligibleNames: string[] }
  | { kind: 'resolved'; eligibleNames: string[]; result: ElectionResultSnapshot };

/**
 * Qué hacer al abrir. En un desempate, si tras filtrar (presentes y no elegidos) quedan tantos
 * elegibles como plazas o menos, no hay nada que votar: quedan elegidos directamente y la ronda
 * se cierra sin votación. Si no queda nadie, la plaza queda vacante (electedNames vacío).
 */
export function planElectionOpen(
  session: SessionView,
  electionId: string,
  votes: SessionVotesMap
): ElectionOpenPlan | null {
  const election = session.elections[electionId];
  if (!election) return null;
  const eligibleNames = computeEligibleNamesAtOpen(session, electionId, votes);
  const tiebreak = isTiebreakElection(election, Object.values(session.elections));
  if (tiebreak && eligibleNames.length <= election.positionsToElect) {
    return {
      kind: 'resolved',
      eligibleNames,
      result: {
        electedNames: [...eligibleNames],
        tiedNames: [],
        tiebreakerPositions: 0,
        tiedVoteCount: 0,
        tally: eligibleNames.map((name) => ({ name, votes: 0 })),
        ballotCount: 0,
        presentCount: session.members.filter((m) => m.status === 'Presente').length,
        resolvedWithoutVote: true,
      },
    };
  }
  return { kind: 'open', eligibleNames };
}

/** Candidatos votables ahora mismo: censo de la elección menos quienes ya han salido elegidos. */
export function getAllowedCandidateNames(
  session: SessionView,
  electionId: string,
  votes: SessionVotesMap
): string[] {
  const election = session.elections[electionId];
  if (!election) return [];
  const excluded = getExcludedNamesForElection(session, electionId, votes);
  return getCandidateNamesForElectionTally(election, session.members).filter((n) => !excluded.has(n));
}

/** Valida una papeleta. Devuelve el motivo de rechazo o null si es válida. */
export function validateBallot(
  session: SessionView,
  electionId: string,
  votes: SessionVotesMap,
  selections: unknown
): ElectionRejection | null {
  const election = session.elections[electionId];
  if (!election) return ELECTION_REJECTIONS.ELECTION_NOT_FOUND;
  if (election.status !== 'Abierta') return ELECTION_REJECTIONS.ELECTION_NOT_OPEN;
  if (!Array.isArray(selections) || selections.length !== election.positionsToElect) {
    return ELECTION_REJECTIONS.INVALID_SELECTIONS;
  }
  if (selections.some((s) => typeof s !== 'string' || s.trim() === '')) {
    return ELECTION_REJECTIONS.INVALID_SELECTIONS;
  }
  if (new Set(selections).size !== selections.length) return ELECTION_REJECTIONS.INVALID_SELECTIONS;
  const allowed = new Set(getAllowedCandidateNames(session, electionId, votes));
  if ((selections as string[]).some((s) => !allowed.has(s))) return ELECTION_REJECTIONS.CANDIDATE_NOT_ELIGIBLE;
  return null;
}

/** ID determinista de la ronda de desempate: misma elección original y misma ronda => mismo documento. */
export function tiebreakerDocId(parent: ElectionForExclusion, allElections: ElectionForExclusion[]): string {
  const root = findRootElection(parent, allElections);
  return `${root.id}_tb${(parent.round ?? 0) + 1}`;
}

export interface TiebreakerPlan {
  id: string;
  data: {
    name: string;
    description: string;
    positionsToElect: number;
    status: 'Prevista';
    candidates: string[];
    parentElectionId: string;
    round: number;
    sessionId: string;
  };
}

export interface ElectionClosePlan {
  result: ElectionResultSnapshot;
  tiebreaker: TiebreakerPlan | null;
}

/**
 * Resultado al cerrar y, si quedan más empatados elegibles que plazas, la ronda de desempate a crear.
 * Los empatados ya excluyen a quien haya salido elegido en otra elección cerrada de la sesión;
 * si con ello caben en las plazas restantes, quedan elegidos sin desempate.
 */
export function planElectionClose(
  session: SessionView,
  electionId: string,
  votes: SessionVotesMap,
  sessionId: string
): ElectionClosePlan | null {
  const election = session.elections[electionId];
  if (!election || !election.id) return null;
  const result = buildElectionResultSnapshot(session, electionId, votes);
  if (!result) return null;
  if (result.tiedNames.length === 0) return { result, tiebreaker: null };

  const round = (election.round ?? 0) + 1;
  return {
    result,
    tiebreaker: {
      id: tiebreakerDocId(election, Object.values(session.elections)),
      data: {
        name: tiebreakerElectionName(election.name),
        description: `Votación de desempate para ${result.tiebreakerPositions} puesto(s). Candidatos: ${result.tiedNames.join(', ')}.`,
        positionsToElect: result.tiebreakerPositions,
        status: 'Prevista',
        candidates: [...result.tiedNames],
        parentElectionId: election.id,
        round,
        sessionId,
      },
    },
  };
}

/** Inserta la ronda de desempate justo detrás de su elección padre en el orden de la sesión. */
export function insertAfterInOrder(order: string[], parentId: string, newId: string): string[] {
  if (order.includes(newId)) return order;
  const idx = order.indexOf(parentId);
  if (idx === -1) return [...order, newId];
  return [...order.slice(0, idx + 1), newId, ...order.slice(idx + 1)];
}
