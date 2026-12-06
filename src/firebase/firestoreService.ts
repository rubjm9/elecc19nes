import { 
  collection, 
  doc, 
  addDoc, 
  updateDoc, 
  getCountFromServer,
  query,
  where,
  onSnapshot,
  writeBatch,
  Timestamp,
} from 'firebase/firestore';
import type { DocumentData } from 'firebase/firestore';
import type { ElectionResultSnapshot, LegacyElectionResultSnapshot } from '../utils/electionResults';
import {
  callCastVote,
  callCloseElection,
  callAllocateVoterKeys,
  callDeleteElection,
  callDeleteMember,
  callDeleteSession,
  callGetMyVotes,
  callOpenElection,
  callReorderElections,
  getRejectionReason,
} from './functions';
import { db } from './config';

// Tipos de Firestore
export interface FirestoreMember {
  id: string;
  name: string;
  email: string | null;
  key: string;
  status: 'Presente' | 'Invitado';
  isEligible: boolean;
  sessionId: string;
  createdAt?: Timestamp;
}

export interface FirestoreElection {
  id?: string;
  name: string;
  description: string;
  positionsToElect: number;
  status: 'Abierta' | 'Cerrada' | 'Prevista';
  /** Solo en desempates: ids de los empatados (las elecciones antiguas guardan nombres). */
  candidates?: string[];
  /** Solo en desempates: elección de la que son una ronda. */
  parentElectionId?: string;
  /** Solo en desempates: número de ronda (1 = primer desempate). */
  round?: number;
  /** Censo elegible (ids de miembro) fijado al abrir la elección. */
  eligibleIds?: string[];
  /** Nombres de ese censo, para que los votantes (que no leen `members`) vean la papeleta. */
  candidateNames?: { [memberId: string]: string };
  /** Antiguo: censo por nombres. Se lee con `normalizeElection`; ya no se escribe. */
  eligibleNames?: string[];
  /** Resultado fijado al cerrar la elección (las elecciones antiguas lo guardan con nombres). */
  result?: ElectionResultSnapshot | LegacyElectionResultSnapshot;
  sessionId: string;
  createdAt?: Timestamp;
}

export interface FirestoreSession {
  id?: string;
  name: string;
  createdBy: string;
  createdAt?: Timestamp;
  /** Orden de visualización de elecciones (ids). Si no existe, se usa orden por createdAt. */
  electionOrder?: string[];
}

export interface FirestoreVote {
  id?: string;
  voterKey: string;
  electionId: string;
  sessionId: string;
  selections: string[];
  createdAt?: Timestamp;
}

/** Escritura local aplicada pero el servidor no confirmó a tiempo (p. ej. red inestable). */
export const VOTE_CONFIRM_TIMEOUT_ERROR = 'VOTE_CONFIRM_TIMEOUT';
/** Convierte un rechazo del servidor en Error(motivo) para que la UI muestre un mensaje claro. */
function toRejectionError(error: unknown): unknown {
  const reason = getRejectionReason(error);
  return reason ? new Error(reason) : error;
}

const VOTE_SERVER_CONFIRM_MS = 25_000;
const MEMBER_BATCH_SIZE = 400;

/** Ordena por createdAt ascendente para que, ante duplicados heredados, prevalezca el voto más reciente. */
const sortVoteDocsByCreatedAt = <T extends { data: () => DocumentData | undefined }>(docs: T[]): T[] => {
  const ms = (d: T) => {
    const c = d.data()?.createdAt as Timestamp | undefined;
    return c && typeof c.toMillis === 'function' ? c.toMillis() : 0;
  };
  return [...docs].sort((a, b) => ms(a) - ms(b));
};

// Servicios de Firestore
export class FirestoreService {
  // === SESIONES ===
  static async createSession(session: Omit<FirestoreSession, 'id' | 'createdAt'>) {
    try {
      const docRef = await addDoc(collection(db, 'sessions'), {
        ...session,
        createdAt: Timestamp.now()
      });
      return docRef.id;
    } catch (error) {
      console.error('Error creating session:', error);
      throw error;
    }
  }

  /** Cambia el nombre de la sesión (el orden de elecciones solo lo cambia reorderElections). */
  static async renameSession(sessionId: string, name: string) {
    await updateDoc(doc(db, 'sessions', sessionId), { name });
  }

