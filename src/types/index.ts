import type { FirestoreMember, FirestoreElection, FirestoreSession } from '../firebase/firestoreService';
import type { NormalizedElection } from '../utils/memberIdentity';

export type { AdminIdentity as User } from '../firebase/auth';

/** Miembro del censo; `id` es la identidad estable que usan selecciones, candidatos y resultados. */
export type Member = FirestoreMember;

/** Elección ya normalizada a ids de miembro (las antiguas guardaban nombres). */
export type Election = NormalizedElection<FirestoreElection>;

export interface Session extends FirestoreSession {
  members: Member[];
  elections: { [id: string]: Election };
}

/** { voterKey: { electionId: ids de miembro votados } } */
export type VotesMap = { [voterKey: string]: { [electionId: string]: string[] } };
