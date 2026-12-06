import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  FirestoreService,
  VOTE_CONFIRM_TIMEOUT_ERROR,
  VOTE_MISSING_SESSION_ERROR,
  VOTE_ELECTION_CLOSED_ERROR,
  ELECTION_INVALID_TRANSITION_ERROR,
} from './firebase/firestoreService';
import { useRealtimeVotes, useRealtimeSession, useRealtimeSessions } from './hooks/useRealtimeData';
import { signInAdmin, signInVoter, signOutAll, AUTH_ERRORS } from './firebase/auth';
import type { AdminIdentity } from './firebase/auth';
import { callCreateAdmin, callDeleteAdmin, callListAdmins, getRejectionReason } from './firebase/functions';
import type { AdminSummary } from './firebase/functions';
import { ERROR_MESSAGES } from './constants';
import {
  normalizeVoterKey,
  getElectionsOrdered,
  getVoteText,
  getBallotBaseMembers,
  getExcludedNamesForElection,
  getElectionOutcome,
  findTiebreakerElection,
  voteSelectionsConflictWithPriorSessionElected,
} from './utils';
import {
  electedSummaryText,
  tiebreakerElectionName,
} from './utils/electionResults';
import { ELECTION_REJECTIONS } from './utils/electionAuthority';
import { VoterSessionView } from './components/VoterSessionView';
import { ConfirmDeleteModal, Modal, NavigationButton } from './components/ui';
import type { 
  FirestoreMember, 
  FirestoreElection, 
  FirestoreSession 
} from './firebase/firestoreService';

// --- Iconos SVG ---
const UserIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>;
const LockIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="11" width="18" height="11" rx="2" ry="2"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path></svg>;
const PlusIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>;
const CheckCircleIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M22 11.08V12a10 10 0 1 1-5.93-9.14"></path><polyline points="22 4 12 14.01 9 11.01"></polyline></svg>;
const XCircleIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><line x1="15" y1="9" x2="9" y2="15"></line><line x1="9" y1="9" x2="15" y2="15"></line></svg>;
const UsersIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M23 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>;

const DownloadIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>;
const TrashIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path><line x1="10" y1="11" x2="10" y2="17"></line><line x1="14" y1="11" x2="14" y2="17"></line></svg>;
const DoorIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"></path><polyline points="16 17 21 12 16 7"></polyline><line x1="21" y1="12" x2="9" y2="12"></line></svg>;
const ClockIcon = () => <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="10"></circle><polyline points="12 6 12 12 16 14"></polyline></svg>;

// --- Tipos TypeScript (usando tipos de Firestore) ---
interface Member extends FirestoreMember {}
interface Election extends FirestoreElection {}
interface Session extends FirestoreSession {
  members: Member[];
  elections: { [key: string]: Election };
}

interface Database {
  admins: AdminSummary[];
  sessions: { [key: string]: Session };
  votes: { [key: string]: { [electionId: string]: string[] } };
}

/** Administrador autenticado con Firebase Auth (rol desde custom claims). */
type User = AdminIdentity;

interface HomePageProps {
  onLogin: (key: string) => void;
  onAdminClick: () => void;
  error: string;
  loading?: boolean;
}

interface AdminLoginProps {
  onLogin: (email: string, password: string) => void;
  onBack: () => void;
  error: string;
  loading?: boolean;
}

interface AdminDashboardProps {
  user: User;
  db: Database;
  onManageSession: (id: string) => void;
  onCreateSession: (sessionName: string, membersList: string) => void;
  onManageAdmins: () => void;
  onLogout: () => void;
  onDeleteSession?: (sessionId: string) => void;
}

interface SessionManagementProps {
  session: Session;
  votes: Database['votes'];
  onAccredit: (sessionId: string, memberId: string) => void;
  onUnaccredit: (sessionId: string, memberId: string) => void;
  onToggleEligibility: (sessionId: string, memberId: string) => void;
  onChangeElectionStatus: (sessionId: string, electionId: string, status: Election['status']) => void;
  onAddElection: (sessionId: string, electionData: Omit<Election, 'id'>) => void | Promise<void>;
  onAddMembers: (sessionId: string, membersList: string) => void;
  onBack: () => void;
  onViewResults: (electionId: string) => void;
  onReorderElections?: (sessionId: string, electionIds: string[]) => void;
  isXlsxLoaded: boolean;
  user?: User | null;
  onDeleteMember?: (sessionId: string, memberId: string) => void;
  onDeleteElection?: (sessionId: string, electionId: string) => void;
}

interface BallotPageProps {
  session: Session;
  election: Election;
  votes: Database['votes'];
  voterKey: string;
  previousVotes: string[];
  onVote: (key: string, sessionId: string, electionId: string, selections: string[]) => void | Promise<void>;
  onBack: () => void;
}

interface VoteSuccessPageProps {
  onBackToSession: () => void;
  onExit: () => void;
}

interface ResultsPageProps {
  session: Session;
  election: Election;
  votes: Database['votes'];
  onBack: () => void;
  onAddElection?: (sessionId: string, electionData: Omit<Election, 'id'>) => void | Promise<void>;
  voterView?: boolean;
}

interface SuperAdminPanelProps {
  admins: Database['admins'];
  currentUid: string;
  loading: boolean;
  onAddAdmin: (email: string, password: string, name: string) => Promise<boolean>;
  onDeleteAdmin: (uid: string, adminName: string) => void;
  onBack: () => void;
}

// Declaración global para XLSX (se usa (window as any).XLSX en downloadMemberList tras cargar el script)
declare global {
  interface Window {
    XLSX: any;
  }
}

// --- Base de Datos Simulada (inicial vacía, se carga desde Firestore) ---
const initialDb: Database = {
  admins: [],
  sessions: {},
  votes: {}
};

const sameOrder = (a?: string[] | null, b?: string[] | null) => {
  const x = a ?? [];
  const y = b ?? [];
  return x.length === y.length && x.every((id, i) => id === y[i]);
};

