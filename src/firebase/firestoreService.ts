import { 
  collection, 
  doc, 
  addDoc, 
  updateDoc, 
  deleteDoc,
  getDoc,
  getDocs, 
  query,
  where,
  onSnapshot,
  writeBatch,
  Timestamp,
} from 'firebase/firestore';
import type { DocumentData } from 'firebase/firestore';
import type { ElectionResultSnapshot } from '../utils/electionResults';
import { ELECTION_REJECTIONS } from '../utils/electionAuthority';
import {
  callCastVote,
  callCloseElection,
  callDeleteElection,
  callDeleteSession,
  callGetMyVotes,
  callOpenElection,
  getRejectionReason,
} from './functions';
import { db } from './config';
import { generateUniqueKeys } from '../utils/voterKeys';

// Tipos de Firestore
export interface FirestoreMember {
  id?: string;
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
  candidates?: string[];
  /** Solo en desempates: elección de la que son una ronda. */
  parentElectionId?: string;
  /** Solo en desempates: número de ronda (1 = primer desempate). */
  round?: number;
  /** Censo elegible fijado al abrir la elección. */
  eligibleNames?: string[];
  /** Resultado fijado al cerrar la elección. */
  result?: ElectionResultSnapshot;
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
/** Falta sessionId en el payload del voto. */
export const VOTE_MISSING_SESSION_ERROR = ELECTION_REJECTIONS.MISSING_SESSION;

/** La elección no existe o no está Abierta en el momento de registrar el voto. */
export const VOTE_ELECTION_CLOSED_ERROR = ELECTION_REJECTIONS.ELECTION_NOT_OPEN;

/** La elección no existe. */
export const ELECTION_NOT_FOUND_ERROR = ELECTION_REJECTIONS.ELECTION_NOT_FOUND;
/** Transición de estado no válida (p. ej. cerrar una elección que no está Abierta). */
export const ELECTION_INVALID_TRANSITION_ERROR = ELECTION_REJECTIONS.ELECTION_INVALID_TRANSITION;

/** Convierte un rechazo del servidor en Error(motivo) para que la UI muestre un mensaje claro. */
function toRejectionError(error: unknown): unknown {
  const reason = getRejectionReason(error);
  return reason ? new Error(reason) : error;
}

const VOTE_SERVER_CONFIRM_MS = 25_000;

/** ID determinista: un único documento por (elección, votante); hace idempotentes los reintentos. */
export const getVoteDocId = (electionId: string, voterKey: string) => `${electionId}_${voterKey}`;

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

  /** Lee una sesión concreta (admins y votantes de esa sesión, según las reglas). */
  static async getSession(sessionId: string): Promise<FirestoreSession | null> {
    const snap = await getDoc(doc(db, 'sessions', sessionId));
    return snap.exists() ? { ...(snap.data() as FirestoreSession), id: snap.id } : null;
  }

  static async getSessions() {
    try {
      const querySnapshot = await getDocs(collection(db, 'sessions'));
      const sessions: { [key: string]: FirestoreSession } = {};
      
      querySnapshot.forEach((doc) => {
        sessions[doc.id] = { ...doc.data() as FirestoreSession, id: doc.id };
      });
      
      return sessions;
    } catch (error) {
      console.error('Error getting sessions:', error);
      throw error;
    }
  }

  static async getSessionsByCreator(createdBy: string) {
    try {
      const q = query(collection(db, 'sessions'), where('createdBy', '==', createdBy));
      const querySnapshot = await getDocs(q);
      const sessions: { [key: string]: FirestoreSession } = {};
      
      querySnapshot.forEach((doc) => {
        sessions[doc.id] = { ...doc.data() as FirestoreSession, id: doc.id };
      });
      
      return sessions;
    } catch (error) {
      console.error('Error getting sessions by creator:', error);
      throw error;
    }
  }

