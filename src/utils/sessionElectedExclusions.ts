import {
  tallyElectionVotes,
  computeTiebreakFromSorted,
  tiebreakerElectionName,
} from './electionResults';
import type { ElectionResultSnapshot, RankedEntry } from './electionResults';

/** Miembro mínimo para recuento y papeleta. */
export interface MemberForElectionTally {
  id: string;
  key: string;
  name: string;
  status: string;
  isEligible: boolean;
}

/** Elección mínima para exclusiones y recuento (ya normalizada a ids de miembro). */
export interface ElectionForExclusion {
  id?: string;
  name: string;
  status: 'Abierta' | 'Cerrada' | 'Prevista';
  /** Solo en desempates: ids de los empatados. */
  candidates?: string[];
  positionsToElect: number;
  /** Elección de la que este desempate es una ronda (enlace estable; los antiguos se enlazan por nombre). */
  parentElectionId?: string;
  /** Número de ronda de desempate (1 = primer desempate). */
  round?: number;
  /** Censo elegible fijado al abrir la elección (ids, ya sin personas elegidas en la sesión). */
  eligibleIds?: string[];
  /** Nombres de ese censo en el momento de abrir: los votantes no pueden leer `members`. */
  candidateNames?: { [memberId: string]: string };
  /** Resultado fijado al cerrar la elección. */
  result?: ElectionResultSnapshot;
  createdAt?: { toMillis?: () => number };
}

export type SessionVotesMap = { [voterKey: string]: { [electionId: string]: string[] } };

/**
 * Ids candidatos para recuento / exclusiones, alineado con la papeleta:
 * censo fijado al abrir; si no existe (elecciones antiguas), la lista explícita
 * del desempate o los miembros Presente con isEligible en este momento.
 */
export function getCandidateIdsForElectionTally(
  election: Pick<ElectionForExclusion, 'candidates' | 'eligibleIds'>,
  members: MemberForElectionTally[]
): string[] {
  if (Array.isArray(election.eligibleIds)) {
    return [...election.eligibleIds];
  }
  if (election.candidates && election.candidates.length > 0) {
    return [...election.candidates];
  }
  return members
    .filter((m) => m.status === 'Presente' && m.isEligible)
    .map((m) => m.id);
}

/** Misma base de miembros que la papeleta (sin filtrar por ya elegidos). */
export function getBallotBaseMembers<T extends MemberForElectionTally>(
  members: T[],
  election: Pick<ElectionForExclusion, 'candidates' | 'eligibleIds'>
): T[] {
  if (Array.isArray(election.eligibleIds)) {
    return members.filter((m) => election.eligibleIds!.includes(m.id));
  }
  if (election.candidates && election.candidates.length > 0) {
    return members.filter((m) => election.candidates!.includes(m.id));
  }
  return members.filter((m) => m.status === 'Presente' && m.isEligible);
}

/** Elección padre de un desempate: por parentElectionId o, en los antiguos, por el nombre "Desempate: X". */
export function findParentElection(
  election: ElectionForExclusion,
  allElections: ElectionForExclusion[]
): ElectionForExclusion | undefined {
  if (election.parentElectionId) {
    return allElections.find((e) => e.id === election.parentElectionId);
  }
  const prefix = tiebreakerElectionName('');
  if (election.name.startsWith(prefix)) {
    const parentName = election.name.slice(prefix.length);
    return allElections.find((e) => e.name === parentName && e.id !== election.id);
  }
  return undefined;
}

/** Ronda de desempate de una elección: por parentElectionId o, en las antiguas, por nombre. */
export function findTiebreakerElection(
  parent: ElectionForExclusion,
  allElections: ElectionForExclusion[]
): ElectionForExclusion | undefined {
  if (parent.id) {
    const linked = allElections.find((e) => e.parentElectionId === parent.id);
    if (linked) return linked;
  }
  const legacyName = tiebreakerElectionName(parent.name);
  return allElections.find((e) => !e.parentElectionId && e.name === legacyName && e.id !== parent.id);
}

