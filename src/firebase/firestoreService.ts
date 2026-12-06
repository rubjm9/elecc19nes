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
  runTransaction,
  Timestamp,
} from 'firebase/firestore';
import type { DocumentData, DocumentReference } from 'firebase/firestore';
import type { ElectionResultSnapshot } from '../utils/electionResults';
import { buildElectionResultSnapshot } from '../utils/sessionElectedExclusions';
import type { ElectionForExclusion, SessionVotesMap } from '../utils/sessionElectedExclusions';
import { db } from './config';
import bcrypt from 'bcryptjs';

// Tipos actualizados para Firestore
export interface FirestoreAdmin {
  id?: string;
  username: string;
  pass: string;
  role: 'manager' | 'superadmin';
  name: string;
  createdAt?: Timestamp;
}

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
export const VOTE_MISSING_SESSION_ERROR = 'MISSING_SESSION_ID';

/** La elección no existe o no está Abierta en el momento de registrar el voto. */
export const VOTE_ELECTION_CLOSED_ERROR = 'ELECTION_NOT_OPEN';

/** La elección no existe. */
export const ELECTION_NOT_FOUND_ERROR = 'ELECTION_NOT_FOUND';
/** Transición de estado no válida (p. ej. cerrar una elección que no está Abierta). */
export const ELECTION_INVALID_TRANSITION_ERROR = 'ELECTION_INVALID_TRANSITION';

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
  // === ADMINISTRADORES ===
  static async createAdmin(admin: Omit<FirestoreAdmin, 'id' | 'createdAt'>) {
    try {
      // Cifrar la contraseña antes de guardarla
      const hashedPassword = await bcrypt.hash(admin.pass, 10);
      
      const docRef = await addDoc(collection(db, 'admins'), {
        ...admin,
        pass: hashedPassword,
        createdAt: Timestamp.now()
      });
      return docRef.id;
    } catch (error) {
      console.error('Error creating admin:', error);
      throw error;
    }
  }

  static async deleteAdmin(adminId: string) {
    try {
      await deleteDoc(doc(db, 'admins', adminId));
      console.log('Admin deleted successfully');
      return true;
    } catch (error) {
      console.error('Error deleting admin:', error);
      throw error;
    }
  }

  static async getAdmins() {
    try {
      const querySnapshot = await getDocs(collection(db, 'admins'));
      const admins: { [key: string]: FirestoreAdmin } = {};
      
      querySnapshot.forEach((doc) => {
        const data = doc.data() as FirestoreAdmin;
        // Usar el nombre como key para mantener compatibilidad
        const adminKey = data.name.toLowerCase().replace(/\s+/g, '');
        admins[adminKey] = { ...data, id: doc.id };
      });
      
      return admins;
    } catch (error) {
      console.error('Error getting admins:', error);
      throw error;
    }
  }

  static async getAdminByCredentials(username: string, password: string) {
    try {
      const admins = await this.getAdmins();
      
      // Buscar admin por username
      let admin = null;
      let adminKey = '';
      
      for (const [key, adminData] of Object.entries(admins)) {
        if (adminData.username === username) {
          admin = adminData;
          adminKey = key;
          break;
        }
      }
      
      if (admin) {
        // Verificar contraseña usando bcrypt
        const isValidPassword = await bcrypt.compare(password, admin.pass);
        if (isValidPassword) {
          return { ...admin, id: adminKey };
        }
      }
      
      return null;
    } catch (error) {
      console.error('Error getting admin by credentials:', error);
      throw error;
    }
  }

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

  static async deleteSession(sessionId: string) {
    try {
      const [votesQ, electionsQ, membersQ] = [
        query(collection(db, 'votes'), where('sessionId', '==', sessionId)),
        query(collection(db, 'elections'), where('sessionId', '==', sessionId)),
        query(collection(db, 'members'), where('sessionId', '==', sessionId))
      ];
      const [votesSnap, electionsSnap, membersSnap] = await Promise.all([
        getDocs(votesQ),
        getDocs(electionsQ),
        getDocs(membersQ)
      ]);
      const batch = writeBatch(db);
      votesSnap.docs.forEach((d) => batch.delete(d.ref));
      electionsSnap.docs.forEach((d) => batch.delete(d.ref));
      membersSnap.docs.forEach((d) => batch.delete(d.ref));
      batch.delete(doc(db, 'sessions', sessionId));
      await batch.commit();
      return true;
    } catch (error) {
      console.error('Error deleting session:', error);
      throw error;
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

  static async findMemberByKey(key: string) {
    try {
      const q = query(collection(db, 'members'), where('key', '==', key));
      const querySnapshot = await getDocs(q);
      
      if (!querySnapshot.empty) {
        const doc = querySnapshot.docs[0];
        return { ...doc.data() as FirestoreMember, id: doc.id };
      }
      
      return null;
    } catch (error) {
      console.error('Error finding member by key:', error);
      throw error;
    }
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

  /**
   * Abre una elección fijando el censo elegible (Presentes con isEligible) en ese instante.
   * Idempotente si ya está Abierta; solo se abre desde Prevista.
   */
  static async openElection(sessionId: string, electionId: string) {
    const members = await this.getMembersBySession(sessionId);
    const eligibleNames = members.filter((m) => m.status === 'Presente' && m.isEligible).map((m) => m.name);
    const electionRef = doc(db, 'elections', electionId);
    await runTransaction(db, async (tx) => {
      const snap = await tx.get(electionRef);
      if (!snap.exists()) throw new Error(ELECTION_NOT_FOUND_ERROR);
      const election = snap.data() as FirestoreElection;
      if (election.status === 'Abierta') return;
      if (election.status !== 'Prevista') throw new Error(ELECTION_INVALID_TRANSITION_ERROR);
      tx.update(electionRef, { status: 'Abierta', eligibleNames });
    });
  }

  /**
   * Cierra una elección y fija su resultado. Los votos de esta elección se releen dentro de la
   * transacción (los votos escriben leyendo la elección, así que no pueden colarse tras el cierre).
   * Idempotente si ya está Cerrada; solo se cierra desde Abierta.
   */
  static async closeElection(sessionId: string, electionId: string) {
    const [sessionSnap, electionsSnap, membersSnap, votesSnap] = await Promise.all([
      getDoc(doc(db, 'sessions', sessionId)),
      getDocs(query(collection(db, 'elections'), where('sessionId', '==', sessionId))),
      getDocs(query(collection(db, 'members'), where('sessionId', '==', sessionId))),
      getDocs(query(collection(db, 'votes'), where('sessionId', '==', sessionId))),
    ]);
    const members = membersSnap.docs.map((d) => d.data() as FirestoreMember);
    const electionOrder = (sessionSnap.data()?.electionOrder as string[] | undefined) ?? null;
    const elections: { [id: string]: ElectionForExclusion } = {};
    electionsSnap.forEach((d) => {
      elections[d.id] = { ...(d.data() as FirestoreElection), id: d.id } as ElectionForExclusion;
    });

    // Votos del resto de elecciones (para las exclusiones de elecciones antiguas sin resultado fijado).
    const otherVotes: SessionVotesMap = {};
    sortVoteDocsByCreatedAt(votesSnap.docs).forEach((d) => {
      const v = d.data() as FirestoreVote;
      if (v.electionId === electionId) return;
      (otherVotes[v.voterKey] ??= {})[v.electionId] = v.selections;
    });

    // Documentos de voto de esta elección: los encontrados por consulta + los ids deterministas de cada miembro.
    const voteRefs = new Map<string, DocumentReference>();
    votesSnap.docs.filter((d) => d.data().electionId === electionId).forEach((d) => voteRefs.set(d.id, d.ref));
    members.forEach((m) => {
      const id = getVoteDocId(electionId, m.key);
      if (!voteRefs.has(id)) voteRefs.set(id, doc(db, 'votes', id));
    });

    const electionRef = doc(db, 'elections', electionId);
    await runTransaction(db, async (tx) => {
      const electionSnap = await tx.get(electionRef);
      if (!electionSnap.exists()) throw new Error(ELECTION_NOT_FOUND_ERROR);
      const current = { ...(electionSnap.data() as FirestoreElection), id: electionId } as ElectionForExclusion;
      if (current.status === 'Cerrada') return;
      if (current.status !== 'Abierta') throw new Error(ELECTION_INVALID_TRANSITION_ERROR);

      const freshVoteSnaps = await Promise.all([...voteRefs.values()].map((ref) => tx.get(ref)));
      const votes: SessionVotesMap = { ...otherVotes };
      sortVoteDocsByCreatedAt(freshVoteSnaps.filter((v) => v.exists())).forEach((v) => {
        const data = v.data() as FirestoreVote;
        votes[data.voterKey] = { ...(votes[data.voterKey] ?? {}), [electionId]: data.selections };
      });

      const result = buildElectionResultSnapshot(
        { elections: { ...elections, [electionId]: current }, members, electionOrder },
        electionId,
        votes
      );
      if (!result) throw new Error(ELECTION_NOT_FOUND_ERROR);
      tx.update(electionRef, { status: 'Cerrada', result });
    });
  }

  static async deleteElection(electionId: string) {
    try {
      const votesQ = query(collection(db, 'votes'), where('electionId', '==', electionId));
      const votesSnap = await getDocs(votesQ);
      const batch = writeBatch(db);
      votesSnap.docs.forEach((d) => batch.delete(d.ref));
      batch.delete(doc(db, 'elections', electionId));
      await batch.commit();
      return true;
    } catch (error) {
      console.error('Error deleting election:', error);
      throw error;
    }
  }

  // === VOTOS ===
  static async castVote(vote: Omit<FirestoreVote, 'id' | 'createdAt'>) {
    try {
      if (!vote.sessionId || String(vote.sessionId).trim() === '') {
        throw new Error(VOTE_MISSING_SESSION_ERROR);
      }

      const voteId = getVoteDocId(vote.electionId, vote.voterKey);
      const voteRef = doc(db, 'votes', voteId);
      const electionRef = doc(db, 'elections', vote.electionId);

      // Documentos heredados (id aleatorio) del mismo votante y elección: se eliminan al escribir el definitivo.
      const legacySnap = await getDocs(
        query(
          collection(db, 'votes'),
          where('voterKey', '==', vote.voterKey),
          where('electionId', '==', vote.electionId)
        )
      );
      const legacyRefs = legacySnap.docs.filter((d) => d.id !== voteId).map((d) => d.ref);

      // La transacción solo confirma con el servidor; si la elección se cierra entre medias, falla.
      const transaction = runTransaction(db, async (tx) => {
        const electionSnap = await tx.get(electionRef);
        const election = electionSnap.exists() ? (electionSnap.data() as FirestoreElection) : null;
        if (!election || election.status !== 'Abierta' || election.sessionId !== vote.sessionId) {
          throw new Error(VOTE_ELECTION_CLOSED_ERROR);
        }
        legacyRefs.forEach((ref) => tx.delete(ref));
        tx.set(voteRef, {
          voterKey: vote.voterKey,
          electionId: vote.electionId,
          sessionId: vote.sessionId,
          selections: vote.selections,
          createdAt: Timestamp.now(),
        });
      });

      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          transaction,
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(new Error(VOTE_CONFIRM_TIMEOUT_ERROR)), VOTE_SERVER_CONFIRM_MS);
          }),
        ]);
      } finally {
        if (timer) clearTimeout(timer);
      }
      return voteId;
    } catch (error) {
      console.error('Error casting vote:', error);
      throw error;
    }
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

  static async getVotesByVoter(voterKey: string, sessionId: string) {
    try {
      const q = query(
        collection(db, 'votes'),
        where('voterKey', '==', voterKey),
        where('sessionId', '==', sessionId)
      );
      const querySnapshot = await getDocs(q);
      const votes: { [electionId: string]: string[] } = {};
      
      sortVoteDocsByCreatedAt(querySnapshot.docs).forEach((docSnap) => {
        const vote = docSnap.data() as FirestoreVote;
        votes[vote.electionId] = vote.selections;
      });
      
      return votes;
    } catch (error) {
      console.error('Error getting votes by voter:', error);
      throw error;
    }
  }

  static async getAllVotes() {
    try {
      const querySnapshot = await getDocs(collection(db, 'votes'));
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
      console.error('Error getting all votes:', error);
      throw error;
    }
  }

  // === UTILIDADES ===
  static async initializeDefaultAdmins() {
    try {
      const admins = await this.getAdmins();
      
      // Verificar si los admins existentes tienen el campo username
      const hasValidAdmins = Object.values(admins).some(admin => admin.username);
      
      // Si no hay admins válidos, limpiar y recrear
      if (Object.keys(admins).length === 0 || !hasValidAdmins) {
        console.log('Recreating default admins with proper structure...');
        
        // Limpiar admins existentes si no tienen la estructura correcta
        if (!hasValidAdmins && Object.keys(admins).length > 0) {
          await this.clearAdmins();
        }
        
        await this.createAdmin({
          username: 'admin',
          pass: '1234',
          role: 'manager',
          name: 'Admin General'
        });
        
        await this.createAdmin({
          username: 'superadmin',
          pass: 'super',
          role: 'superadmin',
          name: 'Super Admin'
        });
        
        console.log('Default admins created successfully');
      } else {
        console.log('Valid admins already exist');
      }
    } catch (error) {
      console.error('Error initializing default admins:', error);
    }
  }

  static async clearAdmins() {
    try {
      const querySnapshot = await getDocs(collection(db, 'admins'));
      const batch = writeBatch(db);
      
      querySnapshot.docs.forEach((docSnapshot) => {
        batch.delete(docSnapshot.ref);
      });
      
      await batch.commit();
      console.log('Existing admins cleared');
    } catch (error) {
      console.error('Error clearing admins:', error);
      throw error;
    }
  }

  // === SUSCRIPCIONES EN TIEMPO REAL ===
  
  // Escuchar cambios en todas las sesiones
  static subscribeToSessions(callback: (sessions: { [key: string]: FirestoreSession }) => void) {
    return onSnapshot(collection(db, 'sessions'), (snapshot) => {
      const sessions: { [key: string]: FirestoreSession } = {};
      snapshot.forEach((doc) => {
        sessions[doc.id] = { ...doc.data() as FirestoreSession, id: doc.id };
      });
      callback(sessions);
    }, (error) => {
      console.error('Error in subscribeToSessions:', error);
    });
  }

  // Escuchar cambios en una sesión específica
  static subscribeToSession(sessionId: string, callback: (session: FirestoreSession | null) => void) {
    return onSnapshot(doc(db, 'sessions', sessionId), (snapshot) => {
      if (snapshot.exists()) {
        callback({ ...snapshot.data() as FirestoreSession, id: snapshot.id });
      } else {
        callback(null);
      }
    }, (error) => {
      console.error('Error in subscribeToSession:', error);
    });
  }

  // Escuchar cambios en miembros de una sesión
  static subscribeToMembers(sessionId: string, callback: (members: FirestoreMember[]) => void) {
    const q = query(collection(db, 'members'), where('sessionId', '==', sessionId));
    return onSnapshot(q, (snapshot) => {
      const members: FirestoreMember[] = [];
      snapshot.forEach((doc) => {
        members.push({ ...doc.data() as FirestoreMember, id: doc.id });
      });
      callback(members);
    }, (error) => {
      console.error('Error in subscribeToMembers:', error);
    });
  }

  // Escuchar cambios en elecciones de una sesión
  static subscribeToElections(sessionId: string, callback: (elections: { [key: string]: FirestoreElection }) => void) {
    const q = query(collection(db, 'elections'), where('sessionId', '==', sessionId));
    return onSnapshot(q, (snapshot) => {
      const elections: { [key: string]: FirestoreElection } = {};
      snapshot.forEach((doc) => {
        elections[doc.id] = { ...doc.data() as FirestoreElection, id: doc.id };
      });
      callback(elections);
    }, (error) => {
      console.error('Error in subscribeToElections:', error);
    });
  }

  // Escuchar cambios en votos de una sesión
  static subscribeToVotes(sessionId: string, callback: (votes: { [voterKey: string]: { [electionId: string]: string[] } }) => void) {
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
    });
  }

  // Escuchar cambios en votos de una elección específica
  static subscribeToVotesByElection(electionId: string, callback: (votes: { [voterKey: string]: string[] }) => void) {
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
    });
  }

  // Escuchar cambios en administradores
  static subscribeToAdmins(callback: (admins: { [key: string]: FirestoreAdmin }) => void) {
    return onSnapshot(collection(db, 'admins'), (snapshot) => {
      const admins: { [key: string]: FirestoreAdmin } = {};
      snapshot.forEach((doc) => {
        const data = doc.data() as FirestoreAdmin;
        // Usar el nombre como key para mantener compatibilidad
        const adminKey = data.name.toLowerCase().replace(/\s+/g, '');
        admins[adminKey] = { ...data, id: doc.id };
      });
      callback(admins);
    }, (error) => {
      console.error('Error in subscribeToAdmins:', error);
    });
  }
}