  static async updateSession(sessionId: string, updates: Partial<Pick<FirestoreSession, 'electionOrder' | 'name'>>) {
    try {
      const sessionRef = doc(db, 'sessions', sessionId);
      await updateDoc(sessionRef, updates);
      return true;
    } catch (error) {
      console.error('Error updating session:', error);
      throw error;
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
  static async createMember(member: Omit<FirestoreMember, 'id' | 'createdAt'>) {
    try {
      const docRef = await addDoc(collection(db, 'members'), {
        ...member,
        createdAt: Timestamp.now()
      });
      return docRef.id;
    } catch (error) {
      console.error('Error creating member:', error);
      throw error;
    }
  }

  static async createMembers(members: Omit<FirestoreMember, 'id' | 'createdAt'>[]) {
    try {
      const batch = writeBatch(db);
      const memberIds: string[] = [];

      members.forEach((member) => {
        const docRef = doc(collection(db, 'members'));
        batch.set(docRef, { ...member, createdAt: Timestamp.now() });
        memberIds.push(docRef.id);
      });

      await batch.commit();
      return memberIds;
    } catch (error) {
      console.error('Error creating members:', error);
      throw error;
    }
  }

  static async getMembersBySession(sessionId: string) {
    try {
      const q = query(collection(db, 'members'), where('sessionId', '==', sessionId));
      const querySnapshot = await getDocs(q);
      const members: FirestoreMember[] = [];
      
      querySnapshot.forEach((doc) => {
        members.push({ ...doc.data() as FirestoreMember, id: doc.id });
      });
      
      return members;
    } catch (error) {
      console.error('Error getting members by session:', error);
      throw error;
    }
  }

  /**
   * Devuelve cuáles de las claves dadas ya existen en cualquier sesión (solo admins).
   * Así las claves nuevas no colisionan globalmente; `redeemVoterKey` rechaza las ambiguas.
   */
  static async findTakenKeys(keys: string[]): Promise<Set<string>> {
    const taken = new Set<string>();
    const unique = Array.from(new Set(keys));
    for (let i = 0; i < unique.length; i += 30) {
      const chunk = unique.slice(i, i + 30);
      const snap = await getDocs(query(collection(db, 'members'), where('key', 'in', chunk)));
      snap.forEach((d) => {
        const k = (d.data() as FirestoreMember).key;
        if (k) taken.add(k);
      });
    }
    return taken;
  }

  /**
   * Genera `count` claves de votante distintas entre sí y que no existen en ninguna sesión.
   * Reintenta solo las que colisionan; tras varios intentos falla en vez de arriesgar duplicados.
   */
  static async allocateUniqueKeys(count: number): Promise<string[]> {
    if (count <= 0) return [];
    const avoid = new Set<string>();
    let keys = generateUniqueKeys(count, avoid);
    for (let attempt = 0; attempt < 5; attempt++) {
      const taken = await this.findTakenKeys(keys);
      if (taken.size === 0) return keys;
      taken.forEach((k) => avoid.add(k));
      const kept = keys.filter((k) => !taken.has(k));
      kept.forEach((k) => avoid.add(k));
      keys = [...kept, ...generateUniqueKeys(keys.length - kept.length, avoid)];
    }
    throw new Error('KEY_ALLOCATION_FAILED');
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

  static async deleteMember(memberId: string) {
    try {
      await deleteDoc(doc(db, 'members', memberId));
      return true;
    } catch (error) {
      console.error('Error deleting member:', error);
      throw error;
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

  static async getElectionsBySession(sessionId: string) {
    try {
      const q = query(collection(db, 'elections'), where('sessionId', '==', sessionId));
      const querySnapshot = await getDocs(q);
      const elections: { [key: string]: FirestoreElection } = {};
      
      querySnapshot.forEach((doc) => {
        elections[doc.id] = { ...doc.data() as FirestoreElection, id: doc.id };
      });
      
      return elections;
    } catch (error) {
      console.error('Error getting elections by session:', error);
      throw error;
    }
  }

  static async updateElection(electionId: string, updates: Partial<FirestoreElection>) {
    try {
      const electionRef = doc(db, 'elections', electionId);
      await updateDoc(electionRef, updates);
    } catch (error) {
      console.error('Error updating election:', error);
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

  static async getVotesBySession(sessionId: string) {
    try {
      const q = query(collection(db, 'votes'), where('sessionId', '==', sessionId));
      const querySnapshot = await getDocs(q);
      const votes: { [voterKey: string]: { [electionId: string]: string[] } } = {};
      
      sortVoteDocsByCreatedAt(querySnapshot.docs).forEach((doc) => {
        const vote = doc.data() as FirestoreVote;
        if (!votes[vote.voterKey]) {
          votes[vote.voterKey] = {};
        }
        votes[vote.voterKey][vote.electionId] = vote.selections;
      });
      
      return votes;
    } catch (error) {
      console.error('Error getting votes by session:', error);
      throw error;
    }
  }

  // === SUSCRIPCIONES EN TIEMPO REAL ===
  
  // Escuchar cambios en todas las sesiones
  static subscribeToSessions(callback: (sessions: { [key: string]: FirestoreSession }) => void, onError?: (error: Error) => void) {
    return onSnapshot(collection(db, 'sessions'), (snapshot) => {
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

  // Escuchar cambios en votos de una elección específica
  static subscribeToVotesByElection(electionId: string, callback: (votes: { [voterKey: string]: string[] }) => void, onError?: (error: Error) => void) {
    const q = query(collection(db, 'votes'), where('electionId', '==', electionId));
    return onSnapshot(q, (snapshot) => {
      const votes: { [voterKey: string]: string[] } = {};
      sortVoteDocsByCreatedAt(snapshot.docs).forEach((doc) => {
        const vote = doc.data() as FirestoreVote;
        votes[vote.voterKey] = vote.selections;
      });
      callback(votes);
    }, (error) => {
      console.error('Error in subscribeToVotesByElection:', error);
      onError?.(error);
    });
  }
}