  /**
   * Reordena las elecciones en el servidor. Solo se pueden mover las 'Prevista': las abiertas y
   * cerradas conservan su posición (ORDER_LOCKED).
   */
  static async reorderElections(sessionId: string, electionIds: string[]) {
    try {
      await callReorderElections({ sessionId, electionIds });
      return true;
    } catch (error) {
      console.error('Error reordering elections:', error);
      throw toRejectionError(error);
    }
  }

  /** Borrado en el servidor (superadmin): sesión, miembros, elecciones y votos, sin límite de 500. */
  static async deleteSession(sessionId: string) {
    try {
      await callDeleteSession({ sessionId });
      return true;
    } catch (error) {
      console.error('Error deleting session:', error);
      throw toRejectionError(error);
    }
  }

  // === MIEMBROS ===
  /** Crea miembros en lotes de 400 (un WriteBatch admite como máximo 500 operaciones). */
  static async createMembers(members: Omit<FirestoreMember, 'id' | 'createdAt'>[]) {
    try {
      const memberIds: string[] = [];
      for (let i = 0; i < members.length; i += MEMBER_BATCH_SIZE) {
        const batch = writeBatch(db);
        members.slice(i, i + MEMBER_BATCH_SIZE).forEach((member) => {
          const docRef = doc(collection(db, 'members'));
          batch.set(docRef, { ...member, createdAt: Timestamp.now() });
          memberIds.push(docRef.id);
        });
        await batch.commit();
      }
      return memberIds;
    } catch (error) {
      console.error('Error creating members:', error);
      throw error;
    }
  }

  /** Reserva claves nuevas en el servidor: únicas entre sí y en toda la base de datos. */
  static async allocateUniqueKeys(count: number): Promise<string[]> {
    if (count <= 0) return [];
    const keys: string[] = [];
    // El servidor admite hasta 2000 por llamada.
    for (let done = 0; done < count; done += 2000) {
      const res = await callAllocateVoterKeys({ count: Math.min(2000, count - done) });
      keys.push(...res.data.keys);
    }
    return keys;
  }

  static async updateMember(memberId: string, updates: Partial<FirestoreMember>) {
    try {
      const memberRef = doc(db, 'members', memberId);
      await updateDoc(memberRef, updates);
    } catch (error) {
      console.error('Error updating member:', error);
      throw error;
    }
  }

  /** Borrado en el servidor (superadmin): el miembro y los votos emitidos con su clave. */
  static async deleteMember(memberId: string) {
    try {
      await callDeleteMember({ memberId });
      return true;
    } catch (error) {
      console.error('Error deleting member:', error);
      throw toRejectionError(error);
    }
  }

  // === ELECCIONES ===
  static async createElection(election: Omit<FirestoreElection, 'id' | 'createdAt'>) {
    try {
      const docRef = await addDoc(collection(db, 'elections'), {
        ...election,
        createdAt: Timestamp.now()
      });
      return docRef.id;
    } catch (error) {
      console.error('Error creating election:', error);
      throw error;
    }
  }

  /** Abre la elección en el servidor fijando el censo elegible (sin personas ya elegidas). */
  static async openElection(sessionId: string, electionId: string) {
    try {
      const res = await callOpenElection({ sessionId, electionId });
      return res.data;
    } catch (error) {
      console.error('Error opening election:', error);
      throw toRejectionError(error);
    }
  }

  /**
   * Cierra la elección en el servidor: fija el resultado y, si hay empate entre elegibles,
   * crea la ronda de desempate (idempotente).
   */
  static async closeElection(sessionId: string, electionId: string) {
    try {
      const res = await callCloseElection({ sessionId, electionId });
      return res.data;
    } catch (error) {
      console.error('Error closing election:', error);
      throw toRejectionError(error);
    }
  }

  /** Borrado en el servidor (superadmin): elección, sus desempates y sus votos. */
  static async deleteElection(electionId: string, sessionId?: string) {
    try {
      await callDeleteElection({ electionId, sessionId });
      return true;
    } catch (error) {
      console.error('Error deleting election:', error);
      throw toRejectionError(error);
    }
  }