// --- Componente Principal: App ---
export default function App() {
  const [db, setDb] = useState<Database>(initialDb);
  const [page, setPage] = useState<string>('home');
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState<string>('');
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null);
  const [currentElectionId, setCurrentElectionId] = useState<string | null>(null);
  const [voterKey, setVoterKey] = useState<string | null>(null);
  const [isXlsxLoaded, setIsXlsxLoaded] = useState<boolean>(false);
  
  // Estados de carga para Firestore
  const [loading, setLoading] = useState<boolean>(false);
  const [initializing, setInitializing] = useState<boolean>(true);

  // Datos en tiempo real de la sesión actual (para sync con db y que acreditar/ballot/results funcionen entre ventanas)
  const { session: realtimeSessionData, members: realtimeMembers, elections: realtimeElections, membersReady: realtimeMembersReady, electionsReady: realtimeElectionsReady } = useRealtimeSession(currentSessionId, { members: !!user });
  // Solo los administradores pueden listar sesiones; los votantes leen únicamente la suya.
  const { sessions: realtimeSessions } = useRealtimeSessions(!!user);

  // Fusionar lista de sesiones en tiempo real en db (para que nuevas sesiones aparezcan sin refrescar)
  useEffect(() => {
    if (!realtimeSessions || Object.keys(realtimeSessions).length === 0) return;
    setDb((prev) => {
      let changed = false;
      const nextSessions: { [key: string]: Session } = { ...prev.sessions };
      Object.entries(realtimeSessions).forEach(([sid, fs]) => {
        const existing = prev.sessions[sid];
        if (!existing || existing.name !== fs.name || existing.createdBy !== fs.createdBy || !sameOrder(existing.electionOrder, fs.electionOrder)) {
          nextSessions[sid] = {
            ...fs,
            id: sid,
            members: existing?.members ?? [],
            elections: existing?.elections ?? {},
            electionOrder: fs.electionOrder
          } as Session;
          changed = true;
        }
      });
      if (!changed) return prev;
      return { ...prev, sessions: nextSessions };
    });
  }, [realtimeSessions]);

  // Fusionar sesión en tiempo real en db para currentSessionId (solo esa sesión)
  useEffect(() => {
    if (!currentSessionId) return;
    const hasRealtime = realtimeSessionData || realtimeMembersReady || realtimeElectionsReady;
    if (!hasRealtime) return;
    setDb((prev) => {
      const existing = prev.sessions[currentSessionId];
      // Una vez llegado el primer snapshot, el resultado en tiempo real manda aunque esté vacío.
      const nextMembers = realtimeMembersReady ? realtimeMembers : (existing?.members ?? []);
      const nextElections = realtimeElectionsReady ? realtimeElections : (existing?.elections ?? {});
      const base = existing ?? { id: currentSessionId, name: '', createdBy: '', members: [], elections: {} };
      const nextOrder = realtimeSessionData ? realtimeSessionData.electionOrder : base.electionOrder;
      if (
        base.members === nextMembers &&
        base.elections === nextElections &&
        sameOrder(base.electionOrder, nextOrder)
      ) return prev;
      return {
        ...prev,
        sessions: {
          ...prev.sessions,
          [currentSessionId]: {
            ...base,
            ...(realtimeSessionData || {}),
            electionOrder: nextOrder,
            id: currentSessionId,
            members: nextMembers,
            elections: nextElections
          }
        }
      };
    });
  }, [currentSessionId, realtimeSessionData, realtimeMembers, realtimeElections, realtimeMembersReady, realtimeElectionsReady]);

  // Inicialización: se parte siempre sin sesión de Auth (al recargar se vuelve a la portada).
  useEffect(() => {
    const initializeApp = async () => {
      try {
        setInitializing(true);
        await signOutAll();
      } catch (error) {
        console.error('Error initializing app:', error);
        setError('Error al inicializar la aplicación');
      } finally {
        setInitializing(false);
      }
    };

    initializeApp();
  }, []);

  useEffect(() => { const script = document.createElement('script'); script.src = "https://cdn.jsdelivr.net/npm/xlsx/dist/xlsx.full.min.js"; script.async = true; script.onload = () => setIsXlsxLoaded(true); document.body.appendChild(script); return () => { document.body.removeChild(script); }; }, []);
  useEffect(() => { if (error) { const timer = setTimeout(() => setError(''), 4000); return () => clearTimeout(timer); } }, [error]);
  
  // Datos del panel de administración (tras iniciar sesión como admin).
  const loadAdminData = async () => {
    try {
      const sessions = await FirestoreService.getSessions();
      const sessionsWithData: { [key: string]: Session } = {};
      await Promise.all(
        Object.entries(sessions).map(async ([sessionId, session]) => {
          const [members, elections] = await Promise.all([
            FirestoreService.getMembersBySession(sessionId),
            FirestoreService.getElectionsBySession(sessionId)
          ]);
          sessionsWithData[sessionId] = { ...session, members, elections };
        })
      );
      setDb((prev) => ({ ...prev, sessions: sessionsWithData }));
    } catch (error) {
      console.error('Error loading admin data:', error);
      setError('Error al cargar los datos');
    }
  };

  const resetClientState = () => {
    setDb(initialDb);
    setUser(null);
    setVoterKey(null);
    setCurrentSessionId(null);
    setCurrentElectionId(null);
  };

  const handleVoterLogin = async (rawKey: string) => {
    const key = normalizeVoterKey(rawKey);
    try {
      setLoading(true);
      resetClientState();
      // Canje de la clave en el servidor: asigna los claims de votante a un usuario anónimo.
      const res = await signInVoter(key);
      if (!res.accredited) {
        setError('Aún no has sido acreditado. Acércate al punto de registro.');
        return;
      }
      const [sessionData, elections, voterVotes] = await Promise.all([
        FirestoreService.getSession(res.sessionId),
        FirestoreService.getElectionsBySession(res.sessionId),
        FirestoreService.getMyVotes()
      ]);
      if (!sessionData) {
        await signOutAll();
        setError('La sesión ya no existe.');
        return;
      }
      setDb((prev) => ({
        ...prev,
        sessions: {
          ...prev.sessions,
          // Los votantes no pueden leer el censo: la papeleta usa el censo fijado en la elección.
          [res.sessionId]: { ...sessionData, id: res.sessionId, members: [], elections }
        },
        votes: { ...prev.votes, [res.voterKey]: voterVotes }
      }));
      setVoterKey(res.voterKey);
      setCurrentSessionId(res.sessionId);
      setPage('voterSession');
      setError('');
    } catch (error) {
      console.error('Error during voter login:', error);
      await signOutAll().catch(() => undefined);
      const reason = getRejectionReason(error);
      setError(
        reason === 'INVALID_KEY'
          ? 'Clave de acceso no válida.'
          : reason === 'RATE_LIMITED'
            ? 'Demasiados intentos fallidos. Espera unos minutos y vuelve a intentarlo.'
            : reason === 'VOTER_KEY_AMBIGUOUS'
              ? 'Esta clave no se puede usar. Acércate al punto de registro para que te asignen otra.'
              : 'Error al iniciar sesión'
      );
    } finally {
      setLoading(false);
    }
  };

  const handleAdminLogin = async (email: string, password: string) => { 
    try {
      setLoading(true);
      resetClientState();
      const adminUser = await signInAdmin(email, password);
      setUser(adminUser);
      await loadAdminData();
      setPage('adminDashboard');
      setError('');
    } catch (error) {
      console.error('Error during admin login:', error);
      const msg = error instanceof Error ? error.message : '';
      setError(
        msg === AUTH_ERRORS.NOT_ADMIN
          ? 'Esta cuenta no tiene permisos de administración.'
          : 'Email o contraseña incorrectos.'
      );
    } finally {
      setLoading(false);
    }
  };
  const handleLogout = () => {
    resetClientState();
    setPage('home');
    signOutAll().catch((error) => console.error('Error signing out:', error));
  };
  const handleVoterExit = handleLogout;
  
  const createSession = async (sessionName: string, membersList: string) => {
    try {
      setLoading(true);
      const names = new Set<string>();
      let duplicates: string[] = [];
      
      const memberData = membersList.split('\n').filter((line: string) => line.trim() !== '').map((line: string) => {
        const parts = line.split(',').map((p: string) => p.trim());
        const name = parts[0];
        if (names.has(name.toLowerCase())) {
            duplicates.push(name);
            return null;
        }
        names.add(name.toLowerCase());
        return { 
          name, 
          email: parts.length > 1 ? parts[1] : null, 
          key: '', 
          status: 'Invitado' as const, 
          isEligible: true 
        };
    }).filter(Boolean);

      if (duplicates.length > 0) { 
        alert(`Los siguientes miembros estaban duplicados y no se han añadido: ${duplicates.join(', ')}`); 
      }
      
      if (memberData.length === 0) return;

      // Claves únicas en toda la base de datos (no solo en la sesión).
      const keys = await FirestoreService.allocateUniqueKeys(memberData.length);
      memberData.forEach((m, i) => { if (m) m.key = keys[i]; });

      // Crear sesión en Firestore
      const sessionId = await FirestoreService.createSession({
        name: sessionName,
        createdBy: user!.username
      });

      // Crear miembros con referencia a la sesión
      const membersWithSession = memberData.map(member => ({
        name: member?.name || '',
        email: member?.email || '',
        key: member?.key || '',
        status: member?.status || 'Invitado' as const,
        isEligible: member?.isEligible || false,
        sessionId
      }));

      await FirestoreService.createMembers(membersWithSession);

      // Actualización optimista: agregar la sesión al estado local inmediatamente
      // Las suscripciones en tiempo real la mantendrán actualizada después
      setDb((prev: Database) => {
        const newDb = JSON.parse(JSON.stringify(prev));
        newDb.sessions[sessionId] = {
          id: sessionId,
          name: sessionName,
          createdBy: user!.username,
          members: membersWithSession.map((m, index) => ({
            id: `mem${Date.now()}${index}`,
            ...m
          })),
          elections: {}
        };
        return newDb;
      });

      setError('');
    } catch (error) {
      console.error('Error creating session:', error);
      setError('Error al crear la sesión');
    } finally {
      setLoading(false);
    }
  };
  const addMembersToSession = async (sessionId: string, membersList: string) => {
    try {
      setLoading(true);
      const existingNames = new Set(db.sessions[sessionId].members.map((m: Member) => m.name.toLowerCase()));
      let duplicates: string[] = [];
      
      const memberData = membersList.split('\n').filter((line: string) => line.trim() !== '').map((line: string) => {
        const parts = line.split(',').map((p: string) => p.trim());
        const name = parts[0];
        if (existingNames.has(name.toLowerCase())) { 
          duplicates.push(name); 
          return null; 
        }
        existingNames.add(name.toLowerCase());
        return { 
          name, 
          email: parts.length > 1 ? parts[1] : null, 
          key: '', 
          status: 'Invitado' as const, 
          isEligible: true,
          sessionId
        };
      });
      const memberDataFiltered = memberData.filter((m) => m !== null) as Omit<FirestoreMember, 'id' | 'createdAt'>[];

      if (duplicates.length > 0) { 
        alert(`Los siguientes miembros ya existen: ${duplicates.join(', ')}`); 
      }
      
      if (memberDataFiltered.length === 0) {
        setLoading(false);
        return;
      }

      const keys = await FirestoreService.allocateUniqueKeys(memberDataFiltered.length);
      memberDataFiltered.forEach((m, i) => { m.key = keys[i]; });

      // Guardar miembros en Firestore
      const memberIds = await FirestoreService.createMembers(memberDataFiltered);

      // Actualizar estado local con los IDs reales de Firestore
      const newMembers: Member[] = memberDataFiltered.map((member, index) => ({
        id: memberIds[index],
        name: member.name,
        email: member.email,
        key: member.key,
        status: member.status,
        isEligible: member.isEligible,
        sessionId: member.sessionId
      }));

      setDb((prev: Database) => { 
        const newDb = JSON.parse(JSON.stringify(prev)); 
        newDb.sessions[sessionId].members.push(...newMembers); 
        return newDb; 
      });

      setError('');
    } catch (error) {
      console.error('Error adding members:', error);
      setError('Error al agregar miembros');
    } finally {
      setLoading(false);
    }
  };
  const accreditMember = async (sessionId: string, memberId: string) => { 
    try {
      setLoading(true);
      
      const member = db.sessions[sessionId].members.find(m => m.id === memberId);
      if (!member) return;
      
      // La credencial es permanente y se asigna al crear el miembro; solo actualizar estado (o asignar key si falta por datos antiguos)
      const updates: { status: 'Presente'; key?: string } = { status: 'Presente' };
      if (!member.key || member.key === '') {
        [updates.key] = await FirestoreService.allocateUniqueKeys(1);
      }
      await FirestoreService.updateMember(memberId, updates);
      
      setDb((prev: Database) => { 
        const newDb = JSON.parse(JSON.stringify(prev)); 
        const m = newDb.sessions[sessionId].members.find((x: Member) => x.id === memberId); 
        if (m) { m.status = 'Presente'; if (updates.key) m.key = updates.key; }
        return newDb; 
      });
      
      console.log('Miembro acreditado:', member.name);
    } catch (error) {
      console.error('Error accrediting member:', error);
      setError('Error al acreditar al miembro');
    } finally {
      setLoading(false);
    }
  };
  const unaccreditMember = async (sessionId: string, memberId: string) => {
    try {
      setLoading(true);
      // Solo cambiar estado; la credencial (key) no se modifica para poder reacreditar con el mismo código
      await FirestoreService.updateMember(memberId, { status: 'Invitado' });
      setDb((prev: Database) => {
        const newDb = JSON.parse(JSON.stringify(prev));
        const member = newDb.sessions[sessionId]?.members?.find((m: Member) => m.id === memberId);
        if (member) member.status = 'Invitado';
        return newDb;
      });
    } catch (error) {
      console.error('Error unaccrediting member:', error);
      setError('Error al desacreditar al miembro');
    } finally {
      setLoading(false);
    }
  };
  const toggleMemberEligibility = async (sessionId: string, memberId: string) => { 
    try {
      setLoading(true);
      
      const member = db.sessions[sessionId].members.find(m => m.id === memberId);
      if (!member) return;
      
      const newEligibility = !member.isEligible;
      
      // Actualizar en Firestore
      await FirestoreService.updateMember(memberId, { 
        isEligible: newEligibility 
      });
      
      // Actualizar estado local
      setDb((prev: Database) => { 
        const newDb = JSON.parse(JSON.stringify(prev)); 
        const member = newDb.sessions[sessionId].members.find((m: Member) => m.id === memberId); 
        if (member) member.isEligible = newEligibility; 
        return newDb; 
      });
      
      console.log('Elegibilidad actualizada:', member.name, newEligibility);
    } catch (error) {
      console.error('Error updating member eligibility:', error);
      setError('Error al actualizar la elegibilidad');
    } finally {
      setLoading(false);
    }
  };
  const changeElectionStatus = async (sessionId: string, electionId: string, status: Election['status']) => { 
    try {
      setLoading(true);
      
      // Abrir fija el censo y cerrar fija el resultado, ambos en transacción.
      if (status === 'Abierta') {
        await FirestoreService.openElection(sessionId, electionId);
      } else if (status === 'Cerrada') {
        await FirestoreService.closeElection(sessionId, electionId);
      } else {
        await FirestoreService.updateElection(electionId, { status });
      }
      // El estado local (censo / resultado incluidos) lo trae la suscripción en tiempo real.
      console.log('Estado de elección actualizado:', status);
    } catch (error) {
      console.error('Error updating election status:', error);
      const msg = error instanceof Error ? error.message : '';
      setError(
        msg === ELECTION_INVALID_TRANSITION_ERROR
          ? 'La elección ya no está en un estado que permita este cambio. Se ha actualizado la vista.'
          : msg === ELECTION_REJECTIONS.ELECTION_NOT_FOUND
            ? 'La elección ya no existe.'
            : 'Error al actualizar el estado de la elección (comprueba la conexión con el servidor).'
      );
    } finally {
      setLoading(false);
    }
  };

  const reorderElections = async (sessionId: string, electionIds: string[]) => {
    try {
      await FirestoreService.updateSession(sessionId, { electionOrder: electionIds });
      setDb((prev: Database) => {
        const newDb = JSON.parse(JSON.stringify(prev));
        if (newDb.sessions[sessionId]) newDb.sessions[sessionId].electionOrder = electionIds;
        return newDb;
      });
    } catch (error) {
      console.error('Error reordering elections:', error);
      setError('Error al reordenar elecciones');
    }
  };

  const deleteSession = async (sessionId: string) => {
    try {
      setLoading(true);
      const session = db.sessions[sessionId];
      const electionIds = session ? Object.keys(session.elections || {}) : [];
      await FirestoreService.deleteSession(sessionId);
      setDb((prev: Database) => {
        const newDb = JSON.parse(JSON.stringify(prev));
        delete newDb.sessions[sessionId];
        Object.keys(newDb.votes).forEach((voterKey) => {
          electionIds.forEach((eid: string) => { delete newDb.votes[voterKey][eid]; });
          if (Object.keys(newDb.votes[voterKey]).length === 0) delete newDb.votes[voterKey];
        });
        return newDb;
      });
    } catch (error) {
      console.error('Error deleting session:', error);
      setError(getRejectionReason(error) === 'NOT_SUPERADMIN' ? 'Solo un superadministrador puede eliminar sesiones.' : 'Error al eliminar la sesión');
    } finally {
      setLoading(false);
    }
  };

  const deleteMember = async (sessionId: string, memberId: string) => {
    try {
      setLoading(true);
      const session = db.sessions[sessionId];
      const member = session?.members?.find((m: Member) => m.id === memberId);
      await FirestoreService.deleteMember(memberId);
      setDb((prev: Database) => {
        const newDb = JSON.parse(JSON.stringify(prev));
        if (newDb.sessions[sessionId]?.members) {
          newDb.sessions[sessionId].members = newDb.sessions[sessionId].members.filter((m: Member) => m.id !== memberId);
        }
        if (member?.key) delete newDb.votes[member.key];
        return newDb;
      });
    } catch (error) {
      console.error('Error deleting member:', error);
      setError('Error al eliminar al elector');
    } finally {
      setLoading(false);
    }
  };

  const deleteElection = async (sessionId: string, electionId: string) => {
    try {
      setLoading(true);
      await FirestoreService.deleteElection(electionId, sessionId);
      setDb((prev: Database) => {
        const newDb = JSON.parse(JSON.stringify(prev));
        if (newDb.sessions[sessionId]?.elections) delete newDb.sessions[sessionId].elections[electionId];
        Object.keys(newDb.votes).forEach((voterKey) => {
          if (newDb.votes[voterKey][electionId]) delete newDb.votes[voterKey][electionId];
        });
        return newDb;
      });
    } catch (error) {
      console.error('Error deleting election:', error);
      setError('Error al eliminar la elección');
    } finally {
      setLoading(false);
    }
  };

  const addElectionToSession = async (sessionId: string, electionData: Omit<Election, 'id'>) => { 
    try {
      setLoading(true);
      
      // Crear elección en Firestore
      const electionId = await FirestoreService.createElection(electionData);
      
      // Actualizar estado local
      setDb((prev: Database) => { 
        const newDb = JSON.parse(JSON.stringify(prev)); 
        newDb.sessions[sessionId].elections[electionId] = { id: electionId, ...electionData }; 
        return newDb; 
      });
      
      console.log('Elección creada exitosamente:', electionId);
    } catch (error) {
      console.error('Error creating election:', error);
      setError('Error al crear la elección');
    } finally {
      setLoading(false);
    }
  };
  
  const castVote = async (key: string, sessionId: string, electionId: string, selections: string[]) => {
    try {
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setError('No hay conexión. Conéctate a internet para emitir el voto.');
        return;
      }
      const session = db.sessions[sessionId];
      if (session?.elections?.[electionId]?.status !== 'Abierta') {
        setError(ERROR_MESSAGES.VOTE_ELECTION_NOT_OPEN);
        return;
      }
      if (
        session &&
        voteSelectionsConflictWithPriorSessionElected(
          {
            ...session,
            id: sessionId,
            elections: session.elections,
            members: session.members,
            electionOrder: session.electionOrder,
          },
          electionId,
          db.votes,
          selections
        )
      ) {
        setError(ERROR_MESSAGES.VOTE_PRIOR_SESSION_ELECTED_CONFLICT);
        return;
      }
      setLoading(true);
      // El servidor toma la identidad del votante de su token de Auth.
      await FirestoreService.castVote({ electionId, selections });

      // Actualizar estado local solo tras confirmación en servidor (waitForPendingWrites dentro de castVote)
      setDb((prev: Database) => { 
        const newDb = JSON.parse(JSON.stringify(prev)); 
        if (!newDb.votes[key]) newDb.votes[key] = {}; 
        newDb.votes[key][electionId] = selections; 
        return newDb; 
      });

    setPage('voteSuccess');
    } catch (error) {
      console.error('Error casting vote:', error);
      const msg = error instanceof Error ? error.message : '';
      if (msg === VOTE_CONFIRM_TIMEOUT_ERROR) {
        setError('No se ha podido confirmar con el servidor; comprueba la conexión e inténtalo de nuevo.');
      } else if (msg === VOTE_ELECTION_CLOSED_ERROR || msg === ELECTION_REJECTIONS.ELECTION_NOT_FOUND) {
        setError(ERROR_MESSAGES.VOTE_ELECTION_NOT_OPEN);
      } else if (msg === ELECTION_REJECTIONS.VOTER_NOT_PRESENT) {
        setError(ERROR_MESSAGES.VOTE_VOTER_NOT_PRESENT);
      } else if (msg === ELECTION_REJECTIONS.VOTER_NOT_FOUND) {
        setError(ERROR_MESSAGES.VOTE_VOTER_NOT_FOUND);
      } else if (msg === ELECTION_REJECTIONS.CANDIDATE_NOT_ELIGIBLE) {
        setError(ERROR_MESSAGES.VOTE_CANDIDATE_NOT_ELIGIBLE);
      } else if (msg === ELECTION_REJECTIONS.INVALID_SELECTIONS) {
        setError(ERROR_MESSAGES.VOTE_INVALID_SELECTIONS);
      } else if (msg === VOTE_MISSING_SESSION_ERROR || getRejectionReason(error) === 'NOT_VOTER' || getRejectionReason(error) === 'UNAUTHENTICATED') {
        setError('Error al asociar el voto a la sesión. Vuelve a iniciar sesión e inténtalo de nuevo.');
      } else {
        setError('Error al emitir el voto');
      }
    } finally {
      setLoading(false);
    }
  };
  const loadAdmins = async () => {
    try {
      const res = await callListAdmins();
      setDb((prev) => ({ ...prev, admins: res.data.admins }));
    } catch (error) {
      console.error('Error loading admins:', error);
      setError('Error al cargar los administradores');
    }
  };

  const addAdmin = async (email: string, password: string, name: string): Promise<boolean> => { 
    try {
      setLoading(true);
      await callCreateAdmin({ email: email.trim(), password, name: name.trim() });
      await loadAdmins();
      return true;
    } catch (error) {
      console.error('Error adding admin:', error);
      const reason = getRejectionReason(error);
      setError(
        reason === 'ADMIN_EXISTS'
          ? 'Ya existe una cuenta con ese email.'
          : reason === 'ADMIN_INVALID'
            ? 'Email no válido o contraseña demasiado corta (mínimo 8 caracteres).'
            : 'Error al crear administrador'
      );
      return false;
    } finally {
      setLoading(false);
    }
  };

  const deleteAdmin = async (uid: string, _adminName: string) => {
    try {
      setLoading(true);
      await callDeleteAdmin({ uid });
      setDb((prev) => ({ ...prev, admins: prev.admins.filter((a) => a.uid !== uid) }));
    } catch (error) {
      console.error('Error deleting admin:', error);
      const reason = getRejectionReason(error);
      setError(
        reason === 'CANNOT_DELETE_SELF'
          ? 'No puedes eliminar tu propia cuenta.'
          : reason === 'NOT_DELETABLE'
            ? 'Solo se pueden eliminar administradores (no superadministradores).'
            : 'Error al eliminar administrador'
      );
    } finally {
      setLoading(false);
    }
  };

  const renderPage = () => {
    // Mostrar pantalla de carga durante la inicialización
    if (initializing) {
      return (
        <div className="text-center p-8 bg-white rounded-lg shadow-xl border border-slate-200">
          <div className="animate-spin rounded-full h-16 w-16 border-b-2 border-cyan-500 mx-auto mb-4"></div>
          <h2 className="text-xl font-bold text-slate-800 mb-2">Inicializando aplicación...</h2>
          <p className="text-slate-500">Conectando con Firebase</p>
        </div>
      );
    }

    switch (page) {
      case 'home': return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} loading={loading} />;
      case 'adminLogin': return <AdminLogin onLogin={handleAdminLogin} onBack={() => setPage('home')} error={error} loading={loading} />;
      case 'adminDashboard': 
        if (!user) return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
        return <AdminDashboard user={user} db={db} onManageSession={(id: string) => { setCurrentSessionId(id); setPage('sessionManagement'); }} onCreateSession={createSession} onManageAdmins={() => { loadAdmins(); setPage('superAdminPanel'); }} onLogout={handleLogout} onDeleteSession={user?.role === 'superadmin' ? deleteSession : undefined} />;
      case 'superAdminPanel':
        if (!user || user.role !== 'superadmin') return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
        return <SuperAdminPanel admins={db.admins} currentUid={user.uid} loading={loading} onAddAdmin={addAdmin} onDeleteAdmin={deleteAdmin} onBack={() => setPage('adminDashboard')} />;
      case 'sessionManagement': 
        if (!user || !currentSessionId || !db.sessions[currentSessionId]) return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
        return <SessionManagement session={db.sessions[currentSessionId]} votes={db.votes} onAccredit={accreditMember} onUnaccredit={unaccreditMember} onToggleEligibility={toggleMemberEligibility} onChangeElectionStatus={changeElectionStatus} onAddElection={addElectionToSession} onAddMembers={addMembersToSession} onBack={() => setPage('adminDashboard')} onViewResults={(elecId: string) => { setCurrentElectionId(elecId); setPage('results'); }} onReorderElections={reorderElections} isXlsxLoaded={isXlsxLoaded} user={user?.role === 'superadmin' ? user : undefined} onDeleteMember={user?.role === 'superadmin' ? deleteMember : undefined} onDeleteElection={user?.role === 'superadmin' ? deleteElection : undefined}/>;
      case 'voterSession': 
        if (!currentSessionId || !voterKey || !db.sessions[currentSessionId]) return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
        // Asegurar que la sesión tenga el id correcto
        const sessionForVoter = { ...db.sessions[currentSessionId], id: currentSessionId };
        return <VoterSessionView session={sessionForVoter} votes={db.votes[voterKey] || {}} onVoteClick={(elecId: string) => { setCurrentElectionId(elecId); setPage('ballot'); }} onViewResults={(elecId: string) => { setCurrentElectionId(elecId); setPage('voterResults'); }} onExit={handleVoterExit} />;
      case 'ballot':
        if (!currentSessionId || !currentElectionId || !voterKey || !db.sessions[currentSessionId]) return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
        const sessionForBallot = db.sessions[currentSessionId];
        const electionForBallot = sessionForBallot.elections[currentElectionId];
        if (!electionForBallot) return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
        const votesForVoter = db.votes[voterKey] || {};
        const previousVotesForElection = votesForVoter[currentElectionId] || [];
        return (
          <BallotPage
            session={{ ...sessionForBallot, id: currentSessionId }}
            election={electionForBallot}
            votes={db.votes}
            voterKey={voterKey}
            previousVotes={previousVotesForElection}
            onVote={castVote}
            onBack={() => setPage('voterSession')}
          />
        );
      case 'voteSuccess': return <VoteSuccessPage onBackToSession={() => { setCurrentElectionId(null); setPage('voterSession'); }} onExit={handleVoterExit} />;
      case 'voterResults':
        if (!currentSessionId || !currentElectionId || !voterKey || !db.sessions[currentSessionId]) return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
        const sessionForVoterResults = db.sessions[currentSessionId];
        const electionForVoterResults = sessionForVoterResults.elections[currentElectionId];
        if (!electionForVoterResults) return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
        return <ResultsPage session={sessionForVoterResults} election={electionForVoterResults} votes={db.votes} onBack={() => { setCurrentElectionId(null); setPage('voterSession'); }} voterView />;
      case 'results': 
        if (!user || !currentSessionId || !currentElectionId || !db.sessions[currentSessionId]) return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
        const sessionForResults = db.sessions[currentSessionId];
        const electionForResults = sessionForResults.elections[currentElectionId];
        if (!electionForResults) return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
        return <ResultsPage session={sessionForResults} election={electionForResults} votes={db.votes} onBack={() => setPage('sessionManagement')} onAddElection={addElectionToSession}/>;
      default: return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
    }
  };

  return ( <> <style>{`@import url('https://fonts.googleapis.com/css2?family=DM+Sans:opsz,wght@9..40,400;9..40,700;9..40,900&display=swap');

    @keyframes gradientShift {
      0% {
        background-position: 0% 50%;
      }
      50% {
        background-position: 100% 50%;
      }
      100% {
        background-position: 0% 50%;
      }
    }

    .animated-gradient {
      background: linear-gradient(135deg,rgb(213, 252, 254) 0%,rgb(244, 253, 253) 50%,rgb(187, 247, 252) 100%);
      background-size: 200% 200%;
      animation: gradientShift 12s ease-in-out infinite;
    }
    @media (prefers-reduced-motion: reduce) {
      .animated-gradient {
        animation: none;
      }
    }
  `}</style> <div className="min-h-screen min-[height:100dvh] animated-gradient flex flex-col font-sans pb-[env(safe-area-inset-bottom)]" style={{ fontFamily: "'DM Sans', sans-serif" }}> 
    {/* Contenido principal centrado con H1 integrado */}
    <div className="flex-1 flex flex-col items-center justify-center p-4">
      {/* H1 integrado en el contenido principal */}
      <h1 
        onClick={() => setPage('home')} 
        className="text-3xl md:text-4xl tracking-wider text-cyan-600 cursor-pointer hover:text-cyan-700 transition-colors mb-1 text-center max-w-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 rounded" 
        style={{fontWeight: 900}}
        title="Haz clic para volver a la portada"
        aria-label="Volver a la portada"
      >
        65 Convención Nacional de los Bahá'ís de España
      </h1>
      <p className="text-slate-600 text-lg mb-6 text-center">Elección de oficiales de la mesa</p>
      
      {/* Contenido de la página: más ancho en desktop para vistas de administración */}
      <div className={`w-full max-w-md ${page === 'sessionManagement' ? 'md:max-w-5xl' : ['adminDashboard', 'superAdminPanel'].includes(page) ? 'md:max-w-2xl' : ''}`}>
        {renderPage()}
      </div>
    </div>
  </div> </> );
}

