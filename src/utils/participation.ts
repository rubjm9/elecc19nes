import type { VotesMap } from '../types';

/** Papeletas emitidas en una elección (un documento de voto por votante y elección). */
export function getVoteCount(votes: VotesMap, electionId: string): number {
  return Object.values(votes).filter((byElection) => Array.isArray(byElection[electionId])).length;
}
