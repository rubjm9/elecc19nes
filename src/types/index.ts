import type { FirestoreMember, FirestoreElection, FirestoreSession, FirestoreVote } from '../firebase/firestoreService';
import type { AdminIdentity } from '../firebase/auth';
import type { AdminSummary } from '../firebase/functions';

// Tipos de la aplicación
export interface Member extends FirestoreMember {}
export interface Election extends FirestoreElection {}
export interface Session extends FirestoreSession {
  members: Member[];
  elections: { [key: string]: Election };
}
export interface Vote extends FirestoreVote {}

// Base de datos
export interface Database {
  admins: AdminSummary[];
  sessions: { [key: string]: Session };
  votes: { [voterKey: string]: { [electionId: string]: string[] } };
}

// Usuario autenticado
export type User = AdminIdentity;

// Props de componentes
export interface ModalProps {
  isOpen: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
}

export interface HomePageProps {
  onLogin: (key: string) => void;
  onAdminClick: () => void;
  error: string;
  loading?: boolean;
}

export interface AdminLoginProps {
  onLogin: (email: string, password: string) => void;
  onBack: () => void;
  error: string;
  loading?: boolean;
}

export interface AdminDashboardProps {
  user: User;
  db: Database;
  onManageSession: (id: string) => void;
  onCreateSession: (sessionName: string, membersList: string) => void;
  onManageAdmins: () => void;
  onLogout: () => void;
}

export interface SessionManagementProps {
  session: Session;
  votes: Database['votes'];
  onAccredit: (sessionId: string, memberId: string) => void;
  onToggleEligibility: (sessionId: string, memberId: string) => void;
  onChangeElectionStatus: (sessionId: string, electionId: string, status: Election['status']) => void;
  onAddElection: (sessionId: string, electionData: Omit<Election, 'id'>) => void;
  onAddMembers: (sessionId: string, membersList: string) => void;
  onBack: () => void;
  onViewResults: (electionId: string) => void;
  onReorderElections?: (sessionId: string, electionIds: string[]) => void;
  isXlsxLoaded: boolean;
}

export interface VoterSessionViewProps {
  session: Session;
  votes: { [electionId: string]: string[] };
  onVoteClick: (electionId: string) => void;
  onExit: () => void;
  onViewResults?: (electionId: string) => void;
}

export interface BallotPageProps {
  session: Session;
  votes: Database['votes'];
  election: Election;
  voterKey: string;
  previousVotes: string[];
  onVote: (voterKey: string, sessionId: string, electionId: string, selections: string[]) => void;
  onBack: () => void;
}

export interface VoteSuccessPageProps {
  onBackToSession: () => void;
  onExit: () => void;
}

export interface ResultsPageProps {
  session: Session;
  election: Election;
  votes: Database['votes'];
  onBack: () => void;
  onAddElection?: (sessionId: string, electionData: Omit<Election, 'id'>) => void;
  voterView?: boolean;
}

export interface SuperAdminPanelProps {
  admins: Database['admins'];
  currentUid: string;
  loading: boolean;
  onAddAdmin: (email: string, password: string, name: string) => Promise<boolean>;
  onDeleteAdmin: (uid: string, adminName: string) => void;
  onBack: () => void;
}