// --- Componentes de Página ---
function HomePage({ onLogin, onAdminClick, error, loading = false }: HomePageProps) {
  const [key, setKey] = useState<string>('');
  const handleSubmit = (e: React.FormEvent) => { e.preventDefault(); if (key && !loading) onLogin(key); };
  return ( 
    <div className="text-center"> 
      <div className="bg-white rounded-2xl shadow-xl p-8 space-y-6">
        <h2 className="text-2xl font-bold text-slate-800 mb-2">Acceso de votantes</h2>
        <p className="text-slate-500 mb-8">Introduce tu clave de sesión para participar</p> 
        <form onSubmit={handleSubmit} className="flex flex-col gap-4"> 
          <input 
            type="text" 
            value={key} 
            onChange={(e) => setKey(e.target.value.toUpperCase())} 
            maxLength={5} 
            className="bg-slate-50 border-2 border-slate-300 rounded-lg text-center text-2xl p-4 tracking-[0.5em] uppercase focus:outline-none focus:border-cyan-500 focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2" 
            placeholder="_ _ _ _ _"
            disabled={loading}
          /> 
          <button 
            type="submit" 
            className="bg-gradient-to-r from-cyan-500 to-cyan-600 hover:from-cyan-600 hover:to-cyan-700 text-white font-bold py-3 rounded-lg transition-all transform hover:scale-105 motion-reduce:transform-none shadow-md disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2"
            disabled={loading}
          >
            {loading ? (
              <div className="flex items-center justify-center gap-2">
                <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
                Conectando...
              </div>
            ) : (
              'Acceder a la sesión'
            )}
          </button> 
        </form> 
        {error && <div role="alert" className="bg-red-50 border border-red-200 rounded-lg p-3"><p className="text-red-600 text-sm text-center">{error}</p></div>} 
        <div className="mt-12">
          <button type="button" onClick={() => !loading && onAdminClick()} className="text-slate-500 hover:text-cyan-600 text-sm bg-transparent border-0 cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 rounded">
            Acceso administrador
          </button>
        </div> 
      </div> 
    </div>
  );
}