/** Elección original de la que cuelga una cadena de desempates (ella misma si no es un desempate). */
export function findRootElection(
  election: ElectionForExclusion,
  allElections: ElectionForExclusion[]
): ElectionForExclusion {
  let current = election;
  const seen = new Set<string | undefined>([current.id]);
  for (;;) {
    const parent = findParentElection(current, allElections);
    if (!parent || seen.has(parent.id)) return current;
    seen.add(parent.id);
    current = parent;
  }
}

/** Papeletas de una elección emitidas por claves de miembros de la sesión. */
export function getElectionVoteArrays(
  electionId: string | undefined,
  votes: SessionVotesMap,
  sessionMembers: Pick<MemberForElectionTally, 'key'>[]
): string[][] {
  if (!electionId) return [];
  const keySet = new Set(sessionMembers.map((m) => m.key));
  return Object.entries(votes)
    .filter(([k]) => keySet.has(k))
    .map(([, uv]) => uv[electionId])
    .filter((v): v is string[] => Array.isArray(v));
}

/**
 * Ids elegidos en una elección ya cerrada (incluye desempate cerrado si aplica).
 * Si hay empate sin desempate cerrado, solo cuenta ganadores claros del padre.
 * Usa el resultado fijado al cierre; solo las elecciones antiguas sin `result` se recalculan.
 */
export function getElectedIdsForClosedElection(
  election: ElectionForExclusion,
  votes: SessionVotesMap,
  sessionMembers: MemberForElectionTally[],
  allElections: ElectionForExclusion[],
  depth = 0
): string[] {
  if (election.status !== 'Cerrada' || !election.id || depth > 10) return [];

  let ids: string[];
  let hasTie: boolean;
  if (election.result) {
    ids = [...election.result.electedIds];
    hasTie = election.result.tiedIds.length > 0;
  } else {
    const candidateIds = getCandidateIdsForElectionTally(election, sessionMembers);
    const electionVotes = getElectionVoteArrays(election.id, votes, sessionMembers);
    const { sortedResults } = tallyElectionVotes(candidateIds, electionVotes);
    const { electedEntries, tiedCandidates } = computeTiebreakFromSorted(
      sortedResults,
      election.positionsToElect
    );
    ids = electedEntries.map(([id]) => id);
    hasTie = tiedCandidates.length > 0;
  }

  if (hasTie) {
    const tb = findTiebreakerElection(election, allElections);
    if (tb && tb.status === 'Cerrada') {
      ids.push(...getElectedIdsForClosedElection(tb, votes, sessionMembers, allElections, depth + 1));
    }
  }

  return ids;
}

/**
 * Ids de personas que ya no son elegibles para la elección indicada: quienes han salido elegidos en
 * cualquier elección cerrada de la sesión (sea anterior o posterior en el orden), incluidas sus
 * rondas de desempate cerradas. Se ignora la propia cadena de la elección (ella y sus desempates).
 * Quien sale elegido sigue pudiendo votar; solo deja de poder ser votado.
 */
export function getExcludedIdsForElection(
  session: {
    id?: string;
    elections: { [id: string]: ElectionForExclusion };
    members: MemberForElectionTally[];
    electionOrder?: string[] | null;
  },
  currentElectionId: string,
  votes: SessionVotesMap
): Set<string> {
  const allElections = Object.values(session.elections);
  const current = session.elections[currentElectionId] ?? allElections.find((e) => e.id === currentElectionId);
  const currentRootId = current ? findRootElection(current, allElections).id : currentElectionId;
  const excluded = new Set<string>();

  for (const el of allElections) {
    // Los desempates se cuentan a través de su elección original.
    if (findParentElection(el, allElections)) continue;
    if (el.id === currentRootId || el.status !== 'Cerrada') continue;
    for (const id of getElectedIdsForClosedElection(el, votes, session.members, allElections)) {
      excluded.add(id);
    }
  }
  return excluded;
}

/**
 * Resultado a fijar al cerrar una elección: recuento sobre el censo de la papeleta
 * (sin quienes ya estaban elegidos), ganadores claros y empatados en el corte.
 */
