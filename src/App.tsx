import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  FirestoreService,
  VOTE_CONFIRM_TIMEOUT_ERROR,
  VOTE_MISSING_SESSION_ERROR,
} from './firebase/firestoreService';
import { useRealtimeVotes, useRealtimeSession, useRealtimeSessions } from './hooks/useRealtimeData';
import { ERROR_MESSAGES } from './constants';
import {
  generateKey,
  getElectionsOrdered,
  getVoteText,
  getBallotBaseMembers,
  getExcludedNamesForElection,
  getCandidateNamesForElectionTally,
  getElectionVoteArrays,
  voteSelectionsConflictWithPriorSessionElected,
} from './utils';
import {
  tallyElectionVotes,
  computeTiebreakFromSorted,
  electedSummaryText,
  tiebreakerElectionName,
} from './utils/electionResults';
import { VoterSessionView } from './components/VoterSessionView';
import { ConfirmDeleteModal, Modal, NavigationButton, NineStar, CodeInput, Sheet } from './components/ui';
import { AppShell } from './components/AppShell';
import { gsap, useGSAP, prefersReducedMotion } from './lib/motion';
import type { 
  FirestoreAdmin, 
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
interface Admin extends FirestoreAdmin {}
interface Member extends FirestoreMember {}
interface Election extends FirestoreElection {}
interface Session extends FirestoreSession {
  members: Member[];
  elections: { [key: string]: Election };
}

interface Database {
  admins: { [key: string]: Admin };
  sessions: { [key: string]: Session };
  votes: { [key: string]: { [electionId: string]: string[] } };
}

interface User {
  username: string;
  pass: string;
  role: 'manager' | 'superadmin';
  name: string;
}

interface HomePageProps {
  onLogin: (key: string) => void;
  onAdminClick: () => void;
  error: string;
  loading?: boolean;
}

interface AdminLoginProps {
  onLogin: (username: string, password: string) => void;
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
  onAddElection: (sessionId: string, electionData: Omit<Election, 'id'>) => void;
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
  onVote: (key: string, sessionId: string, electionId: string, selections: string[]) => void;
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
  onAddElection?: (sessionId: string, electionData: Omit<Election, 'id'>) => void;
  voterView?: boolean;
}

interface SuperAdminPanelProps {
  admins: Database['admins'];
  onAddAdmin: (username: string, password: string, name: string) => void;
  onDeleteAdmin: (adminId: string, adminName: string) => void;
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
  admins: {},
  sessions: {},
  votes: {}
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
  const { session: realtimeSessionData, members: realtimeMembers, elections: realtimeElections } = useRealtimeSession(currentSessionId);
  const { sessions: realtimeSessions } = useRealtimeSessions();

  // Fusionar lista de sesiones en tiempo real en db (para que nuevas sesiones aparezcan sin refrescar)
  useEffect(() => {
    if (!realtimeSessions || Object.keys(realtimeSessions).length === 0) return;
    setDb((prev) => {
      let changed = false;
      const nextSessions: { [key: string]: Session } = { ...prev.sessions };
      Object.entries(realtimeSessions).forEach(([sid, fs]) => {
        const existing = prev.sessions[sid];
        if (!existing || existing.name !== fs.name || existing.createdBy !== fs.createdBy) {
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
    const hasRealtime = realtimeSessionData || realtimeMembers.length > 0 || Object.keys(realtimeElections).length > 0;
    if (!hasRealtime) return;
    setDb((prev) => {
      const existing = prev.sessions[currentSessionId];
      const hasRealtimeMembers = realtimeMembers.length > 0;
      const hasRealtimeElections = Object.keys(realtimeElections).length > 0;
      const nextMembers = hasRealtimeMembers ? realtimeMembers : (existing?.members ?? []);
      const nextElections = hasRealtimeElections ? realtimeElections : (existing?.elections ?? {});
      const base = existing ?? { id: currentSessionId, name: '', createdBy: '', members: [], elections: {} };
      if (base.members === nextMembers && base.elections === nextElections) return prev;
      return {
        ...prev,
        sessions: {
          ...prev.sessions,
          [currentSessionId]: {
            ...base,
            ...(realtimeSessionData || {}),
            id: currentSessionId,
            members: nextMembers,
            elections: nextElections
          }
        }
      };
    });
  }, [currentSessionId, realtimeSessionData, realtimeMembers, realtimeElections]);

  // Inicialización
  useEffect(() => {
    const initializeApp = async () => {
      try {
        setInitializing(true);
        // Inicializar admins por defecto
        await FirestoreService.initializeDefaultAdmins();
        // Cargar datos iniciales
        await loadInitialData();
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
  
  // Cargar datos iniciales
  const loadInitialData = async () => {
    try {
      const [admins, sessions] = await Promise.all([
        FirestoreService.getAdmins(),
        FirestoreService.getSessions()
      ]);

      // Cargar miembros y elecciones para cada sesión
      const sessionsWithData: { [key: string]: Session } = {};
      
      for (const [sessionId, session] of Object.entries(sessions)) {
        const [members, elections] = await Promise.all([
          FirestoreService.getMembersBySession(sessionId),
          FirestoreService.getElectionsBySession(sessionId)
        ]);

        sessionsWithData[sessionId] = {
          ...session,
          members,
          elections
        };
      }

      // Cargar todos los votos
      const allVotes = await FirestoreService.getAllVotes();

      setDb({
        admins,
        sessions: sessionsWithData,
        votes: allVotes
      });
    } catch (error) {
      console.error('Error loading initial data:', error);
      setError('Error al cargar los datos');
    }
  };
  
  const findMemberByKey = async (key: string): Promise<(Member & { sessionId: string }) | null> => {
    try {
      const member = await FirestoreService.findMemberByKey(key);
      if (member && member.sessionId) {
        return { ...member, sessionId: member.sessionId };
      }
      return null;
    } catch (error) {
      console.error('Error finding member by key:', error);
      return null;
    }
  };

  const handleVoterLogin = async (key: string) => { 
    try {
      setLoading(true);
      const memberData = await findMemberByKey(key); 
      if (memberData && memberData.status === 'Presente') { 
        setVoterKey(memberData.key); 
        setCurrentSessionId(memberData.sessionId); 
        
        // Cargar votos del votante
        const voterVotes = await FirestoreService.getVotesByVoter(key, memberData.sessionId);
        
        // Asegurar que la sesión tenga los datos completos (miembros y elecciones)
        if (memberData.sessionId && !db.sessions[memberData.sessionId]) {
          // Si la sesión no está en db, cargarla
          const [sessionData, members, elections] = await Promise.all([
            FirestoreService.getSessions().then(sessions => sessions[memberData.sessionId]),
            FirestoreService.getMembersBySession(memberData.sessionId),
            FirestoreService.getElectionsBySession(memberData.sessionId)
          ]);
          
          if (sessionData) {
            setDb(prev => ({
              ...prev,
              sessions: {
                ...prev.sessions,
                [memberData.sessionId]: {
                  ...sessionData,
                  members,
                  elections
                }
              },
              votes: { ...prev.votes, [key]: voterVotes }
            }));
          } else {
            setDb(prev => ({
              ...prev,
              votes: { ...prev.votes, [key]: voterVotes }
            }));
          }
        } else if (memberData.sessionId && db.sessions[memberData.sessionId]) {
          // Si la sesión existe pero puede no tener elecciones, asegurarse de cargarlas
          const session = db.sessions[memberData.sessionId];
          if (!session.elections || Object.keys(session.elections).length === 0) {
            const elections = await FirestoreService.getElectionsBySession(memberData.sessionId);
            setDb(prev => ({
              ...prev,
              sessions: {
                ...prev.sessions,
                [memberData.sessionId]: {
                  ...session,
                  elections
                }
              },
              votes: { ...prev.votes, [key]: voterVotes }
            }));
          } else {
            setDb(prev => ({
              ...prev,
              votes: { ...prev.votes, [key]: voterVotes }
            }));
          }
        } else {
          setDb(prev => ({
            ...prev,
            votes: { ...prev.votes, [key]: voterVotes }
          }));
        }
        
        setPage('voterSession'); 
        setError(''); 
      } else if (memberData) { 
        setError('Aún no has sido acreditado. Acércate al punto de registro.'); 
      } else { 
        setError('Clave de acceso no válida.'); 
      } 
    } catch (error) {
      console.error('Error during voter login:', error);
      setError('Error al iniciar sesión');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminLogin = async (username: string, password: string) => { 
    try {
      setLoading(true);
      const adminUser = await FirestoreService.getAdminByCredentials(username, password);
      if (adminUser) { 
        setUser(adminUser); 
        setPage('adminDashboard'); 
        setError(''); 
      } else { 
        setError('Usuario o contraseña incorrectos.'); 
      } 
    } catch (error) {
      console.error('Error during admin login:', error);
      setError('Error al iniciar sesión');
    } finally {
      setLoading(false);
    }
  };
  const handleLogout = () => { setUser(null); setPage('home'); };
  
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
          key: generateKey(), 
          status: 'Invitado' as const, 
          isEligible: true 
        };
    }).filter(Boolean);

      if (duplicates.length > 0) { 
        alert(`Los siguientes miembros estaban duplicados y no se han añadido: ${duplicates.join(', ')}`); 
      }
      
      if (memberData.length === 0) return;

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
        return { 
          name, 
          email: parts.length > 1 ? parts[1] : null, 
          key: generateKey(), 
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
        updates.key = generateKey();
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
      
      // Actualizar en Firestore
      await FirestoreService.updateElection(electionId, { status });
      
      // Actualizar estado local
      setDb((prev: Database) => { 
        const newDb = JSON.parse(JSON.stringify(prev)); 
        newDb.sessions[sessionId].elections[electionId].status = status; 
        return newDb; 
      });
      
      console.log('Estado de elección actualizado:', status);
    } catch (error) {
      console.error('Error updating election status:', error);
      setError('Error al actualizar el estado de la elección');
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
      setError('Error al eliminar la sesión');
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
      await FirestoreService.deleteElection(electionId);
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
      await FirestoreService.castVote({
        voterKey: key,
        electionId,
        sessionId,
        selections
      });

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
      } else if (msg === VOTE_MISSING_SESSION_ERROR) {
        setError('Error al asociar el voto a la sesión. Vuelve a iniciar sesión e inténtalo de nuevo.');
      } else {
        setError('Error al emitir el voto');
      }
    } finally {
      setLoading(false);
    }
  };
  const addAdmin = async (username: string, password: string, name: string) => { 
    try {
      setLoading(true);
      
      if (db.admins[username]) { 
        alert('El nombre de usuario ya existe.'); 
        return; 
      } 

      await FirestoreService.createAdmin({
        username,
        pass: password,
        role: 'manager',
        name
      });

      // Recargar admins
      const admins = await FirestoreService.getAdmins();
      setDb(prev => ({ ...prev, admins }));
      
    } catch (error) {
      console.error('Error adding admin:', error);
      setError('Error al crear administrador');
    } finally {
      setLoading(false);
    }
  };

  const deleteAdmin = async (adminId: string, _adminName: string) => {
    try {
      setLoading(true);
      
      if (!db.admins[adminId]) {
        setError('Error: No se pudo identificar el administrador');
        return;
      }
      
      const firestoreId = db.admins[adminId].id;
      if (!firestoreId) {
        setError('Error: No se pudo identificar el administrador en la base de datos');
        return;
      }
      
      await FirestoreService.deleteAdmin(firestoreId);

      // Actualizar el estado local directamente
      console.log('Actualizando estado local...');
      setDb(prev => {
        const newAdmins = { ...prev.admins };
        delete newAdmins[adminId];
        console.log('Estado local actualizado, admins restantes:', Object.keys(newAdmins));
        return { ...prev, admins: newAdmins };
      });
      
      alert('Administrador eliminado correctamente');
      
    } catch (error) {
      console.error('Error deleting admin:', error);
      setError('Error al eliminar administrador');
    } finally {
      setLoading(false);
    }
  };

  const renderPage = () => {
    // Mostrar pantalla de carga durante la inicialización
    if (initializing) {
      return (
        <div className="card-surface p-8 text-center">
          <div className="mx-auto mb-4 grid h-16 w-16 place-items-center text-cyan-900"><span className="animate-spin"><NineStar size={56} strokeWidth={3} /></span></div>
          <h2 className="text-xl font-extrabold text-cyan-900 mb-1">Preparando la sala</h2>
          <p className="text-slate-500">Conectando con Firebase</p>
        </div>
      );
    }

    switch (page) {
      case 'home': return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} loading={loading} />;
      case 'adminLogin': return <AdminLogin onLogin={handleAdminLogin} onBack={() => setPage('home')} error={error} loading={loading} />;
      case 'adminDashboard': 
        if (!user) return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
        return <AdminDashboard user={user} db={db} onManageSession={(id: string) => { setCurrentSessionId(id); setPage('sessionManagement'); }} onCreateSession={createSession} onManageAdmins={() => setPage('superAdminPanel')} onLogout={handleLogout} onDeleteSession={user?.role === 'superadmin' ? deleteSession : undefined} />;
      case 'superAdminPanel': return <SuperAdminPanel admins={db.admins} onAddAdmin={addAdmin} onDeleteAdmin={deleteAdmin} onBack={() => setPage('adminDashboard')} />;
      case 'sessionManagement': 
        if (!currentSessionId || !db.sessions[currentSessionId]) return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
        return <SessionManagement session={db.sessions[currentSessionId]} votes={db.votes} onAccredit={accreditMember} onUnaccredit={unaccreditMember} onToggleEligibility={toggleMemberEligibility} onChangeElectionStatus={changeElectionStatus} onAddElection={addElectionToSession} onAddMembers={addMembersToSession} onBack={() => setPage('adminDashboard')} onViewResults={(elecId: string) => { setCurrentElectionId(elecId); setPage('results'); }} onReorderElections={reorderElections} isXlsxLoaded={isXlsxLoaded} user={user?.role === 'superadmin' ? user : undefined} onDeleteMember={user?.role === 'superadmin' ? deleteMember : undefined} onDeleteElection={user?.role === 'superadmin' ? deleteElection : undefined}/>;
      case 'voterSession': 
        if (!currentSessionId || !voterKey || !db.sessions[currentSessionId]) return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
        // Asegurar que la sesión tenga el id correcto
        const sessionForVoter = { ...db.sessions[currentSessionId], id: currentSessionId };
        return <VoterSessionView session={sessionForVoter} votes={db.votes[voterKey] || {}} onVoteClick={(elecId: string) => { setCurrentElectionId(elecId); setPage('ballot'); }} onViewResults={(elecId: string) => { setCurrentElectionId(elecId); setPage('voterResults'); }} onExit={() => { setVoterKey(null); setCurrentSessionId(null); setPage('home'); }} />;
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
      case 'voteSuccess': return <VoteSuccessPage onBackToSession={() => { setCurrentElectionId(null); setPage('voterSession'); }} onExit={() => { setVoterKey(null); setCurrentSessionId(null); setPage('home'); }} />;
      case 'voterResults':
        if (!currentSessionId || !currentElectionId || !voterKey || !db.sessions[currentSessionId]) return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
        const sessionForVoterResults = db.sessions[currentSessionId];
        const electionForVoterResults = sessionForVoterResults.elections[currentElectionId];
        if (!electionForVoterResults) return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
        return <ResultsPage session={sessionForVoterResults} election={electionForVoterResults} votes={db.votes} onBack={() => { setCurrentElectionId(null); setPage('voterSession'); }} voterView />;
      case 'results': 
        if (!currentSessionId || !currentElectionId || !db.sessions[currentSessionId]) return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
        const sessionForResults = db.sessions[currentSessionId];
        const electionForResults = sessionForResults.elections[currentElectionId];
        if (!electionForResults) return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
        return <ResultsPage session={sessionForResults} election={electionForResults} votes={db.votes} onBack={() => setPage('sessionManagement')} onAddElection={addElectionToSession}/>;
      default: return <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={error} />;
    }
  };

  return (
    <AppShell page={page} onHome={() => setPage('home')} ready={!initializing}>
      {renderPage()}
    </AppShell>
  );
}

// --- Componentes de Página ---
function HomePage({ onLogin, onAdminClick, error, loading = false }: HomePageProps) {
  const [key, setKey] = useState<string>('');
  const errRef = useRef<HTMLDivElement>(null);
  const handleSubmit = (e: React.FormEvent) => { e.preventDefault(); if (key && !loading) onLogin(key); };

  // El mensaje de error entra con un pequeño temblor para indicar "inténtalo de nuevo"
  useGSAP(() => {
    if (!error || !errRef.current || prefersReducedMotion()) return;
    gsap.fromTo(errRef.current, { x: -10, opacity: 0 }, { x: 0, opacity: 1, duration: 0.7, ease: 'elastic.out(1, 0.35)' });
  }, { dependencies: [error] });

  return (
    <div className="card-surface p-6 sm:p-7" data-reveal>
      <h2 className="text-2xl font-extrabold text-cyan-900">Acceso de votantes</h2>
      <p className="mt-1 mb-6 text-slate-500">Introduce la clave de 5 caracteres que has recibido.</p>
      <form onSubmit={handleSubmit} className="flex flex-col gap-5">
        <CodeInput value={key} onChange={setKey} disabled={loading} invalid={Boolean(error)} />
        <button type="submit" className="btn-primary w-full" disabled={loading || key.length === 0}>
          {loading ? (
            <span className="flex items-center justify-center gap-2">
              <span className="animate-spin rounded-full h-5 w-5 border-2 border-white border-t-transparent" />
              Conectando…
            </span>
          ) : (
            'Entrar a la sesión'
          )}
        </button>
      </form>
      {error && <div ref={errRef} role="alert" className="mt-4 rounded-2xl bg-rose-50 border border-rose-200 p-3"><p className="text-rose-700 text-sm text-center font-medium">{error}</p></div>}
      <div className="mt-6 pt-5 border-t border-cyan-900/10 text-center">
        <button type="button" onClick={() => !loading && onAdminClick()} className="btn-soft text-sm">
          Acceso administrador
        </button>
      </div>
    </div>
  );
}

function AdminLogin({ onLogin, onBack, error, loading = false }: AdminLoginProps) {
  const [username, setUsername] = useState<string>('');
  const [password, setPassword] = useState<string>('');
  const usernameInputRef = useRef<HTMLInputElement>(null);
  
  // Foco automático en el input del nombre de usuario
  useEffect(() => {
    if (usernameInputRef.current) {
      usernameInputRef.current.focus();
    }
  }, []);
  
  const handleSubmit = (e: React.FormEvent) => { e.preventDefault(); if (!loading) onLogin(username, password); };
  return ( 
    <div className="card-surface p-5 sm:p-6" data-reveal> 
      <NavigationButton onClick={() => !loading && onBack()} variant="back" className="mb-4" disabled={loading}>
        Volver
      </NavigationButton> 
      <h2 className="text-2xl font-extrabold mb-6 text-cyan-900">Acceso administrador</h2> 
      <form onSubmit={handleSubmit} className="flex flex-col gap-4"> 
        <div className="relative">
          <span className="absolute inset-y-0 left-0 flex items-center pl-4 text-slate-400 pointer-events-none"><UserIcon /></span>
          <input 
            ref={usernameInputRef}
            type="text" 
            value={username} 
            onChange={(e) => setUsername(e.target.value)} 
            className="w-full p-3 pl-12" 
            placeholder="Usuario"
            disabled={loading}
          />
        </div> 
        <div className="relative">
          <span className="absolute inset-y-0 left-0 flex items-center pl-4 text-slate-400 pointer-events-none"><LockIcon /></span>
          <input 
            type="password" 
            value={password} 
            onChange={(e) => setPassword(e.target.value)} 
            className="w-full p-3 pl-12" 
            placeholder="Contraseña"
            disabled={loading}
          />
        </div> 
        <button 
          type="submit" 
          className="mt-2 btn-primary"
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
      {error && <div role="alert" className="mt-4 rounded-2xl bg-rose-50 border border-rose-200 p-3"><p className="text-rose-700 text-sm text-center font-medium">{error}</p></div>} 
      {import.meta.env.DEV && (
        <div className="text-xs text-slate-400 mt-4 text-center">
          <p>Users: admin (pass: 1234), superadmin (pass: super)</p>
        </div>
      )} 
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
                <div className="flex gap-3"><button type="button" onClick={() => setShowCreate(false)} className="btn-soft flex-1">Cancelar</button><button type="submit" className="btn-primary flex-1">Crear</button></div>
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
        <div className="card-surface p-5 sm:p-6 w-full"> 
            <div className="flex justify-between items-center mb-6"><h2 className="text-2xl font-extrabold text-cyan-900">Panel de administración</h2><NavigationButton onClick={onLogout} variant="exit">Cerrar sesión</NavigationButton></div> 
            <p className="text-slate-500 mb-6 -mt-4"><strong>¡Bienvenido, {user.name}!</strong> Para crear elecciones primero debes crear una sesión de votaciones, en la cual podrás añadir votantes y elecciones.</p> 
            <div className="flex flex-col sm:flex-row gap-4 mb-6">
                <button onClick={() => setShowCreate(true)} className="w-full flex items-center justify-center gap-2 btn-primary"><PlusIcon /> Nueva sesión</button> 
                {user.role === 'superadmin' && <button onClick={onManageAdmins} className="w-full flex items-center justify-center gap-2 btn-soft"><UsersIcon /> Gestionar admins</button>}
            </div>
            <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-4">Sesiones de votación</h3> 
            <div className="space-y-4 max-h-96 scroll-list"> {userSessions.length > 0 ? userSessions.map(session => ( <div key={session.id} className="bg-slate-50 border border-slate-200 p-4 rounded-lg"> <div className="flex justify-between items-start gap-3"> <div className="min-w-0"><h4 className="font-bold text-slate-800">{session.name}</h4><p className="text-sm text-slate-500">{session.members.length} miembros</p></div> <div className="flex items-center gap-2 shrink-0"> <button onClick={() => session.id && onManageSession(session.id)} className="btn-soft text-sm">Gestionar</button> {onDeleteSession && session.id && <button type="button" onClick={(e) => { e.stopPropagation(); setDeleteTarget({ id: session.id!, name: session.name }); }} className="min-w-[44px] min-h-[44px] p-2 flex items-center justify-center rounded-lg text-red-600 hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2" aria-label="Eliminar sesión" title="Eliminar"><TrashIcon /></button>} </div> </div> </div> )) : <p className="text-slate-500 text-center py-4">No has creado ninguna sesión.</p>} </div> 
        </div>
    </> );
}

function SessionManagement({ session: initialSession, votes: initialVotes, onAccredit, onUnaccredit, onToggleEligibility: _onToggleEligibility, onChangeElectionStatus, onAddElection, onAddMembers, onBack, onViewResults: _onViewResults, onReorderElections, isXlsxLoaded, user, onDeleteMember, onDeleteElection }: SessionManagementProps) {
    // Usar suscripciones en tiempo real
    const { session: realtimeSession, members, elections, loading: _sessionLoading } = useRealtimeSession(initialSession?.id || null);
    const { votes: realtimeVotes, loading: _votesLoading } = useRealtimeVotes(initialSession?.id || null);

    // Combinar datos de tiempo real con la sesión inicial
    const session: Session = useMemo(() => {
        if (!realtimeSession && !initialSession) return null as any;
        
        const baseSession = realtimeSession || initialSession;
        return {
            ...baseSession,
            members: members.length > 0 ? members : (initialSession?.members || []),
            elections: Object.keys(elections).length > 0 ? elections : (initialSession?.elections || {})
        };
    }, [realtimeSession, initialSession, members, elections]);

    // Usar votos en tiempo real si están disponibles
    const votes = useMemo(() => {
        return Object.keys(realtimeVotes).length > 0 ? realtimeVotes : initialVotes;
    }, [realtimeVotes, initialVotes]);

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
            <div className="card-surface p-5 sm:p-6 w-full">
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

    const TabButton = ({ tabName, label }: { tabName: string; label: string }) => ( <button type="button" role="tab" id={`tab-${tabName}`} aria-selected={activeTab === tabName} tabIndex={activeTab === tabName ? 0 : -1} onClick={() => setActiveTab(tabName)} className={`min-h-11 rounded-xl px-4 text-sm font-bold transition-all ${activeTab === tabName ? 'bg-white text-cyan-900 shadow-md' : 'text-slate-600 hover:text-cyan-900'}`}> {label} </button> );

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
        if (!electionDetail || electionDetail.view !== 'results' || !session || !detailElection) return null;
        const election = detailElection;
        const electionVotes = getElectionVoteArrays(election.id, votes, session.members);
        const papeletasEmitidas = electionVotes.length;
        const totalPapeletas = session.members.filter((m: Member) => m.status === 'Presente').length;
        const candidatesForResults = getCandidateNamesForElectionTally(election, session.members);
        const { sortedResults, maxVotes } = tallyElectionVotes(candidatesForResults, electionVotes);
        const { electedEntries, tiedCandidates, tiebreakerPositions, tiedVoteCount } = computeTiebreakFromSorted(
          sortedResults,
          election.positionsToElect
        );
        const electedText = electedSummaryText(electedEntries);
        const tiebreakerElection = session.elections
          ? Object.values(session.elections).find((e: Election) => e.name === tiebreakerElectionName(election.name))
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
    }, [electionDetail, session, votes, detailElection]);

    const createPanelTiebreaker = useCallback(() => {
        if (!resultsData || !onAddElection || !session.id || !detailElection) return;
        if (resultsData.tiedCandidates.length === 0) return;
        const desc = `Votación de desempate para ${resultsData.tiebreakerPositions} puesto(s). Candidatos: ${resultsData.tiedCandidates.join(', ')}.`;
        onAddElection(session.id, {
          name: tiebreakerElectionName(detailElection.name),
          description: desc,
          positionsToElect: resultsData.tiebreakerPositions,
          status: 'Prevista',
          candidates: resultsData.tiedCandidates,
          sessionId: session.id,
        });
        closeDetailPanel();
    }, [resultsData, onAddElection, session.id, detailElection, closeDetailPanel]);

    return ( <>
        <Modal isOpen={isCloseModalOpen} onClose={() => setCloseModalOpen(false)} title="Confirmar cierre">
            <p className="text-slate-600 mb-4">¿Estás seguro? Una vez cerrada no podrá votar nadie más.</p>
            {pendingVoters > 0 && <p className="font-bold text-orange-600 mb-4">Atención: Todavía {pendingVoters === 1 ? 'falta 1 persona' : `faltan ${pendingVoters} personas`} por votar.</p>}
            <div className="flex justify-end gap-3 mt-4"> <button onClick={() => setCloseModalOpen(false)} className="btn-soft">Cancelar</button> <button onClick={() => { if (electionToManage) onChangeElectionStatus(session.id!, electionToManage.id!, 'Cerrada'); setCloseModalOpen(false); }} className="bg-red-500 hover:bg-red-600 text-white font-bold py-2 px-4 rounded-lg">Cerrar elección</button> </div>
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
                    <button type="button" onClick={() => setShowAddMembersModal(false)} className="btn-soft">Cancelar</button>
                    <button type="submit" className="btn-primary">Añadir</button>
                </div>
            </form>
        </Modal>
        <Modal isOpen={showCreateElection} onClose={() => setShowCreateElection(false)} title="Crear nueva elección">
            <form onSubmit={handleCreateElection} className="space-y-4">
                <input type="text" placeholder="Nombre de la elección" value={newElection.name} onChange={e => setNewElection({...newElection, name: e.target.value})} className="w-full bg-slate-50 border p-2 rounded-lg" required/>
                <textarea placeholder="Descripción / Instrucciones" value={newElection.description} onChange={e => setNewElection({...newElection, description: e.target.value})} className="w-full bg-slate-50 border p-2 rounded-lg" rows={3}></textarea>
                <input type="number" placeholder="Puestos a elegir" value={newElection.positionsToElect} onChange={e => setNewElection({...newElection, positionsToElect: parseInt(e.target.value)})} className="w-full bg-slate-50 border p-2 rounded-lg" min="1" required/>
                <div className="flex justify-end gap-3"><button type="button" onClick={() => setShowCreateElection(false)} className="btn-soft">Cancelar</button><button type="submit" className="btn-primary">Crear</button></div>
            </form>
        </Modal>
        <div className="card-surface p-5 sm:p-6 w-full">
            <NavigationButton onClick={onBack} variant="back" className="mb-4">Volver al panel</NavigationButton>
            <h2 className="text-2xl font-extrabold text-cyan-900 mb-4">{session.name}</h2>
            <div role="tablist" className={`mb-4 grid grid-cols-2 gap-1 rounded-2xl bg-cyan-900/8 p-1 md:hidden ${electionDetail ? 'hidden' : ''}`} aria-label="Secciones de gestión"> <TabButton tabName="acreditacion" label="Acreditación" /> <TabButton tabName="elecciones" label="Elecciones" /> </div>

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
                    {resultsData.tiedCandidates.length > 0 && !resultsData.tiebreakerElection && (
                      <div className="my-4">
                        <button type="button" onClick={createPanelTiebreaker} className="btn-soft w-full !bg-amber-400 !text-cyan-950 hover:!bg-amber-300">Crear votación de desempate</button>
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
                    <button type="button" onClick={() => setShowAddMembersModal(true)} className="flex items-center justify-center gap-2 btn-primary"><PlusIcon /> Añadir</button>
                    <button type="button" onClick={downloadMemberList} disabled={!isXlsxLoaded} className="flex items-center justify-center gap-2 btn-soft"><DownloadIcon /> Descargar lista</button>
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
                  <button onClick={() => setShowCreateElection(true)} className="w-full mt-4 flex items-center justify-center gap-2 btn-soft"><PlusIcon /> Añadir elección</button>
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
                      <button type="button" onClick={() => setShowAddMembersModal(true)} className="flex-1 flex items-center justify-center gap-1 btn-primary text-sm"><PlusIcon /></button>
                      <button type="button" onClick={downloadMemberList} disabled={!isXlsxLoaded} className="flex-1 flex items-center justify-center gap-1 btn-soft text-sm"><DownloadIcon /></button>
                    </div>
                  </>
                ) : (
                  <>
                    <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-4 md:mb-4">Acreditación</h3>
                    <input type="text" placeholder="Buscar miembro..." value={filter} onChange={e => setFilter(e.target.value)} className="w-full bg-slate-50 border border-slate-200 p-2 rounded-lg mb-4"/>
                    <div className="space-y-2 flex-1 min-h-[20rem] max-h-96 scroll-list pr-2 mb-4"> {filteredMembers.map(member => ( <div key={member.id} className="bg-slate-100 p-2 rounded-lg flex items-center justify-between gap-2"> <div className="min-w-0"><p className="font-semibold">{member.name}</p><p className={`text-sm ${member.status === 'Presente' ? 'text-green-600' : 'text-slate-500'}`}>{member.status === 'Invitado' ? 'Ausente' : member.status}</p></div> <div className="flex items-center gap-2 shrink-0"> {member.status === 'Invitado' ? <button onClick={() => session.id && member.id && onAccredit(session.id, member.id)} className="bg-green-500 hover:bg-green-600 text-white text-sm font-bold min-h-[44px] py-2 px-4 rounded-lg">Acreditar</button> : <div className="flex items-center gap-2"><span className="font-mono bg-slate-200 px-2 py-1 rounded text-sm">{member.key}</span><button type="button" onClick={() => session.id && member.id && onUnaccredit(session.id, member.id)} className="min-w-[44px] min-h-[44px] p-2 flex items-center justify-center rounded-lg text-slate-600 hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2" title="Desacreditar" aria-label="Desacreditar"><DoorIcon /></button></div>} {user?.role === 'superadmin' && onDeleteMember && <button type="button" onClick={(e) => { e.stopPropagation(); setDeleteTarget({ type: 'member', id: member.id!, name: member.name }); }} className="min-w-[44px] min-h-[44px] p-2 flex items-center justify-center rounded-lg text-red-600 hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2" aria-label="Eliminar elector" title="Eliminar"><TrashIcon /></button>} </div> </div> ))} </div>
                    <div className="flex justify-between items-center gap-4 flex-shrink-0">
                      <button type="button" onClick={() => setShowAddMembersModal(true)} className="flex items-center justify-center gap-2 btn-primary"><PlusIcon /> Añadir</button>
                      <button type="button" onClick={downloadMemberList} disabled={!isXlsxLoaded} className="flex items-center justify-center gap-2 btn-soft"><DownloadIcon /> Descargar lista</button>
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
                <button onClick={() => setShowCreateElection(true)} className="w-full mt-4 flex items-center justify-center gap-2 btn-soft"><PlusIcon /> Añadir elección</button>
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
                        {resultsData.tiedCandidates.length > 0 && !resultsData.tiebreakerElection && (
                          <div className="my-4">
                            <button type="button" onClick={createPanelTiebreaker} className="btn-soft w-full !bg-amber-400 !text-cyan-950 hover:!bg-amber-300">Crear votación de desempate</button>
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
    useEffect(() => { if (selections.length === 0) setSelections(Array(election.positionsToElect).fill('')); }, [election.positionsToElect, selections.length]);

    const excluded = useMemo(() => {
        if (!session.id || !election.id) return new Set<string>();
        return getExcludedNamesForElection(session, election.id, votes);
    }, [session, election.id, votes]);

    const baseMembers = useMemo(
        () => getBallotBaseMembers(session.members, election),
        [session.members, election]
    );

    const candidates = useMemo(
        () => baseMembers.filter((m: Member) => !excluded.has(m.name)),
        [baseMembers, excluded]
    );

    useEffect(() => {
        if (!session.id || !election.id) return;
        // #region agent log
        fetch('http://127.0.0.1:7762/ingest/79eb99af-09cb-4da2-85b2-df73f449f503',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'7f1785'},body:JSON.stringify({sessionId:'7f1785',runId:'run1',hypothesisId:'H3',location:'src/App.tsx:BallotPage:candidates',message:'Ballot candidate filtering snapshot',data:{sessionId:session.id,electionId:election.id,electionName:election.name,positionsToElect:election.positionsToElect,electionCandidates:Array.isArray(election.candidates)?election.candidates:[],baseMembers:baseMembers.map((m: Member)=>m.name),excluded:[...excluded],finalCandidates:candidates.map((m: Member)=>m.name)},timestamp:Date.now()})}).catch(()=>{});
        // #endregion
    }, [session.id, election.id, election.name, election.positionsToElect, election.candidates, baseMembers, excluded, candidates]);

    const cannotCompleteBallot = candidates.length < election.positionsToElect;

    const handleSubmit = (e: React.FormEvent) => {
        e.preventDefault();
        setError('');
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
            // #region agent log
            fetch('http://127.0.0.1:7762/ingest/79eb99af-09cb-4da2-85b2-df73f449f503',{method:'POST',headers:{'Content-Type':'application/json','X-Debug-Session-Id':'7f1785'},body:JSON.stringify({sessionId:'7f1785',runId:'run1',hypothesisId:'H4',location:'src/App.tsx:BallotPage:handleSubmit',message:'Vote blocked by prior elected exclusion rule',data:{sessionId:session.id??null,electionId:election.id,selections},timestamp:Date.now()})}).catch(()=>{});
            // #endregion
            setError(ERROR_MESSAGES.VOTE_PRIOR_SESSION_ELECTED_CONFLICT);
            return;
        }
        if (session.id && election.id) onVote(voterKey, session.id, election.id, selections);
    };

    const [openSlot, setOpenSlot] = useState<number | null>(null);
    const progressRef = useRef<HTMLDivElement>(null);
    const filled = selections.filter((x: string) => x !== '').length;
    const total = election.positionsToElect;

    // La barra de progreso avanza con cada voto elegido
    useGSAP(() => {
        if (!progressRef.current) return;
        gsap.to(progressRef.current, { scaleX: total > 0 ? filled / total : 0, duration: prefersReducedMotion() ? 0 : 0.6, ease: 'expo.out' });
    }, { dependencies: [filled, total] });

    const chooseCandidate = (slot: number, name: string) => {
        const newS = [...selections];
        newS[slot] = name;
        setSelections(newS);
        setOpenSlot(null);
        if (!prefersReducedMotion()) {
            requestAnimationFrame(() => {
                gsap.fromTo(`[data-slot="${slot}"]`, { scale: 0.97 }, { scale: 1, duration: 0.7, ease: 'elastic.out(1, 0.45)' });
            });
        }
    };

    return (
        <div className="space-y-4">
            <div data-reveal><NavigationButton onClick={onBack} variant="back">Volver a la sesión</NavigationButton></div>
            <div data-reveal className="px-1">
                <h2 className="text-3xl font-extrabold leading-tight text-cyan-900">{election.name}</h2>
                {election.description && <p className="mt-1.5 text-slate-500">{election.description}</p>}
                <p className="mt-3"><span className="chip chip-soon">Elige a {election.positionsToElect} {election.positionsToElect === 1 ? 'persona' : 'personas'}</span></p>
            </div>
            {cannotCompleteBallot && (
                <div data-reveal role="alert" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-900">
                    <p className="font-bold">No se puede completar la papeleta</p>
                    <p className="text-sm mt-1">Hay {candidates.length} candidato(s) elegible(s) y se requieren {election.positionsToElect} puesto(s). Quien ya ha resultado elegido en una votación anterior de esta sesión no puede volver a figurar como candidato.</p>
                </div>
            )}
            {previousVotes.length > 0 && (
                <div data-reveal className="rounded-2xl bg-gold/20 p-4 text-amber-900">
                    <p className="font-bold">Ya has votado en esta elección.</p>
                    <p className="text-sm">Puedes modificar tu voto hasta que se cierre la votación.</p>
                </div>
            )}
            <form onSubmit={handleSubmit} className="space-y-3">
                {[...Array(election.positionsToElect)].map((_, index) => {
                    const chosen = selections[index] || '';
                    return (
                        <button
                            key={index}
                            type="button"
                            data-reveal
                            data-slot={index}
                            disabled={cannotCompleteBallot}
                            onClick={() => setOpenSlot(index)}
                            aria-haspopup="dialog"
                            className={`card-surface flex w-full items-center gap-4 !rounded-[1.4rem] p-4 text-left transition-colors disabled:opacity-50 ${chosen ? '!bg-white' : ''}`}
                        >
                            <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl font-display text-xl font-extrabold transition-colors ${chosen ? 'bg-cyan-900 text-gold' : 'bg-cyan-900/8 text-cyan-800'}`}>
                                {chosen ? (
                                    <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                                ) : index + 1}
                            </span>
                            <span className="min-w-0 flex-1">
                                <span className="block text-sm font-semibold text-slate-500">Voto {index + 1}</span>
                                <span className={`block truncate text-lg font-bold ${chosen ? 'text-cyan-900' : 'text-slate-400'}`}>{chosen || 'Toca para elegir'}</span>
                            </span>
                            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-slate-400" aria-hidden="true"><polyline points="9 6 15 12 9 18" /></svg>
                        </button>
                    );
                })}
                {error && (
                    <div role="alert" className="rounded-2xl bg-rose-50 border border-rose-200 p-3">
                        <p className="text-rose-700 text-sm text-center font-medium">{error}</p>
                    </div>
                )}
                <div data-reveal className="sticky bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 pt-2">
                    <div className="card-surface !rounded-[1.6rem] p-3 space-y-3">
                        <div className="flex items-center justify-between px-1 text-sm font-semibold text-slate-600">
                            <span>{filled} de {total} votos elegidos</span>
                        </div>
                        <div className="h-1.5 overflow-hidden rounded-full bg-cyan-900/10">
                            <div ref={progressRef} className="h-full origin-left rounded-full bg-gradient-to-r from-cyan-500 to-gold" style={{ transform: 'scaleX(0)' }} />
                        </div>
                        <button type="submit" disabled={cannotCompleteBallot} className="btn-primary w-full">
                            {previousVotes.length > 0 ? 'Modificar papeleta' : 'Emitir mi voto'}
                        </button>
                    </div>
                </div>
            </form>

            <Sheet isOpen={openSlot !== null} onClose={() => setOpenSlot(null)} title={openSlot !== null ? `Voto ${openSlot + 1}` : ''}>
                <ul role="listbox" aria-label="Candidatos" className="space-y-2">
                    {candidates.map((c: Member) => {
                        const slot = openSlot ?? 0;
                        const takenIdx = selections.findIndex((x: string, i: number) => x === c.name && i !== slot);
                        const isCurrent = selections[slot] === c.name;
                        return (
                            <li key={c.id} data-sheet-item>
                                <button
                                    type="button"
                                    role="option"
                                    aria-selected={isCurrent}
                                    onClick={() => chooseCandidate(slot, c.name)}
                                    className={`flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 py-3 text-left font-semibold transition-colors ${isCurrent ? 'bg-cyan-900 text-white' : 'bg-white text-slate-800 hover:bg-cyan-50'}`}
                                >
                                    <span className="min-w-0 flex-1 truncate">{c.name}</span>
                                    {takenIdx >= 0 && !isCurrent && <span className="chip chip-soon shrink-0">En voto {takenIdx + 1}</span>}
                                    {isCurrent && <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-gold" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            </Sheet>
        </div>
    );
}

function VoteSuccessPage({ onBackToSession, onExit }: VoteSuccessPageProps) {
  const ref = useRef<HTMLDivElement>(null);
  // Momento de celebración: el sello se dibuja, la estrella gira y el halo dorado se expande
  useGSAP(() => {
    if (prefersReducedMotion()) return;
    const tl = gsap.timeline({ delay: 0.25 });
    tl.from('[data-seal]', { scale: 0.3, opacity: 0, duration: 0.9, ease: 'back.out(2.2)' })
      .fromTo('[data-seal-check]', { strokeDashoffset: 1 }, { strokeDashoffset: 0, duration: 0.7, ease: 'power2.out' }, '-=0.35')
      .fromTo('[data-halo]', { scale: 0.6, opacity: 0.7 }, { scale: 2.1, opacity: 0, duration: 1.4, ease: 'power2.out' }, '-=0.7')
      .from('[data-success-copy] > *', { y: 18, opacity: 0, stagger: 0.08, duration: 0.7 }, '-=1');
    gsap.to('[data-seal-star]', { rotation: 360, duration: 40, repeat: -1, ease: 'none', transformOrigin: '50% 50%' });
  }, { scope: ref });
  return (
    <div ref={ref} className="card-surface p-8 text-center overflow-hidden">
      <div className="relative mx-auto my-4 grid h-36 w-36 place-items-center">
        <span data-halo className="absolute inset-4 rounded-full bg-gold/60" />
        <span data-seal-star className="absolute inset-0 text-gold-deep/40"><NineStar size={144} strokeWidth={0.9} /></span>
        <div data-seal className="relative grid h-24 w-24 place-items-center rounded-full bg-cyan-900 text-white shadow-[0_18px_36px_-12px_rgb(11_47_56/0.7)]">
          <svg viewBox="0 0 24 24" width="46" height="46" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path data-seal-check d="M5 12.5l4.5 4.5L19 7.5" pathLength={1} strokeDasharray="1" />
          </svg>
        </div>
      </div>
      <div data-success-copy>
        <h2 className="text-2xl font-extrabold text-cyan-900">¡Voto registrado!</h2>
        <p className="text-slate-500 mt-1">Tu voto ha sido guardado.</p>
        <div className="mt-7 flex flex-col gap-3">
          <button type="button" onClick={onBackToSession} className="btn-primary w-full">Volver a la sesión</button>
          <button type="button" onClick={onExit} className="btn-soft w-full text-sm">Salir y votar como otra persona</button>
        </div>
      </div>
    </div>
  );
}

function ResultsPage({ session, election, votes: initialVotes, onBack, onAddElection, voterView }: ResultsPageProps) {
    // Miembros en tiempo real para recuento correcto entre ventanas
    const { members: realtimeMembers } = useRealtimeSession(session.id || null);
    const { votes: realtimeVotes, loading: votesLoading } = useRealtimeVotes(session.id || null, election.id || null);

    const sessionMembers = realtimeMembers.length > 0 ? realtimeMembers : session.members;
    // Usar solo votos en tiempo real de esta elección para no mezclar con otras
    const votes = useMemo(() => {
        if (session.id && election.id) return realtimeVotes;
        return initialVotes;
    }, [session.id, election.id, realtimeVotes, initialVotes]);

    const electionVotes = getElectionVoteArrays(election.id, votes, sessionMembers);
    const papeletasEmitidas = electionVotes.length;
    const totalPapeletas = sessionMembers.filter((m: Member) => m.status === 'Presente').length;

    const candidatesForResults = getCandidateNamesForElectionTally(election, sessionMembers);
    const { sortedResults, maxVotes } = tallyElectionVotes(candidatesForResults, electionVotes);
    const { electedEntries, tiedCandidates, tiebreakerPositions, tiedVoteCount } = computeTiebreakFromSorted(
      sortedResults,
      election.positionsToElect
    );
    const electedText = electedSummaryText(electedEntries);
    const tiebreakerElection = session.elections
      ? Object.values(session.elections).find((e: Election) => e.name === tiebreakerElectionName(election.name))
      : undefined;

    const barsRef = useRef<HTMLDivElement>(null);
    // Las barras crecen desde cero la primera vez que se muestran y siguen en vivo después
    useGSAP(() => {
        if (!barsRef.current || prefersReducedMotion()) return;
        gsap.from(barsRef.current.querySelectorAll('[data-bar]'), { scaleX: 0, duration: 1.1, stagger: 0.07, delay: 0.35, ease: 'expo.out' });
    }, { scope: barsRef });

    const createTiebreaker = () => {
        if (!onAddElection || tiedCandidates.length === 0) return;
        const desc = `Votación de desempate para ${tiebreakerPositions} puesto(s). Candidatos: ${tiedCandidates.join(', ')}.`;
        const tiebreakerElectionData = {
          name: tiebreakerElectionName(election.name),
          description: desc,
          positionsToElect: tiebreakerPositions,
          status: 'Prevista' as const,
          candidates: tiedCandidates,
          sessionId: session.id!,
        };
        if (session.id) onAddElection(session.id, tiebreakerElectionData);
        onBack();
    };

    if (voterView) {
        return (
            <div className="space-y-4">
                <div data-reveal><NavigationButton onClick={onBack} variant="back">Volver a la sesión</NavigationButton></div>
                <h2 data-reveal className="px-1 text-3xl font-extrabold leading-tight text-cyan-900">Resultados: {election.name}</h2>
                {votesLoading && <p className="px-1 text-sm text-slate-500">Actualizando resultados…</p>}
                <div data-reveal className="card-surface p-5 flex items-baseline gap-2">
                    <span className="font-display text-5xl font-extrabold text-cyan-900">{papeletasEmitidas}</span>
                    <span className="text-2xl font-bold text-slate-400">/{totalPapeletas}</span>
                    <span className="ml-1 text-sm font-semibold text-slate-500">papeletas emitidas</span>
                </div>
                <div data-reveal className="card-surface p-5 space-y-2">
                    {electedEntries.length > 0 || tiedCandidates.length > 0 ? (
                      <>
                        {electedEntries.length > 0 && (
                          <p className="text-slate-800"><span className="font-bold text-cyan-900">Los primeros {election.positionsToElect}:</span> {electedText}{tiedCandidates.length === 0 ? '.' : ''}</p>
                        )}
                        {tiedCandidates.length > 0 && (
                          <p className="text-slate-800 font-bold">Empate para los {tiebreakerPositions} puesto(s) restantes entre {tiedCandidates.join(', ')} con {getVoteText(tiedVoteCount)}.</p>
                        )}
                      </>
                    ) : (
                        <p className="text-slate-500">Sin votos emitidos.</p>
                    )}
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-4">
            <div data-reveal><NavigationButton onClick={onBack} variant="back">Volver a gestión</NavigationButton></div>
            <h2 data-reveal className="px-1 text-3xl font-extrabold leading-tight text-cyan-900">Resultados: {election.name}</h2>
            {votesLoading && <p className="px-1 text-sm text-slate-500">Actualizando resultados…</p>}
            <div data-reveal className="card-surface p-5 flex items-baseline gap-2">
                <span className="font-display text-5xl font-extrabold text-cyan-900">{papeletasEmitidas}</span>
                <span className="text-2xl font-bold text-slate-400">/{totalPapeletas}</span>
                <span className="ml-1 text-sm font-semibold text-slate-500">papeletas emitidas</span>
            </div>
            {tiedCandidates.length > 0 && onAddElection && !tiebreakerElection && (
                <button data-reveal onClick={createTiebreaker} className="btn-soft w-full !bg-amber-400 !text-cyan-950 hover:!bg-amber-300">Crear votación de desempate</button>
            )}
            <div ref={barsRef} className="space-y-3">
                {sortedResults.map(([name, count], index) => (
                    <div key={name} data-reveal className="card-surface !rounded-[1.4rem] p-4">
                        <div className="flex items-center justify-between gap-3 text-slate-800">
                            <span className="flex min-w-0 items-center gap-3 font-bold"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-cyan-900 text-sm text-gold">{index + 1}</span><span className="truncate">{name}</span></span>
                            <span className="shrink-0 font-bold text-cyan-700">{getVoteText(count)}</span>
                        </div>
                        <div className="mt-3 h-2.5 overflow-hidden rounded-full bg-cyan-900/10">
                            <div data-bar className="h-full origin-left rounded-full bg-gradient-to-r from-cyan-500 to-gold" style={{ transform: `scaleX(${maxVotes > 0 ? count / maxVotes : 0})` }} />
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}

function SuperAdminPanel({ admins, onAddAdmin, onDeleteAdmin, onBack }: SuperAdminPanelProps) {
    const [username, setUsername] = useState<string>('');
    const [password, setPassword] = useState<string>('');
    const [name, setName] = useState<string>('');
    const [deleteTarget, setDeleteTarget] = useState<{ adminId: string; adminName: string } | null>(null);
    const handleSubmit = (e: React.FormEvent) => { e.preventDefault(); if (!username || !password || !name) { alert('Por favor, completa todos los campos.'); return; } onAddAdmin(username, password, name); setUsername(''); setPassword(''); setName(''); };
    const managerAdmins = Object.entries(admins).filter(([, details]: [string, Admin]) => details.role === 'manager');
    return ( <div className="card-surface p-5 sm:p-6 w-full"> <NavigationButton onClick={onBack} variant="back" className="mb-4">Volver al panel</NavigationButton> <h2 className="text-2xl font-extrabold text-cyan-900 mb-4">Gestionar administradores</h2> <div className="mb-6 border-t border-slate-200 pt-4"> <h3 className="text-lg font-semibold text-slate-700 mb-2">Crear nuevo administrador</h3> <form onSubmit={handleSubmit} className="space-y-3"> <input type="text" value={name} onChange={e => setName(e.target.value)} className="w-full bg-slate-50 border border-slate-200 p-3 rounded-lg" placeholder="Nombre completo" /> <input type="text" value={username} onChange={e => setUsername(e.target.value)} className="w-full bg-slate-50 border border-slate-200 p-3 rounded-lg" placeholder="Nombre de usuario" /> <input type="password" value={password} onChange={e => setPassword(e.target.value)} className="w-full bg-slate-50 border border-slate-200 p-3 rounded-lg" placeholder="Contraseña" /> <button type="submit" className="w-full btn-primary">Crear administrador</button> </form> </div> <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-4">Lista de administradores</h3> <div className="space-y-2 max-h-60 scroll-list pr-2"> {managerAdmins.map(([adminId, details]) => ( <div key={adminId} className="bg-slate-100 p-3 pr-8 rounded-lg flex justify-between items-center relative"> <button type="button" onClick={() => setDeleteTarget({ adminId, adminName: details.name })} className="absolute top-2 right-2 min-w-[44px] min-h-[44px] p-2 flex items-center justify-center rounded-lg text-red-600 hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2" aria-label="Eliminar administrador" title="Eliminar"><TrashIcon /></button> <div> <p className="font-semibold text-slate-800">{details.name}</p> <p className="text-sm text-slate-500">Usuario: {details.username}</p> </div> </div> ))} </div> {deleteTarget && <ConfirmDeleteModal isOpen={!!deleteTarget} onClose={() => setDeleteTarget(null)} onConfirm={() => { onDeleteAdmin(deleteTarget.adminId, deleteTarget.adminName); setDeleteTarget(null); }} title="Eliminar administrador" message={`¿Eliminar a ${deleteTarget.adminName}? Esta acción no se puede deshacer.`} />} </div> );
}