function AdminLogin({ onLogin, onBack, error, loading = false }: AdminLoginProps) {
  const [email, setEmail] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const usernameInputRef = useRef<HTMLInputElement>(null);
  
  // Foco automático en el input del nombre de usuario
  useEffect(() => {
    if (usernameInputRef.current) {
      usernameInputRef.current.focus();
    }
  }, []);
  
  const handleSubmit = (e: React.FormEvent) => { e.preventDefault(); if (!loading && email && password) onLogin(email, password); };
  return ( 
    <div className="bg-white p-6 rounded-lg shadow-xl border border-slate-200"> 
      <NavigationButton onClick={() => !loading && onBack()} variant="back" className="mb-4" disabled={loading}>
        Volver
      </NavigationButton> 
      <h2 className="text-2xl font-bold mb-6 text-center text-cyan-700">Acceso administrador</h2> 
      <form onSubmit={handleSubmit} className="flex flex-col gap-4"> 
        <div className="relative">
          <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-slate-400"><UserIcon /></span>
          <input 
            ref={usernameInputRef}
            type="email" 
            autoComplete="username"
            value={email} 
            onChange={(e) => setEmail(e.target.value)} 
            className="w-full bg-slate-50 border border-slate-300 rounded-lg p-3 pl-12 focus:outline-none focus:border-cyan-500 focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2" 
            placeholder="Email"
            disabled={loading}
          />
        </div> 
        <div className="relative">
          <span className="absolute inset-y-0 left-0 flex items-center pl-3 text-slate-400"><LockIcon /></span>
          <input 
            type="password" 
            autoComplete="current-password"
            value={password} 
            onChange={(e) => setPassword(e.target.value)} 
            className="w-full bg-slate-50 border border-slate-300 rounded-lg p-3 pl-12 focus:outline-none focus:border-cyan-500 focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2" 
            placeholder="Contraseña"
            disabled={loading}
          />
        </div> 
        <button 
          type="submit" 
          className="mt-2 bg-gradient-to-r from-cyan-500 to-cyan-600 hover:from-cyan-600 hover:to-cyan-700 text-white font-bold py-3 rounded-lg transition-all transform hover:scale-105 motion-reduce:transform-none shadow-md disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2"
          disabled={loading}
        >
          {loading ? (
            <div className="flex items-center justify-center gap-2">
              <div className="animate-spin rounded-full h-5 w-5 border-b-2 border-white"></div>
              Conectando...
            </div>
          ) : (
            'Iniciar sesión'
          )}
        </button> 
      </form> 
      {error && <div role="alert"><p className="text-red-500 mt-4 text-center">{error}</p></div>} 
    </div> 
  );
}

function AdminDashboard({ user, db, onManageSession, onCreateSession, onManageAdmins, onLogout, onDeleteSession }: AdminDashboardProps) {
    const [showCreate, setShowCreate] = useState<boolean>(false);
    const [sessionName, setSessionName] = useState<string>('');
    const [membersList, setMembersList] = useState<string>('');
    const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
    const handleCreate = (e: React.FormEvent) => { e.preventDefault(); onCreateSession(sessionName, membersList); setShowCreate(false); setSessionName(''); setMembersList(''); };
    const userSessions = (user.role === 'superadmin' ? Object.values(db.sessions) : Object.values(db.sessions).filter((s: Session) => s.createdBy === user.username))
        .sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0));
    
    return ( <>
        <Modal isOpen={showCreate} onClose={() => setShowCreate(false)} title="Nueva sesión">
            <form onSubmit={handleCreate} className="space-y-4">
                <input type="text" placeholder="Nombre de la sesión" value={sessionName} onChange={e => setSessionName(e.target.value)} className="w-full bg-slate-50 border border-slate-200 p-2 rounded-lg" required />
                <textarea placeholder="Lista de miembros (Nombre, email@opcional.com) Agrega una única persona por línea." value={membersList} onChange={e => setMembersList(e.target.value)} className="w-full bg-slate-50 border border-slate-200 p-2 rounded-lg" rows={5} required></textarea>
                <div className="flex gap-3"><button type="button" onClick={() => setShowCreate(false)} className="bg-slate-200 hover:bg-slate-300 font-bold py-2 px-4 rounded-lg flex-1">Cancelar</button><button type="submit" className="bg-cyan-500 hover:bg-cyan-600 text-white font-bold py-2 px-4 rounded-lg flex-1">Crear</button></div>
            </form>
        </Modal>
        {onDeleteSession && deleteTarget && (
          <ConfirmDeleteModal
            isOpen={!!deleteTarget}
            onClose={() => setDeleteTarget(null)}
            onConfirm={() => { if (deleteTarget?.id) onDeleteSession(deleteTarget.id); setDeleteTarget(null); }}
            title="Eliminar sesión"
            message={`¿Eliminar la sesión "${deleteTarget.name}"? Esta acción no se puede deshacer.`}
          />
        )}
        <div className="bg-white p-6 rounded-lg shadow-xl border border-slate-200 w-full"> 
            <div className="flex justify-between items-center mb-6"><h2 className="text-2xl font-bold text-cyan-700">Panel de administración</h2><NavigationButton onClick={onLogout} variant="exit">Cerrar sesión</NavigationButton></div> 
            <p className="text-slate-500 mb-6 -mt-4"><strong>¡Bienvenido, {user.name}!</strong> Para crear elecciones primero debes crear una sesión de votaciones, en la cual podrás añadir votantes y elecciones.</p> 
            <div className="flex flex-col sm:flex-row gap-4 mb-6">
                <button onClick={() => setShowCreate(true)} className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-cyan-500 to-cyan-600 hover:from-cyan-600 hover:to-cyan-700 text-white font-bold py-3 rounded-lg shadow-md"><PlusIcon /> Nueva sesión</button> 
                {user.role === 'superadmin' && <button onClick={onManageAdmins} className="w-full flex items-center justify-center gap-2 bg-gradient-to-r from-slate-600 to-slate-700 hover:from-slate-700 hover:to-slate-800 text-white font-bold py-3 rounded-lg shadow-md"><UsersIcon /> Gestionar admins</button>}
            </div>
            <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-4">Sesiones de votación</h3> 
            <div className="space-y-4 max-h-96 scroll-list"> {userSessions.length > 0 ? userSessions.map(session => ( <div key={session.id} className="bg-slate-50 border border-slate-200 p-4 rounded-lg"> <div className="flex justify-between items-start gap-3"> <div className="min-w-0"><h4 className="font-bold text-slate-800">{session.name}</h4><p className="text-sm text-slate-500">{session.members.length} miembros</p></div> <div className="flex items-center gap-2 shrink-0"> <button onClick={() => session.id && onManageSession(session.id)} className="bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold py-2 px-4 rounded-lg text-sm">Gestionar</button> {onDeleteSession && session.id && <button type="button" onClick={(e) => { e.stopPropagation(); setDeleteTarget({ id: session.id!, name: session.name }); }} className="min-w-[44px] min-h-[44px] p-2 flex items-center justify-center rounded-lg text-red-600 hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2" aria-label="Eliminar sesión" title="Eliminar"><TrashIcon /></button>} </div> </div> </div> )) : <p className="text-slate-500 text-center py-4">No has creado ninguna sesión.</p>} </div> 
        </div>
    </> );
}