export function buildElectionResultSnapshot(
  session: {
    elections: { [id: string]: ElectionForExclusion };
    members: MemberForElectionTally[];
    electionOrder?: string[] | null;
  },
  electionId: string,
  votes: SessionVotesMap
): ElectionResultSnapshot | null {
  const election = session.elections[electionId];
  if (!election) return null;
  const excluded = getExcludedIdsForElection(session, electionId, votes);
  const candidateIds = getCandidateIdsForElectionTally(election, session.members).filter(
    (id) => !excluded.has(id)
  );
  const electionVotes = getElectionVoteArrays(electionId, votes, session.members);
  const { sortedResults } = tallyElectionVotes(candidateIds, electionVotes);
  const { electedEntries, tiedCandidates, tiebreakerPositions, tiedVoteCount } = computeTiebreakFromSorted(
    sortedResults,
    election.positionsToElect
  );
  return {
    electedIds: electedEntries.map(([id]) => id),
    tiedIds: tiedCandidates,
    tiebreakerPositions,
    tiedVoteCount,
    tally: sortedResults.map(([id, count]) => ({ id, votes: count })),
    ballotCount: electionVotes.length,
    presentCount: session.members.filter((m) => m.status === 'Presente').length,
  };
}

export interface ElectionOutcome {
  sortedResults: RankedEntry[];
  maxVotes: number;
  electedEntries: RankedEntry[];
  tiedCandidates: string[];
  tiebreakerPositions: number;
  tiedVoteCount: number;
  papeletasEmitidas: number;
  totalPapeletas: number;
  /** true si procede del resultado fijado al cierre (no cambia aunque cambien los miembros). */
  fromSnapshot: boolean;
}

/** Resultado para mostrar: el fijado al cierre si existe; si no, el recuento en vivo. */
export function getElectionOutcome(
  election: ElectionForExclusion,
  members: MemberForElectionTally[],
  votes: SessionVotesMap
): ElectionOutcome {
  if (election.status === 'Cerrada' && election.result) {
    const r = election.result;
    const sortedResults: RankedEntry[] = r.tally.map((t) => [t.id, t.votes]);
    const counts = new Map(sortedResults);
    return {
      sortedResults,
      maxVotes: sortedResults.length > 0 ? sortedResults[0][1] : 0,
      electedEntries: r.electedIds.map((id) => [id, counts.get(id) ?? 0] as RankedEntry),
      tiedCandidates: [...r.tiedIds],
      tiebreakerPositions: r.tiebreakerPositions,
      tiedVoteCount: r.tiedVoteCount,
      papeletasEmitidas: r.ballotCount,
      totalPapeletas: r.presentCount,
      fromSnapshot: true,
    };
  }
  const electionVotes = getElectionVoteArrays(election.id, votes, members);
  const candidateIds = getCandidateIdsForElectionTally(election, members);
  const { sortedResults, maxVotes } = tallyElectionVotes(candidateIds, electionVotes);
  const { electedEntries, tiedCandidates, tiebreakerPositions, tiedVoteCount } = computeTiebreakFromSorted(
    sortedResults,
    election.positionsToElect
  );
  return {
    sortedResults,
    maxVotes,
    electedEntries,
    tiedCandidates,
    tiebreakerPositions,
    tiedVoteCount,
    papeletasEmitidas: electionVotes.length,
    totalPapeletas: members.filter((m) => m.status === 'Presente').length,
    fromSnapshot: false,
  };
}

export function voteSelectionsConflictWithExcluded(
  selections: string[],
  excluded: Set<string>
): boolean {
  return selections.some((s) => s !== '' && excluded.has(s));
}

/** True si alguna selección coincide con alguien ya elegido en otras elecciones de la sesión. */
export function voteSelectionsConflictWithPriorSessionElected(
  session: Parameters<typeof getExcludedIdsForElection>[0],
  currentElectionId: string,
  votes: SessionVotesMap,
  selections: string[]
): boolean {
  const excluded = getExcludedIdsForElection(session, currentElectionId, votes);
  return voteSelectionsConflictWithExcluded(selections, excluded);
}
