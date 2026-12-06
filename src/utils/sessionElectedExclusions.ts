import {
  tallyElectionVotes,
  computeTiebreakFromSorted,
  tiebreakerElectionName,
} from './electionResults';
import type { ElectionResultSnapshot, RankedEntry } from './electionResults';

/** Miembro mínimo para recuento y papeleta. */
export interface MemberForElectionTally {
  key: string;
  name: string;
  status: string;
  isEligible: boolean;
}

/** Elección mínima para exclusiones y recuento. */
export interface ElectionForExclusion {
  id?: string;
  name: string;
  status: 'Abierta' | 'Cerrada' | 'Prevista';
  candidates?: string[];
  positionsToElect: number;
  /** Elección de la que este desempate es una ronda (enlace estable; los antiguos se enlazan por nombre). */
  parentElectionId?: string;
  /** Número de ronda de desempate (1 = primer desempate). */
  round?: number;
  /** Censo elegible fijado al abrir la elección (ya sin personas elegidas en la sesión). */
  eligibleNames?: string[];
  /** Resultado fijado al cerrar la elección. */
  result?: ElectionResultSnapshot;
  createdAt?: { toMillis?: () => number };
}

export type SessionVotesMap = { [voterKey: string]: { [electionId: string]: string[] } };

/**
 * Nombres candidatos para recuento / exclusiones, alineado con la papeleta:
 * censo fijado al abrir; si no existe (elecciones antiguas), la lista explícita
 * del desempate o los miembros Presente con isEligible en este momento.
 */
export function getCandidateNamesForElectionTally(
  election: Pick<ElectionForExclusion, 'candidates' | 'eligibleNames'>,
  members: MemberForElectionTally[]
): string[] {
  if (Array.isArray(election.eligibleNames)) {
    return [...election.eligibleNames];
  }
  if (election.candidates && election.candidates.length > 0) {
    return [...election.candidates];
  }
  return members
    .filter((m) => m.status === 'Presente' && m.isEligible)
    .map((m) => m.name);
}

/** Misma base de miembros que la papeleta (sin filtrar por ya elegidos). */
export function getBallotBaseMembers<T extends MemberForElectionTally>(
  members: T[],
  election: Pick<ElectionForExclusion, 'candidates' | 'eligibleNames'>
): T[] {
  if (Array.isArray(election.eligibleNames)) {
    return members.filter((m) => election.eligibleNames!.includes(m.name));
  }
  if (election.candidates && election.candidates.length > 0) {
    return members.filter((m) => election.candidates!.includes(m.name));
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
 * Nombres elegidos en una elección ya cerrada (incluye desempate cerrado si aplica).
 * Si hay empate sin desempate cerrado, solo cuenta ganadores claros del padre.
 * Usa el resultado fijado al cierre; solo las elecciones antiguas sin `result` se recalculan.
 */
export function getElectedNamesForClosedElection(
  election: ElectionForExclusion,
  votes: SessionVotesMap,
  sessionMembers: MemberForElectionTally[],
  allElections: ElectionForExclusion[],
  depth = 0
): string[] {
  if (election.status !== 'Cerrada' || !election.id || depth > 10) return [];

  let names: string[];
  let hasTie: boolean;
  if (election.result) {
    names = [...election.result.electedNames];
    hasTie = election.result.tiedNames.length > 0;
  } else {
    const candidateNames = getCandidateNamesForElectionTally(election, sessionMembers);
    const electionVotes = getElectionVoteArrays(election.id, votes, sessionMembers);
    const { sortedResults } = tallyElectionVotes(candidateNames, electionVotes);
    const { electedEntries, tiedCandidates } = computeTiebreakFromSorted(
      sortedResults,
      election.positionsToElect
    );
    names = electedEntries.map(([n]) => n);
    hasTie = tiedCandidates.length > 0;
  }

  if (hasTie) {
    const tb = findTiebreakerElection(election, allElections);
    if (tb && tb.status === 'Cerrada') {
      names.push(...getElectedNamesForClosedElection(tb, votes, sessionMembers, allElections, depth + 1));
    }
  }

  return names;
}

/**
 * Personas que ya no son elegibles para la elección indicada: quienes han salido elegidos en
 * cualquier elección cerrada de la sesión (sea anterior o posterior en el orden), incluidas sus
 * rondas de desempate cerradas. Se ignora la propia cadena de la elección (ella y sus desempates).
 * Quien sale elegido sigue pudiendo votar; solo deja de poder ser votado.
 */
export function getExcludedNamesForElection(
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
    for (const n of getElectedNamesForClosedElection(el, votes, session.members, allElections)) {
      excluded.add(n);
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
  const excluded = getExcludedNamesForElection(session, electionId, votes);
  const candidateNames = getCandidateNamesForElectionTally(election, session.members).filter(
    (n) => !excluded.has(n)
  );
  const electionVotes = getElectionVoteArrays(electionId, votes, session.members);
  const { sortedResults } = tallyElectionVotes(candidateNames, electionVotes);
  const { electedEntries, tiedCandidates, tiebreakerPositions, tiedVoteCount } = computeTiebreakFromSorted(
    sortedResults,
    election.positionsToElect
  );
  return {
    electedNames: electedEntries.map(([n]) => n),
    tiedNames: tiedCandidates,
    tiebreakerPositions,
    tiedVoteCount,
    tally: sortedResults.map(([name, count]) => ({ name, votes: count })),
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
    const sortedResults: RankedEntry[] = r.tally.map((t) => [t.name, t.votes]);
    const counts = new Map(sortedResults);
    return {
      sortedResults,
      maxVotes: sortedResults.length > 0 ? sortedResults[0][1] : 0,
      electedEntries: r.electedNames.map((n) => [n, counts.get(n) ?? 0] as RankedEntry),
      tiedCandidates: [...r.tiedNames],
      tiebreakerPositions: r.tiebreakerPositions,
      tiedVoteCount: r.tiedVoteCount,
      papeletasEmitidas: r.ballotCount,
      totalPapeletas: r.presentCount,
      fromSnapshot: true,
    };
  }
  const electionVotes = getElectionVoteArrays(election.id, votes, members);
  const candidateNames = getCandidateNamesForElectionTally(election, members);
  const { sortedResults, maxVotes } = tallyElectionVotes(candidateNames, electionVotes);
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

/** True si alguna selección coincide con un nombre ya elegido en elecciones anteriores de la sesión. */
export function voteSelectionsConflictWithPriorSessionElected(
  session: Parameters<typeof getExcludedNamesForElection>[0],
  currentElectionId: string,
  votes: SessionVotesMap,
  selections: string[]
): boolean {
  const excluded = getExcludedNamesForElection(session, currentElectionId, votes);
  return voteSelectionsConflictWithExcluded(selections, excluded);
}