  // === VOTOS ===
  /**
   * Registra el voto en el servidor (Cloud Function `castVote`). La identidad (sesión, miembro y
   * clave) sale de los claims de Auth del votante; el servidor valida elección Abierta, votante
   * Presente y selecciones dentro del censo elegible.
   */
  static async castVote(vote: { electionId: string; selections: string[] }) {
    try {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const res = await Promise.race([
          callCastVote({ electionId: vote.electionId, selections: vote.selections }),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error(VOTE_CONFIRM_TIMEOUT_ERROR)), VOTE_SERVER_CONFIRM_MS);
          }),
        ]);
        return res.data.voteId;
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch (error) {
      console.error('Error casting vote:', error);
      throw toRejectionError(error);
    }
  }

  /** Votos propios del votante autenticado (los votantes no pueden leer la colección votes). */
  static async getMyVotes(): Promise<{ [electionId: string]: string[] }> {
    const res = await callGetMyVotes();
    return res.data.votes ?? {};
  }

  // === SUSCRIPCIONES EN TIEMPO REAL ===
  
  // Escuchar las sesiones de un administrador (createdBy) o todas (null: superadmin).
  static subscribeToSessions(
    createdBy: string | null,
    callback: (sessions: { [key: string]: FirestoreSession }) => void,
    onError?: (error: Error) => void
  ) {
    const source = createdBy === null
      ? collection(db, 'sessions')
      : query(collection(db, 'sessions'), where('createdBy', '==', createdBy));
    return onSnapshot(source, (snapshot) => {
      const sessions: { [key: string]: FirestoreSession } = {};
      snapshot.forEach((doc) => {
        sessions[doc.id] = { ...doc.data() as FirestoreSession, id: doc.id };
      });
      callback(sessions);
    }, (error) => {
      console.error('Error in subscribeToSessions:', error);
      onError?.(error);
    });
  }

  /** Cuántos miembros tiene cada sesión (consulta de agregación: no descarga los documentos). */
  static async countMembers(sessionId: string): Promise<number> {
    const snap = await getCountFromServer(query(collection(db, 'members'), where('sessionId', '==', sessionId)));
    return snap.data().count;
  }

  // Escuchar cambios en una sesión específica
  static subscribeToSession(sessionId: string, callback: (session: FirestoreSession | null) => void, onError?: (error: Error) => void) {
    return onSnapshot(doc(db, 'sessions', sessionId), (snapshot) => {
      if (snapshot.exists()) {
        callback({ ...snapshot.data() as FirestoreSession, id: snapshot.id });
      } else {
        callback(null);
      }
    }, (error) => {
      console.error('Error in subscribeToSession:', error);
      onError?.(error);
    });
  }

  // Escuchar cambios en miembros de una sesión
  static subscribeToMembers(sessionId: string, callback: (members: FirestoreMember[]) => void, onError?: (error: Error) => void) {
    const q = query(collection(db, 'members'), where('sessionId', '==', sessionId));
    return onSnapshot(q, (snapshot) => {
      const members: FirestoreMember[] = [];
      snapshot.forEach((doc) => {
        members.push({ ...doc.data() as FirestoreMember, id: doc.id });
      });
      callback(members);
    }, (error) => {
      console.error('Error in subscribeToMembers:', error);
      onError?.(error);
    });
  }

  // Escuchar cambios en elecciones de una sesión
  static subscribeToElections(sessionId: string, callback: (elections: { [key: string]: FirestoreElection }) => void, onError?: (error: Error) => void) {
    const q = query(collection(db, 'elections'), where('sessionId', '==', sessionId));
    return onSnapshot(q, (snapshot) => {
      const elections: { [key: string]: FirestoreElection } = {};
      snapshot.forEach((doc) => {
        elections[doc.id] = { ...doc.data() as FirestoreElection, id: doc.id };
      });
      callback(elections);
    }, (error) => {
      console.error('Error in subscribeToElections:', error);
      onError?.(error);
    });
  }

  // Escuchar cambios en votos de una sesión
  static subscribeToVotes(sessionId: string, callback: (votes: { [voterKey: string]: { [electionId: string]: string[] } }) => void, onError?: (error: Error) => void) {
    const q = query(collection(db, 'votes'), where('sessionId', '==', sessionId));
    return onSnapshot(q, (snapshot) => {
      const votes: { [voterKey: string]: { [electionId: string]: string[] } } = {};
      sortVoteDocsByCreatedAt(snapshot.docs).forEach((doc) => {
        const vote = doc.data() as FirestoreVote;
        if (!votes[vote.voterKey]) {
          votes[vote.voterKey] = {};
        }
        votes[vote.voterKey][vote.electionId] = vote.selections;
      });
      callback(votes);
    }, (error) => {
      console.error('Error in subscribeToVotes:', error);
      onError?.(error);
    });
  }
}