function SessionManagement({ session: initialSession, votes: _initialVotes, onAccredit, onUnaccredit, onToggleEligibility: _onToggleEligibility, onChangeElectionStatus, onAddElection, onAddMembers, onBack, onViewResults: _onViewResults, onReorderElections, isXlsxLoaded, user, onDeleteMember, onDeleteElection }: SessionManagementProps) {
    // Usar suscripciones en tiempo real
    const { session: realtimeSession, members, elections, loading: sessionLoading, membersReady, electionsReady } = useRealtimeSession(initialSession?.id || null);
    const { votes: realtimeVotes, loading: votesLoading } = useRealtimeVotes(initialSession?.id || null);

    // Combinar datos de tiempo real con la sesión inicial
    const session: Session = useMemo(() => {
        if (!realtimeSession && !initialSession) return null as any;
        
        const baseSession = realtimeSession || initialSession;
        return {
            ...baseSession,
            // Mientras carga se usa la sesión inicial; después manda el tiempo real, aunque esté vacío.
            members: membersReady ? members : (initialSession?.members || []),
            elections: electionsReady ? elections : (initialSession?.elections || {})
        };
    }, [realtimeSession, initialSession, members, elections, membersReady, electionsReady]);

    // Solo votos en tiempo real: nunca un snapshot inicial obsoleto.
    const votes = realtimeVotes;
    const dataReady = !sessionLoading && !votesLoading;
    const tiebreakInFlightRef = useRef<boolean>(false);

    const [activeTab, setActiveTab] = useState<string>('acreditacion');
    const [filter, setFilter] = useState<string>('');
    const [showCreateElection, setShowCreateElection] = useState<boolean>(false);
    const [newElection, setNewElection] = useState({ name: '', description: '', positionsToElect: 1 });
    const [newMembersList, setNewMembersList] = useState<string>('');
    const [isCloseModalOpen, setCloseModalOpen] = useState<boolean>(false);
    const [electionToManage, setElectionToManage] = useState<Election | null>(null);
    const [electionDetail, setElectionDetail] = useState<{ election: Election; view: 'progress' | 'results' } | null>(null);
    const [panelClosing, setPanelClosing] = useState<boolean>(false);
    const [panelAnimated, setPanelAnimated] = useState<boolean>(false);
    const [draggedElectionId, setDraggedElectionId] = useState<string | null>(null);
    const [deleteTarget, setDeleteTarget] = useState<{ type: 'member' | 'election'; id: string; name: string } | null>(null);
    const [showAddMembersModal, setShowAddMembersModal] = useState<boolean>(false);

    const electionsList = useMemo(() => getElectionsOrdered(session?.elections || {}, session?.electionOrder), [session?.elections, session?.electionOrder]);
    const handleDragStart = (electionId: string) => setDraggedElectionId(electionId);
    const handleDragOver = (e: React.DragEvent) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; };
    const handleDrop = (e: React.DragEvent, targetElectionId: string) => {
        e.preventDefault();
        setDraggedElectionId(null);
        if (!session?.id || !onReorderElections || !draggedElectionId || draggedElectionId === targetElectionId) return;
        const ids = electionsList.map((el) => el.id).filter(Boolean) as string[];
        const fromIdx = ids.indexOf(draggedElectionId);
        const toIdx = ids.indexOf(targetElectionId);
        if (fromIdx === -1 || toIdx === -1) return;
        const newIds = [...ids];
        newIds.splice(fromIdx, 1);
        newIds.splice(toIdx, 0, draggedElectionId);
        onReorderElections(session.id, newIds);
    };
    const handleDragEnd = () => setDraggedElectionId(null);

    const closeDetailPanel = () => {
      setPanelClosing(true);
    };

    useEffect(() => {
      if (!electionDetail) {
        setPanelAnimated(false);
        setPanelClosing(false);
        return;
      }
      const t = requestAnimationFrame(() => {
        requestAnimationFrame(() => setPanelAnimated(true));
      });
      return () => cancelAnimationFrame(t);
    }, [electionDetail]);

    useEffect(() => {
      if (!panelClosing) return;
      const id = setTimeout(() => {
        setElectionDetail(null);
        setPanelClosing(false);
      }, 300);
      return () => clearTimeout(id);
    }, [panelClosing]);

    if (!session) {
        return (
            <div className="bg-white p-6 rounded-lg shadow-xl border border-slate-200 w-full">
                <div className="text-center py-8">
                    <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-cyan-500 mx-auto mb-4"></div>
                    <p className="text-slate-500">Cargando sesión...</p>
                </div>
            </div>
        );
    }

    const handleCreateElection = (e: React.FormEvent) => { e.preventDefault(); if (session.id) { onAddElection(session.id, { ...newElection, status: 'Prevista' as const, sessionId: session.id }); setShowCreateElection(false); setNewElection({ name: '', description: '', positionsToElect: 1 }); } };
    const handleAddMembers = (e: React.FormEvent) => { e.preventDefault(); onAddMembers(session.id!, newMembersList); setNewMembersList(''); setShowAddMembersModal(false); };
    const filteredMembers = session.members
        .filter((m: Member) => m.name.toLowerCase().includes(filter.toLowerCase()))
        .sort((a: Member, b: Member) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
    
    const downloadMemberList = () => { if (!isXlsxLoaded) { alert("La librería de exportación no está lista."); return; } const lib = (window as any).XLSX; if (!lib) { alert("La librería de exportación no está lista."); return; } const data = session.members.map(({ name, key, email }) => ({ Nombre: name, Clave: key, Email: email || '' })); const ws = lib.utils.json_to_sheet(data); const wb = lib.utils.book_new(); lib.utils.book_append_sheet(wb, ws, "Miembros"); lib.writeFile(wb, `miembros_${session.name.replace(/ /g, '_')}.xlsx`); };
    const openCloseModal = (election: Election) => { setElectionToManage(election); setCloseModalOpen(true); };

    const TabButton = ({ tabName, label }: { tabName: string; label: string }) => ( <button type="button" role="tab" id={`tab-${tabName}`} aria-selected={activeTab === tabName} tabIndex={activeTab === tabName ? 0 : -1} onClick={() => setActiveTab(tabName)} className={`py-2 px-4 text-sm font-bold rounded-t-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 ${activeTab === tabName ? 'bg-white border-b-0 border border-slate-200' : 'bg-slate-100 border border-slate-200'}`}> {label} </button> );

    const accreditedVoters = session.members
        .filter((m: Member) => m.status === 'Presente')
        .sort((a: Member, b: Member) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
    const allMembersSorted = [...session.members].sort((a: Member, b: Member) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
    const electionToManageForClose = electionToManage;
    const votesForElectionClose = electionToManageForClose ? Object.values(votes).map((v: { [electionId: string]: string[] }) => v[electionToManageForClose.id!]).filter(Boolean).length : 0;
    const pendingVoters = accreditedVoters.length - votesForElectionClose;

    const detailElection = electionDetail?.election;
    const selectedElectionId = electionDetail?.election?.id ?? null;
    const votesForDetailElection = detailElection?.id ? Object.values(votes).map((v: { [electionId: string]: string[] }) => v[detailElection.id!]).filter(Boolean).length : 0;
    const resultsData = useMemo(() => {
        if (!electionDetail || electionDetail.view !== 'results' || !session || !detailElection || !dataReady) return null;
        const election = detailElection;
        const {
          papeletasEmitidas,
          totalPapeletas,
          sortedResults,
          maxVotes,
          electedEntries,
          tiedCandidates,
          tiebreakerPositions,
          tiedVoteCount,
        } = getElectionOutcome(election, session.members, votes);
        const electedText = electedSummaryText(electedEntries);
        const tiebreakerElection = session.elections
          ? findTiebreakerElection(election, Object.values(session.elections))
          : undefined;
        return {
          papeletasEmitidas,
          totalPapeletas,
          sortedResults,
          maxVotes,
          electedEntries,
          tiedCandidates,
          tiebreakerPositions,
          tiedVoteCount,
          electedText,
          tiebreakerElection,
          positionsToElect: election.positionsToElect,
        };
    }, [electionDetail, session, votes, detailElection, dataReady]);

    const createPanelTiebreaker = useCallback(async () => {
        if (!dataReady || !resultsData || !onAddElection || !session.id || !detailElection) return;
        if (detailElection.status !== 'Cerrada') return;
        if (resultsData.tiedCandidates.length === 0) return;
        if (tiebreakInFlightRef.current) return;
        tiebreakInFlightRef.current = true;
        const desc = `Votación de desempate para ${resultsData.tiebreakerPositions} puesto(s). Candidatos: ${resultsData.tiedCandidates.join(', ')}.`;
        try {
          await onAddElection(session.id, {
            name: tiebreakerElectionName(detailElection.name),
            description: desc,
            positionsToElect: resultsData.tiebreakerPositions,
            status: 'Prevista',
            candidates: resultsData.tiedCandidates,
            parentElectionId: detailElection.id,
            sessionId: session.id,
          });
          closeDetailPanel();
        } finally {
          tiebreakInFlightRef.current = false;
        }
    }, [dataReady, resultsData, onAddElection, session.id, detailElection, closeDetailPanel]);

    return ( <>
        <Modal isOpen={isCloseModalOpen} onClose={() => setCloseModalOpen(false)} title="Confirmar cierre">
            <p className="text-slate-600 mb-4">¿Estás seguro? Una vez cerrada no podrá votar nadie más.</p>
            {pendingVoters > 0 && <p className="font-bold text-orange-600 mb-4">Atención: Todavía {pendingVoters === 1 ? 'falta 1 persona' : `faltan ${pendingVoters} personas`} por votar.</p>}
            <div className="flex justify-end gap-3 mt-4"> <button onClick={() => setCloseModalOpen(false)} className="bg-slate-200 hover:bg-slate-300 font-bold py-2 px-4 rounded-lg">Cancelar</button> <button onClick={() => { if (electionToManage) onChangeElectionStatus(session.id!, electionToManage.id!, 'Cerrada'); setCloseModalOpen(false); }} className="bg-red-500 hover:bg-red-600 text-white font-bold py-2 px-4 rounded-lg">Cerrar elección</button> </div>
        </Modal>
        {deleteTarget && (user?.role === 'superadmin') && (
          <ConfirmDeleteModal
            isOpen={!!deleteTarget}
            onClose={() => setDeleteTarget(null)}
            onConfirm={() => {
              if (!session?.id || !deleteTarget) return;
              if (deleteTarget.type === 'member' && onDeleteMember) onDeleteMember(session.id, deleteTarget.id);
              if (deleteTarget.type === 'election' && onDeleteElection) onDeleteElection(session.id, deleteTarget.id);
              setDeleteTarget(null);
            }}
            title={deleteTarget.type === 'member' ? 'Eliminar elector' : 'Eliminar elección'}
            message={`¿Eliminar ${deleteTarget.type === 'member' ? 'al elector' : 'la elección'} "${deleteTarget.name}"? Esta acción no se puede deshacer.`}
          />
        )}
        <Modal isOpen={showAddMembersModal} onClose={() => setShowAddMembersModal(false)} title="Añadir nuevos electores">
            <form onSubmit={handleAddMembers} className="space-y-4">
                <textarea value={newMembersList} onChange={e => setNewMembersList(e.target.value)} rows={6} className="w-full bg-slate-50 border border-slate-200 p-2 rounded-lg" placeholder="Nombre, email@opcional.com - Una persona por línea"></textarea>
                <div className="flex justify-end gap-3">
                    <button type="button" onClick={() => setShowAddMembersModal(false)} className="bg-slate-200 hover:bg-slate-300 font-bold py-2 px-4 rounded-lg">Cancelar</button>
                    <button type="submit" className="bg-cyan-500 hover:bg-cyan-600 text-white font-bold py-2 px-4 rounded-lg">Añadir</button>
                </div>
            </form>
        </Modal>
        <Modal isOpen={showCreateElection} onClose={() => setShowCreateElection(false)} title="Crear nueva elección">
            <form onSubmit={handleCreateElection} className="space-y-4">
                <input type="text" placeholder="Nombre de la elección" value={newElection.name} onChange={e => setNewElection({...newElection, name: e.target.value})} className="w-full bg-slate-50 border p-2 rounded-lg" required/>
                <textarea placeholder="Descripción / Instrucciones" value={newElection.description} onChange={e => setNewElection({...newElection, description: e.target.value})} className="w-full bg-slate-50 border p-2 rounded-lg" rows={3}></textarea>
                <input type="number" placeholder="Puestos a elegir" value={newElection.positionsToElect} onChange={e => setNewElection({...newElection, positionsToElect: parseInt(e.target.value)})} className="w-full bg-slate-50 border p-2 rounded-lg" min="1" required/>
                <div className="flex justify-end gap-3"><button type="button" onClick={() => setShowCreateElection(false)} className="bg-slate-200 hover:bg-slate-300 font-bold py-2 px-4 rounded-lg">Cancelar</button><button type="submit" className="bg-cyan-500 hover:bg-cyan-600 text-white font-bold py-2 px-4 rounded-lg">Crear</button></div>
            </form>
        </Modal>
        <div className="bg-white p-6 rounded-lg shadow-xl border border-slate-200 w-full">
            <NavigationButton onClick={onBack} variant="back" className="mb-4">Volver al panel</NavigationButton>
            <h2 className="text-2xl font-bold text-cyan-700 mb-4">{session.name}</h2>
            <div role="tablist" className={`border-b border-slate-200 mb-4 flex gap-2 md:hidden ${electionDetail ? 'hidden' : ''}`} aria-label="Secciones de gestión"> <TabButton tabName="acreditacion" label="Acreditación" /> <TabButton tabName="elecciones" label="Elecciones" /> </div>

            {/* Móvil: con panel abierto solo se muestra el contenido del panel */}
            {electionDetail && (
              <div className={`md:hidden mt-4 transition-all duration-300 ease-out motion-reduce:duration-0 ${panelClosing ? 'opacity-0 translate-x-4' : panelAnimated ? 'opacity-100 translate-x-0' : 'opacity-0 translate-x-4'}`}>
                <button type="button" onClick={closeDetailPanel} className="flex items-center gap-2 font-bold text-cyan-600 hover:text-cyan-700 mb-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 rounded">
                  <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6" /></svg>
                  Volver
                </button>
                {electionDetail.view === 'progress' && detailElection && (
                  <>
                    <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-4">Progreso: {detailElection.name}</h3>
                    <div className="flex justify-between text-sm text-slate-500 mb-1"><span>Participación</span><span>{votesForDetailElection} / {accreditedVoters.length}</span></div>
                    <div className="w-full bg-slate-200 rounded-full h-2.5 mb-4"><div className="bg-cyan-500 h-2.5 rounded-full transition-[width] duration-300 ease-out motion-reduce:duration-0" style={{ width: `${accreditedVoters.length > 0 ? (votesForDetailElection / accreditedVoters.length) * 100 : 0}%` }} /></div>
                    <h4 className="font-semibold text-slate-700 mt-4 mb-2">Estado de votantes</h4>
                    <div className="space-y-2 max-h-96 scroll-list pr-2">
                      {allMembersSorted.map((member: Member) => {
                        const isPresent = member.status === 'Presente';
                        const hasVoted = votes[member.key] && detailElection?.id && votes[member.key][detailElection.id];
                        return (<div key={member.id} className="bg-slate-100 p-2 rounded-lg flex items-center justify-between"><p>{member.name}</p> {hasVoted ? <span className="flex items-center gap-2 text-sm text-green-600"><CheckCircleIcon /> Votó</span> : isPresent ? <span className="flex items-center gap-2 text-sm text-orange-600"><ClockIcon /> Pendiente</span> : <span className="flex items-center gap-2 text-sm text-red-600"><XCircleIcon /> No presente</span>} </div>);
                      })}
                    </div>
                  </>
                )}
                {electionDetail.view === 'results' && detailElection && !resultsData && (
                  <p className="text-sm text-slate-500 py-4 text-center">Cargando resultados...</p>
                )}
                {electionDetail.view === 'results' && detailElection && resultsData && (
                  <>
                    <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-4">Resultados: {detailElection.name}</h3>
                    <div className="flex gap-4 text-center border-b border-slate-200 pb-4 mb-4">
                      <div className="flex-1">
                        <div className="text-2xl font-bold text-slate-700">{resultsData.papeletasEmitidas}<span className="text-lg text-slate-400">/{resultsData.totalPapeletas}</span></div>
                        <div className="text-sm text-slate-500">Papeletas emitidas</div>
                      </div>
                    </div>
                    <div className="mt-4 mb-4 space-y-2">
                      {resultsData.electedEntries.length > 0 || resultsData.tiedCandidates.length > 0 ? (
                        <>
                          {resultsData.electedEntries.length > 0 && (
                            <p className="text-slate-800"><span className="font-semibold">Los primeros {resultsData.positionsToElect}:</span> {resultsData.electedText}{resultsData.tiedCandidates.length === 0 ? '.' : ''}</p>
                          )}
                          {resultsData.tiedCandidates.length > 0 && (
                            <p className="text-slate-800 font-semibold">Empate para los {resultsData.tiebreakerPositions} puesto(s) restantes entre {resultsData.tiedCandidates.join(', ')} con {getVoteText(resultsData.tiedVoteCount)}.</p>
                          )}
                        </>
                      ) : null}
                    </div>
                    {resultsData.tiedCandidates.length > 0 && !resultsData.tiebreakerElection && detailElection.status === 'Cerrada' && (
                      <div className="my-4">
                        <button type="button" onClick={createPanelTiebreaker} className="w-full bg-orange-500 hover:bg-orange-600 text-white font-bold py-2 rounded-lg">Crear votación de desempate</button>
                      </div>
                    )}
                    <div className="space-y-3">
                      {resultsData.sortedResults.map(([name, count], index) => (
                        <div key={name} className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                          <div className="flex justify-between items-center text-slate-800"><span className="font-semibold">{index + 1}. {name}</span><span className="font-bold text-cyan-600">{getVoteText(count)}</span></div>
                          <div className="w-full bg-slate-200 rounded-full h-2.5 mt-2"><div className="bg-cyan-500 h-2.5 rounded-full transition-[width] duration-300 ease-out motion-reduce:duration-0" style={{ width: resultsData.maxVotes > 0 ? `${(count / resultsData.maxVotes) * 100}%` : '0%' }} /></div>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Móvil: contenido de pestañas Acreditación / Elecciones cuando no hay panel abierto */}
            {!electionDetail && (
              <div className="md:hidden mt-4">
                <div role="tabpanel" id="panel-acreditacion" aria-labelledby="tab-acreditacion" className={`${activeTab === 'acreditacion' ? 'block' : 'hidden'} flex flex-col min-h-0`}>
                  <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-4">Acreditación</h3>
                  <input type="text" placeholder="Buscar miembro..." value={filter} onChange={e => setFilter(e.target.value)} className="w-full bg-slate-50 border border-slate-200 p-2 rounded-lg mb-4"/>
                  <div className="space-y-2 flex-1 min-h-[12rem] max-h-96 scroll-list pr-2 mb-4"> {filteredMembers.map(member => ( <div key={member.id} className="bg-slate-100 p-2 rounded-lg flex items-center justify-between gap-2"> <div className="min-w-0"><p className="font-semibold">{member.name}</p><p className={`text-sm ${member.status === 'Presente' ? 'text-green-600' : 'text-slate-500'}`}>{member.status === 'Invitado' ? 'Ausente' : member.status}</p></div> <div className="flex items-center gap-2 shrink-0"> {member.status === 'Invitado' ? <button onClick={() => session.id && member.id && onAccredit(session.id, member.id)} className="bg-green-500 hover:bg-green-600 text-white text-sm font-bold min-h-[44px] py-2 px-4 rounded-lg">Acreditar</button> : <div className="flex items-center gap-2"><span className="font-mono bg-slate-200 px-2 py-1 rounded text-sm">{member.key}</span><button type="button" onClick={() => session.id && member.id && onUnaccredit(session.id, member.id)} className="min-w-[44px] min-h-[44px] p-2 flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2" title="Desacreditar" aria-label="Desacreditar"><DoorIcon /></button></div>} {user?.role === 'superadmin' && onDeleteMember && <button type="button" onClick={(e) => { e.stopPropagation(); setDeleteTarget({ type: 'member', id: member.id!, name: member.name }); }} className="min-w-[44px] min-h-[44px] p-2 flex items-center justify-center rounded-lg text-red-600 hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2" aria-label="Eliminar elector" title="Eliminar"><TrashIcon /></button>} </div> </div> ))} </div>
                  <div className="flex justify-between items-center gap-4 flex-shrink-0">
                    <button type="button" onClick={() => setShowAddMembersModal(true)} className="flex items-center justify-center gap-2 bg-cyan-500 hover:bg-cyan-600 text-white font-bold py-2 px-4 rounded-lg shadow"><PlusIcon /> Añadir</button>
                    <button type="button" onClick={downloadMemberList} disabled={!isXlsxLoaded} className="flex items-center justify-center gap-2 bg-slate-500 hover:bg-slate-600 text-white font-bold py-2 px-4 rounded-lg shadow disabled:opacity-50"><DownloadIcon /> Descargar lista</button>
                  </div>
                </div>
                <div role="tabpanel" id="panel-elecciones" aria-labelledby="tab-elecciones" className={activeTab === 'elecciones' ? 'block' : 'hidden'}>
                  <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-4">Elecciones</h3>
                  <div className="space-y-3"> {electionsList.map(election => {
                    const totalPapeletas = session.members.filter(m => m.status === 'Presente').length;
                    const votesCount = Object.values(votes).map(v => election.id ? v[election.id] : undefined).filter(Boolean).length;
                    const progress = totalPapeletas > 0 ? (votesCount / totalPapeletas) * 100 : 0;
                    const isDragging = draggedElectionId === election.id;
                    const isSelected = selectedElectionId === election.id;
                    return (
                    <div key={election.id} draggable={!!onReorderElections} onDragStart={() => onReorderElections && election.id && handleDragStart(election.id)} onDragOver={handleDragOver} onDrop={(e) => election.id && handleDrop(e, election.id)} onDragEnd={handleDragEnd} className={`p-3 pr-9 rounded-lg relative transition-colors duration-300 ease-out motion-reduce:duration-0 ${isSelected ? 'bg-cyan-50' : 'bg-slate-100'} ${onReorderElections ? 'cursor-grab active:cursor-grabbing' : ''} ${isDragging ? 'opacity-50' : ''}`}> {user?.role === 'superadmin' && onDeleteElection && election.id && <button type="button" onClick={(e) => { e.stopPropagation(); setDeleteTarget({ type: 'election', id: election.id!, name: election.name }); }} className="absolute top-2 right-2 min-w-[44px] min-h-[44px] p-2 flex items-center justify-center rounded-lg text-red-600 hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2" aria-label="Eliminar elección" title="Eliminar"><TrashIcon /></button>} <p className="font-bold">{election.name}</p>
                     {election.status === 'Abierta' && <div className="mt-2"> <div className="flex justify-between text-sm text-slate-500 mb-1"><span>Participación</span><span>{votesCount} / {totalPapeletas}</span></div> <div className="w-full bg-slate-200 rounded-full h-2.5"><div className="bg-cyan-500 h-2.5 rounded-full transition-[width] duration-300 ease-out motion-reduce:duration-0" style={{ width: `${progress}%` }} /></div> </div>}
                     <div className="flex justify-between items-center mt-2"> <span className={`text-xs font-semibold px-2 py-1 rounded-full ${ election.status === 'Abierta' ? 'bg-green-100 text-green-800' : election.status === 'Cerrada' ? 'bg-red-100 text-red-800' : 'bg-yellow-100 text-yellow-800' }`}>{election.status}</span> <div className="flex gap-2"> {election.status === 'Prevista' && <button onClick={() => session.id && election.id && onChangeElectionStatus(session.id, election.id, 'Abierta')} className="bg-green-500 hover:bg-green-600 text-white text-sm font-bold min-h-[44px] py-2 px-4 rounded-lg">Abrir</button>} {election.status === 'Abierta' && <button onClick={() => setElectionDetail({ election, view: 'progress' })} className="bg-slate-500 hover:bg-slate-600 text-white text-sm font-bold min-h-[44px] py-2 px-4 rounded-lg">Gestionar</button>} {election.status === 'Abierta' && <button onClick={() => openCloseModal(election)} className="bg-red-500 hover:bg-red-600 text-white text-sm font-bold min-h-[44px] py-2 px-4 rounded-lg">Cerrar</button>} {election.status === 'Cerrada' && election.id && <button onClick={() => setElectionDetail({ election, view: 'results' })} className="bg-blue-500 hover:bg-blue-600 text-white text-sm font-bold min-h-[44px] py-2 px-4 rounded-lg">Resultados</button>} </div> </div> </div>
                    );})} </div>
                  <button onClick={() => setShowCreateElection(true)} className="w-full mt-4 flex items-center justify-center gap-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold py-2 rounded-lg"><PlusIcon /> Añadir elección</button>
                </div>
              </div>
            )}

            {/* Desktop: una sola grid con 3 columnas; la tercera tiene ancho 0 cuando el panel está cerrado. Transición anima el cambio de anchos. */}
            <div
              className={`hidden md:grid mt-4 md:gap-4 session-grid-columns min-w-0 ${electionDetail || panelClosing ? 'md:grid-cols-[200px_1fr_1fr]' : 'md:grid-cols-[1fr_1fr_0fr]'}`}
            >
              {/* Columna 1: Acreditación (ancha o 200px según panel abierto/cerrado) */}
              <div role="tabpanel" className={`flex flex-col min-h-0 min-w-0 ${electionDetail || panelClosing ? 'overflow-hidden' : ''}`}>
                {(electionDetail || panelClosing) ? (
                  <>
                    <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-2 truncate">Acreditación</h3>
                    <input type="text" placeholder="Buscar..." value={filter} onChange={e => setFilter(e.target.value)} className="w-full bg-slate-50 border border-slate-200 p-2 rounded-lg mb-2 text-sm" />
                    <div className="space-y-2 flex-1 min-h-0 overflow-y-auto scroll-list pr-1"> {filteredMembers.map(member => ( <div key={member.id} className="bg-slate-100 p-2 rounded-lg flex items-center justify-between gap-1 shrink-0"> <div className="min-w-0 flex-1"><p className="font-semibold text-sm truncate">{member.name}</p><p className={`text-xs ${member.status === 'Presente' ? 'text-green-600' : 'text-slate-500'}`}>{member.status === 'Invitado' ? 'Ausente' : member.status}</p></div> <div className="flex items-center gap-1 shrink-0"> {member.status === 'Invitado' ? <button onClick={() => session.id && member.id && onAccredit(session.id, member.id)} className="shrink-0 bg-green-500 hover:bg-green-600 text-white text-xs font-bold py-1 px-2 rounded">Acreditar</button> : <div className="flex items-center gap-1 shrink-0"><span className="font-mono bg-slate-200 px-1 py-0.5 rounded text-xs truncate max-w-[4rem]" title={member.key}>{member.key}</span><button type="button" onClick={() => session.id && member.id && onUnaccredit(session.id, member.id)} className="min-w-[36px] min-h-[36px] p-1 flex items-center justify-center rounded text-slate-600 hover:bg-slate-100" title="Desacreditar" aria-label="Desacreditar"><DoorIcon /></button></div>} {user?.role === 'superadmin' && onDeleteMember && <button type="button" onClick={(e) => { e.stopPropagation(); setDeleteTarget({ type: 'member', id: member.id!, name: member.name }); }} className="min-w-[36px] min-h-[36px] p-1 flex items-center justify-center rounded text-red-600 hover:bg-red-100" aria-label="Eliminar" title="Eliminar"><TrashIcon /></button>} </div> </div> ))} </div>
                    <div className="flex gap-2 flex-shrink-0 mt-2">
                      <button type="button" onClick={() => setShowAddMembersModal(true)} className="flex-1 flex items-center justify-center gap-1 bg-cyan-500 hover:bg-cyan-600 text-white font-bold py-1.5 px-2 rounded-lg text-sm"><PlusIcon /></button>
                      <button type="button" onClick={downloadMemberList} disabled={!isXlsxLoaded} className="flex-1 flex items-center justify-center gap-1 bg-slate-500 hover:bg-slate-600 text-white font-bold py-1.5 px-2 rounded-lg text-sm disabled:opacity-50"><DownloadIcon /></button>
                    </div>
                  </>
                ) : (
                  <>
                    <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-4 md:mb-4">Acreditación</h3>
                    <input type="text" placeholder="Buscar miembro..." value={filter} onChange={e => setFilter(e.target.value)} className="w-full bg-slate-50 border border-slate-200 p-2 rounded-lg mb-4"/>
                    <div className="space-y-2 flex-1 min-h-[20rem] max-h-96 scroll-list pr-2 mb-4"> {filteredMembers.map(member => ( <div key={member.id} className="bg-slate-100 p-2 rounded-lg flex items-center justify-between gap-2"> <div className="min-w-0"><p className="font-semibold">{member.name}</p><p className={`text-sm ${member.status === 'Presente' ? 'text-green-600' : 'text-slate-500'}`}>{member.status === 'Invitado' ? 'Ausente' : member.status}</p></div> <div className="flex items-center gap-2 shrink-0"> {member.status === 'Invitado' ? <button onClick={() => session.id && member.id && onAccredit(session.id, member.id)} className="bg-green-500 hover:bg-green-600 text-white text-sm font-bold min-h-[44px] py-2 px-4 rounded-lg">Acreditar</button> : <div className="flex items-center gap-2"><span className="font-mono bg-slate-200 px-2 py-1 rounded text-sm">{member.key}</span><button type="button" onClick={() => session.id && member.id && onUnaccredit(session.id, member.id)} className="min-w-[44px] min-h-[44px] p-2 flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2" title="Desacreditar" aria-label="Desacreditar"><DoorIcon /></button></div>} {user?.role === 'superadmin' && onDeleteMember && <button type="button" onClick={(e) => { e.stopPropagation(); setDeleteTarget({ type: 'member', id: member.id!, name: member.name }); }} className="min-w-[44px] min-h-[44px] p-2 flex items-center justify-center rounded-lg text-red-600 hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2" aria-label="Eliminar elector" title="Eliminar"><TrashIcon /></button>} </div> </div> ))} </div>
                    <div className="flex justify-between items-center gap-4 flex-shrink-0">
                      <button type="button" onClick={() => setShowAddMembersModal(true)} className="flex items-center justify-center gap-2 bg-cyan-500 hover:bg-cyan-600 text-white font-bold py-2 px-4 rounded-lg shadow"><PlusIcon /> Añadir</button>
                      <button type="button" onClick={downloadMemberList} disabled={!isXlsxLoaded} className="flex items-center justify-center gap-2 bg-slate-500 hover:bg-slate-600 text-white font-bold py-2 px-4 rounded-lg shadow disabled:opacity-50"><DownloadIcon /> Descargar lista</button>
                    </div>
                  </>
                )}
              </div>
              {/* Columna 2: Elecciones */}
              <div role="tabpanel" id="panel-elecciones" aria-labelledby="tab-elecciones" className="min-w-0">
                <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-4">Elecciones</h3>
                <div className="space-y-3"> {electionsList.map(election => {
                  const totalPapeletas = session.members.filter(m => m.status === 'Presente').length;
                  const votesCount = Object.values(votes).map(v => election.id ? v[election.id] : undefined).filter(Boolean).length;
                  const progress = totalPapeletas > 0 ? (votesCount / totalPapeletas) * 100 : 0;
                  const isDragging = draggedElectionId === election.id;
                  const isSelected = selectedElectionId === election.id;
                  return (
                  <div key={election.id} draggable={!!onReorderElections} onDragStart={() => onReorderElections && election.id && handleDragStart(election.id)} onDragOver={handleDragOver} onDrop={(e) => election.id && handleDrop(e, election.id)} onDragEnd={handleDragEnd} className={`p-3 pr-9 rounded-lg relative transition-colors duration-300 ease-out motion-reduce:duration-0 ${isSelected ? 'bg-cyan-50' : 'bg-slate-100'} ${onReorderElections ? 'cursor-grab active:cursor-grabbing' : ''} ${isDragging ? 'opacity-50' : ''}`}> {user?.role === 'superadmin' && onDeleteElection && election.id && <button type="button" onClick={(e) => { e.stopPropagation(); setDeleteTarget({ type: 'election', id: election.id!, name: election.name }); }} className="absolute top-2 right-2 min-w-[44px] min-h-[44px] p-2 flex items-center justify-center rounded-lg text-red-600 hover:bg-red-100" aria-label="Eliminar" title="Eliminar"><TrashIcon /></button>} <p className="font-bold">{election.name}</p>
                   {election.status === 'Abierta' && <div className="mt-2"> <div className="flex justify-between text-sm text-slate-500 mb-1"><span>Participación</span><span>{votesCount} / {totalPapeletas}</span></div> <div className="w-full bg-slate-200 rounded-full h-2.5"><div className="bg-cyan-500 h-2.5 rounded-full transition-[width] duration-300 ease-out motion-reduce:duration-0" style={{ width: `${progress}%` }} /></div> </div>}
                   <div className="flex justify-between items-center mt-2"> <span className={`text-xs font-semibold px-2 py-1 rounded-full ${ election.status === 'Abierta' ? 'bg-green-100 text-green-800' : election.status === 'Cerrada' ? 'bg-red-100 text-red-800' : 'bg-yellow-100 text-yellow-800' }`}>{election.status}</span> <div className="flex gap-2"> {election.status === 'Prevista' && <button onClick={() => session.id && election.id && onChangeElectionStatus(session.id, election.id, 'Abierta')} className="bg-green-500 hover:bg-green-600 text-white text-sm font-bold min-h-[44px] py-2 px-4 rounded-lg">Abrir</button>} {election.status === 'Abierta' && <button onClick={() => setElectionDetail({ election, view: 'progress' })} className="bg-slate-500 hover:bg-slate-600 text-white text-sm font-bold min-h-[44px] py-2 px-4 rounded-lg">Gestionar</button>} {election.status === 'Abierta' && <button onClick={() => openCloseModal(election)} className="bg-red-500 hover:bg-red-600 text-white text-sm font-bold min-h-[44px] py-2 px-4 rounded-lg">Cerrar</button>} {election.status === 'Cerrada' && election.id && <button onClick={() => setElectionDetail({ election, view: 'results' })} className="bg-blue-500 hover:bg-blue-600 text-white text-sm font-bold min-h-[44px] py-2 px-4 rounded-lg">Resultados</button>} </div> </div> </div>
                  );})} </div>
                <button onClick={() => setShowCreateElection(true)} className="w-full mt-4 flex items-center justify-center gap-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold py-2 rounded-lg"><PlusIcon /> Añadir elección</button>
              </div>
              {/* Columna 3: solo reserva espacio en el grid. El contenido va en capa absoluta para no forzar layout y evitar glitch al aparecer. */}
              <div className="relative min-w-0 overflow-hidden">
                {(electionDetail || panelClosing) && (
                  <div
                    className={`absolute inset-0 z-10 flex flex-col overflow-auto border-l border-slate-200 pl-4 bg-white transition-opacity duration-300 ease-out motion-reduce:duration-0 ${panelClosing ? 'opacity-0' : panelAnimated ? 'opacity-100' : 'opacity-0'}`}
                    aria-hidden={!panelAnimated && !panelClosing}
                  >
                    <button type="button" onClick={closeDetailPanel} className="self-end flex items-center gap-2 font-bold text-cyan-600 hover:text-cyan-700 mb-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 rounded"> Cerrar panel <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 18 15 12 9 6" /></svg> </button>
                    {electionDetail?.view === 'progress' && detailElection && (
                      <>
                        <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-4">Progreso: {detailElection.name}</h3>
                        <div className="flex justify-between text-sm text-slate-500 mb-1"><span>Participación</span><span>{votesForDetailElection} / {accreditedVoters.length}</span></div>
                        <div className="w-full bg-slate-200 rounded-full h-2.5 mb-4"><div className="bg-cyan-500 h-2.5 rounded-full transition-[width] duration-300 ease-out motion-reduce:duration-0" style={{ width: `${accreditedVoters.length > 0 ? (votesForDetailElection / accreditedVoters.length) * 100 : 0}%` }} /></div>
                        <h4 className="font-semibold text-slate-700 mt-4 mb-2">Estado de votantes</h4>
                        <div className="space-y-2 flex-1 min-h-0 overflow-y-auto scroll-list pr-2">
                          {allMembersSorted.map((member: Member) => {
                            const isPresent = member.status === 'Presente';
                            const hasVoted = votes[member.key] && detailElection?.id && votes[member.key][detailElection.id];
                            return (<div key={member.id} className="bg-slate-100 p-2 rounded-lg flex items-center justify-between"><p>{member.name}</p> {hasVoted ? <span className="flex items-center gap-2 text-sm text-green-600"><CheckCircleIcon /> Votó</span> : isPresent ? <span className="flex items-center gap-2 text-sm text-orange-600"><ClockIcon /> Pendiente</span> : <span className="flex items-center gap-2 text-sm text-red-600"><XCircleIcon /> No presente</span>} </div>);
                          })}
                        </div>
                      </>
                    )}
                    {electionDetail?.view === 'results' && detailElection && resultsData && (
                      <>
                        <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-4">Resultados: {detailElection.name}</h3>
                        <div className="flex gap-4 text-center border-b border-slate-200 pb-4 mb-4">
                          <div className="flex-1">
                            <div className="text-2xl font-bold text-slate-700">{resultsData.papeletasEmitidas}<span className="text-lg text-slate-400">/{resultsData.totalPapeletas}</span></div>
                            <div className="text-sm text-slate-500">Papeletas emitidas</div>
                          </div>
                        </div>
                        <div className="mt-4 mb-4 space-y-2">
                          {resultsData.electedEntries.length > 0 || resultsData.tiedCandidates.length > 0 ? (
                            <>
                              {resultsData.electedEntries.length > 0 && (
                                <p className="text-slate-800"><span className="font-semibold">Los primeros {resultsData.positionsToElect}:</span> {resultsData.electedText}{resultsData.tiedCandidates.length === 0 ? '.' : ''}</p>
                              )}
                              {resultsData.tiedCandidates.length > 0 && (
                                <p className="text-slate-800 font-semibold">Empate para los {resultsData.tiebreakerPositions} puesto(s) restantes entre {resultsData.tiedCandidates.join(', ')} con {getVoteText(resultsData.tiedVoteCount)}.</p>
                              )}
                            </>
                          ) : null}
                        </div>
                        {resultsData.tiedCandidates.length > 0 && !resultsData.tiebreakerElection && detailElection.status === 'Cerrada' && (
                          <div className="my-4">
                            <button type="button" onClick={createPanelTiebreaker} className="w-full bg-orange-500 hover:bg-orange-600 text-white font-bold py-2 rounded-lg">Crear votación de desempate</button>
                          </div>
                        )}
                        <div className="space-y-3 overflow-y-auto scroll-list pr-2">
                          {resultsData.sortedResults.map(([name, count], index) => (
                            <div key={name} className="bg-slate-50 p-3 rounded-lg border border-slate-200">
                              <div className="flex justify-between items-center text-slate-800"><span className="font-semibold">{index + 1}. {name}</span><span className="font-bold text-cyan-600">{getVoteText(count)}</span></div>
                              <div className="w-full bg-slate-200 rounded-full h-2.5 mt-2"><div className="bg-cyan-500 h-2.5 rounded-full transition-[width] duration-300 ease-out motion-reduce:duration-0" style={{ width: resultsData.maxVotes > 0 ? `${(count / resultsData.maxVotes) * 100}%` : '0%' }} /></div>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}
              </div>
            </div>
        </div>
    </> );
}

// VoterSessionView ahora se importa desde ./components/VoterSessionView

function BallotPage({ session, election, votes, voterKey, previousVotes, onVote, onBack }: BallotPageProps) {
    const [selections, setSelections] = useState<string[]>(previousVotes);
    const [error, setError] = useState<string>('');
    const [submitting, setSubmitting] = useState<boolean>(false);
    const submittingRef = useRef<boolean>(false);
    const isOpen = election.status === 'Abierta';
    useEffect(() => { if (selections.length === 0) setSelections(Array(election.positionsToElect).fill('')); }, [election.positionsToElect, selections.length]);

    const excluded = useMemo(() => {
        if (!session.id || !election.id) return new Set<string>();
        return getExcludedNamesForElection(session, election.id, votes);
    }, [session, election.id, votes]);

    // Censo fijado al abrir (eligibleNames); los votantes no pueden leer la colección members.
    const baseNames = useMemo(
        () => Array.isArray(election.eligibleNames)
            ? election.eligibleNames
            : getBallotBaseMembers(session.members, election).map((m: Member) => m.name),
        [session.members, election]
    );

    const candidates = useMemo(
        () => baseNames.filter((name: string) => !excluded.has(name)),
        [baseNames, excluded]
    );

    const cannotCompleteBallot = candidates.length < election.positionsToElect;

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (submittingRef.current) return;
        setError('');
        if (!isOpen) {
            setError(ERROR_MESSAGES.VOTE_ELECTION_NOT_OPEN);
            return;
        }
        if (cannotCompleteBallot) {
            setError('No hay suficientes candidatos elegibles para completar esta votación.');
            return;
        }
        if (selections.some((s: string) => s === '')) {
            setError('Debes seleccionar un candidato para cada puesto.');
            return;
        }
        const uniqueSelections = new Set(selections.filter((s: string) => s !== ''));
        if (uniqueSelections.size !== selections.filter((s: string) => s !== '').length) {
            setError('No puedes votar por la misma persona más de una vez.');
            return;
        }
        if (
            election.id &&
            voteSelectionsConflictWithPriorSessionElected(session, election.id, votes, selections)
        ) {
            setError(ERROR_MESSAGES.VOTE_PRIOR_SESSION_ELECTED_CONFLICT);
            return;
        }
        if (session.id && election.id) {
            submittingRef.current = true;
            setSubmitting(true);
            try {
                await onVote(voterKey, session.id, election.id, selections);
            } finally {
                submittingRef.current = false;
                setSubmitting(false);
            }
        }
    };

    return (
        <div className="bg-white p-6 rounded-lg shadow-xl border border-slate-200">
            <NavigationButton onClick={onBack} variant="back" className="mb-4">Volver a la sesión</NavigationButton>
            <h2 className="text-2xl font-bold mb-2 text-cyan-700">{election.name}</h2>
            <p className="text-slate-500 mb-4 italic">{election.description}</p>
            {!isOpen && (
                <div role="alert" className="bg-red-50 border-l-4 border-red-500 text-red-900 p-4 mb-6 rounded-r-lg">
                    <p className="font-bold">Esta votación no está abierta</p>
                    <p className="text-sm mt-1">Ya no es posible emitir ni modificar el voto.</p>
                </div>
            )}
            {cannotCompleteBallot && (
                <div role="alert" className="bg-orange-50 border-l-4 border-orange-500 text-orange-900 p-4 mb-6 rounded-r-lg">
                    <p className="font-bold">No se puede completar la papeleta</p>
                    <p className="text-sm mt-1">Hay {candidates.length} candidato(s) elegible(s) y se requieren {election.positionsToElect} puesto(s). Quien ya ha resultado elegido en una votación anterior de esta sesión no puede volver a figurar como candidato.</p>
                </div>
            )}
            {previousVotes.length > 0 && (
                <div className="bg-yellow-100 border-l-4 border-yellow-500 text-yellow-700 p-4 mb-6 rounded-r-lg">
                    <p className="font-bold">Ya has votado en esta elección.</p>
                    <p className="text-sm">Puedes modificar tu voto hasta que se cierre la votación.</p>
                </div>
            )}
            <p className="text-slate-500 mb-6">Debes elegir a {election.positionsToElect} persona(s).</p>
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
                {[...Array(election.positionsToElect)].map((_, index) => (
                    <div key={index}>
                        <label className="block text-sm font-medium text-slate-600 mb-1">Voto {index + 1}</label>
                        <select
                            value={selections[index] || ''}
                            onChange={(e) => {
                                const newS = [...selections];
                                newS[index] = e.target.value;
                                setSelections(newS);
                            }}
                            disabled={cannotCompleteBallot || !isOpen || submitting}
                            className="w-full bg-slate-50 border border-slate-200 rounded-lg p-3 disabled:opacity-50"
                        >
                            <option value="" disabled>Selecciona una persona...</option>
                            {candidates.map((name: string) => (
                                <option key={name} value={name}>{name}</option>
                            ))}
                        </select>
                    </div>
                ))}
                {error && (
                    <div role="alert">
                        <p className="text-red-500 mt-4 text-center">{error}</p>
                    </div>
                )}
                <button
                    type="submit"
                    disabled={cannotCompleteBallot || !isOpen || submitting}
                    className="mt-4 bg-gradient-to-r from-cyan-500 to-cyan-600 hover:from-cyan-600 hover:to-cyan-700 text-white font-bold py-3 rounded-lg shadow-md disabled:opacity-50 disabled:pointer-events-none"
                >
                    {submitting ? 'Enviando...' : previousVotes.length > 0 ? 'Modificar papeleta' : 'Emitir mi voto'}
                </button>
            </form>
        </div>
    );
}

function VoteSuccessPage({ onBackToSession, onExit }: VoteSuccessPageProps) { 
  return ( 
    <div className="text-center p-8 bg-white rounded-lg shadow-xl border border-slate-200"> 
      <h2 className="text-2xl font-bold text-slate-800">¡Voto registrado con éxito!</h2> 
      <p className="text-slate-500 mt-2">Tu voto ha sido guardado.</p> 
      <div className="flex justify-center my-6">
        <div className="w-24 h-24 text-green-500 [&_svg]:w-full [&_svg]:h-full"><CheckCircleIcon /></div>
      </div>
      <div className="flex flex-col gap-3 items-center"> 
        <NavigationButton onClick={onBackToSession} variant="back" className="bg-cyan-500 hover:bg-cyan-600 text-white font-bold py-2 px-4 rounded-lg">Volver a la sesión</NavigationButton> 
        <NavigationButton onClick={onExit} variant="exit" className="text-sm font-normal">Salir (votar como otro usuario)</NavigationButton> 
      </div> 
    </div> 
  ); 
}

function ResultsPage({ session, election, votes: _initialVotes, onBack, onAddElection, voterView }: ResultsPageProps) {
    // Miembros en tiempo real para recuento correcto entre ventanas
    // Los votantes no pueden leer miembros ni votos: solo ven el resultado fijado al cerrar.
    const { members: realtimeMembers, membersReady, loading: sessionLoading } = useRealtimeSession(session.id || null, { members: !voterView });
    const { votes: realtimeVotes, loading: votesLoading } = useRealtimeVotes(session.id || null, election.id || null, !voterView);

    const sessionMembers = membersReady ? realtimeMembers : session.members;
    // Solo votos en tiempo real de esta elección (sin snapshots iniciales obsoletos)
    const votes = realtimeVotes;
    const canCreateTiebreaker = election.status === 'Cerrada' && !votesLoading && !sessionLoading;

    const {
      papeletasEmitidas,
      totalPapeletas,
      sortedResults,
      maxVotes,
      electedEntries,
      tiedCandidates,
      tiebreakerPositions,
      tiedVoteCount,
      fromSnapshot,
    } = getElectionOutcome(election, sessionMembers, votes);
    const electedText = electedSummaryText(electedEntries);
    const tiebreakerElection = session.elections
      ? findTiebreakerElection(election, Object.values(session.elections))
      : undefined;

    const createTiebreaker = () => {
        if (!onAddElection || tiedCandidates.length === 0 || !canCreateTiebreaker) return;
        const desc = `Votación de desempate para ${tiebreakerPositions} puesto(s). Candidatos: ${tiedCandidates.join(', ')}.`;
        const tiebreakerElectionData = {
          name: tiebreakerElectionName(election.name),
          description: desc,
          positionsToElect: tiebreakerPositions,
          status: 'Prevista' as const,
          candidates: tiedCandidates,
          parentElectionId: election.id,
          sessionId: session.id!,
        };
        if (session.id) onAddElection(session.id, tiebreakerElectionData);
        onBack();
    };

    if (voterView) {
        return (
            <div className="bg-white p-6 rounded-lg shadow-xl border border-slate-200 w-full">
                <NavigationButton onClick={onBack} variant="back" className="mb-4">Volver a la sesión</NavigationButton>
                <h2 className="text-2xl font-bold text-cyan-700 mb-2">Resultados: {election.name}</h2>
                {!fromSnapshot ? (
                    <p className="text-slate-500">Los resultados estarán disponibles cuando se cierre la votación.</p>
                ) : (<>
                <div className="flex gap-4 text-center border-b border-slate-200 pb-4 mb-4">
                    <div className="flex-1">
                        <div className="text-2xl font-bold text-slate-700">{papeletasEmitidas}<span className="text-lg text-slate-400">/{totalPapeletas}</span></div>
                        <div className="text-sm text-slate-500">Papeletas emitidas</div>
                    </div>
                </div>
                <div className="mt-4 space-y-2">
                    {electedEntries.length > 0 || tiedCandidates.length > 0 ? (
                      <>
                        {electedEntries.length > 0 && (
                          <p className="text-slate-800"><span className="font-semibold">Los primeros {election.positionsToElect}:</span> {electedText}{tiedCandidates.length === 0 ? '.' : ''}</p>
                        )}
                        {tiedCandidates.length > 0 && (
                          <p className="text-slate-800 font-semibold">Empate para los {tiebreakerPositions} puesto(s) restantes entre {tiedCandidates.join(', ')} con {getVoteText(tiedVoteCount)}.</p>
                        )}
                      </>
                    ) : (
                        <p className="text-slate-500">Sin votos emitidos.</p>
                    )}
                </div>
                </>)}
            </div>
        );
    }

    return ( <div className="bg-white p-6 rounded-lg shadow-xl border border-slate-200 w-full"> <NavigationButton onClick={onBack} variant="back" className="mb-4">Volver a gestión</NavigationButton> <h2 className="text-2xl font-bold text-cyan-700 mb-2">Resultados: {election.name}</h2> {votesLoading && <div className="text-center py-4"><div className="animate-spin rounded-full h-6 w-6 border-b-2 border-cyan-500 mx-auto mb-2"></div><p className="text-sm text-slate-500">Actualizando resultados...</p></div>} <div className="flex gap-4 text-center border-b border-slate-200 pb-4 mb-4"> <div className="flex-1"> <div className="text-2xl font-bold text-slate-700">{papeletasEmitidas}<span className="text-lg text-slate-400">/{totalPapeletas}</span></div> <div className="text-sm text-slate-500">Papeletas emitidas</div> </div> </div> {tiedCandidates.length > 0 && onAddElection && !tiebreakerElection && canCreateTiebreaker && <div className="my-4"><button onClick={createTiebreaker} className="w-full bg-orange-500 hover:bg-orange-600 text-white font-bold py-2 rounded-lg">Crear votación de desempate</button></div>} <div className="space-y-3"> {sortedResults.map(([name, count], index) => ( <div key={name} className="bg-slate-50 p-3 rounded-lg border border-slate-200"> <div className="flex justify-between items-center text-slate-800"><span className="font-semibold">{index + 1}. {name}</span><span className="font-bold text-cyan-600">{getVoteText(count)}</span></div> <div className="w-full bg-slate-200 rounded-full h-2.5 mt-2"><div className="bg-cyan-500 h-2.5 rounded-full transition-[width] duration-300 ease-out motion-reduce:duration-0" style={{ width: maxVotes > 0 ? `${(count / maxVotes) * 100}%` : '0%' }}></div></div> </div> ))} </div> </div> );
}

function SuperAdminPanel({ admins, currentUid, loading, onAddAdmin, onDeleteAdmin, onBack }: SuperAdminPanelProps) {
    const [email, setEmail] = useState<string>('');
    const [password, setPassword] = useState<string>('');
    const [name, setName] = useState<string>('');
    const [deleteTarget, setDeleteTarget] = useState<{ uid: string; adminName: string } | null>(null);
    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!email || !password || !name) { alert('Por favor, completa todos los campos.'); return; }
        if (password.length < 8) { alert('La contraseña debe tener al menos 8 caracteres.'); return; }
        const ok = await onAddAdmin(email, password, name);
        if (ok) { setEmail(''); setPassword(''); setName(''); }
    };
    const sortedAdmins = [...admins].sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
    return ( <div className="bg-white p-6 rounded-lg shadow-xl border border-slate-200 w-full"> <NavigationButton onClick={onBack} variant="back" className="mb-4">Volver al panel</NavigationButton> <h2 className="text-2xl font-bold text-cyan-700 mb-4">Gestionar administradores</h2> <div className="mb-6 border-t border-slate-200 pt-4"> <h3 className="text-lg font-semibold text-slate-700 mb-2">Crear nuevo administrador</h3> <form onSubmit={handleSubmit} className="space-y-3"> <input type="text" value={name} onChange={e => setName(e.target.value)} className="w-full bg-slate-50 border border-slate-200 p-3 rounded-lg" placeholder="Nombre completo" disabled={loading} /> <input type="email" autoComplete="off" value={email} onChange={e => setEmail(e.target.value)} className="w-full bg-slate-50 border border-slate-200 p-3 rounded-lg" placeholder="Email" disabled={loading} /> <input type="password" autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} className="w-full bg-slate-50 border border-slate-200 p-3 rounded-lg" placeholder="Contraseña (mínimo 8 caracteres)" disabled={loading} /> <button type="submit" disabled={loading} className="w-full bg-cyan-500 hover:bg-cyan-600 text-white font-bold py-2 rounded-lg shadow disabled:opacity-50">Crear administrador</button> </form> </div> <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-4">Lista de administradores</h3> <div className="space-y-2 max-h-60 scroll-list pr-2"> {sortedAdmins.map((admin) => ( <div key={admin.uid} className="bg-slate-100 p-3 pr-8 rounded-lg flex justify-between items-center relative"> {admin.role === 'admin' && admin.uid !== currentUid && <button type="button" onClick={() => setDeleteTarget({ uid: admin.uid, adminName: admin.name })} className="absolute top-2 right-2 min-w-[44px] min-h-[44px] p-2 flex items-center justify-center rounded-lg text-red-600 hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2" aria-label="Eliminar administrador" title="Eliminar"><TrashIcon /></button>} <div> <p className="font-semibold text-slate-800">{admin.name}{admin.role === 'superadmin' && <span className="ml-2 text-xs font-semibold text-slate-500">superadmin</span>}</p> <p className="text-sm text-slate-500">{admin.email ?? admin.username}</p> </div> </div> ))} {sortedAdmins.length === 0 && <p className="text-slate-500 text-center py-4">{loading ? 'Cargando…' : 'No hay administradores.'}</p>} </div> {deleteTarget && <ConfirmDeleteModal isOpen={!!deleteTarget} onClose={() => setDeleteTarget(null)} onConfirm={() => { onDeleteAdmin(deleteTarget.uid, deleteTarget.adminName); setDeleteTarget(null); }} title="Eliminar administrador" message={`¿Eliminar a ${deleteTarget.adminName}? Esta acción no se puede deshacer.`} />} </div> );
}



