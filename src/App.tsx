import { useState } from 'react';
import { NotifyProvider } from './context/NotifyProvider';
import { SessionDataProvider } from './context/SessionDataProvider';
import { useAuthFlow } from './hooks/useAuthFlow';
import { HomePage } from './pages/HomePage';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { SuperAdminPage } from './pages/SuperAdminPage';
import { SessionManagementPage } from './pages/SessionManagementPage';
import { VoterSessionPage } from './pages/VoterSessionPage';
import { BallotPage } from './pages/BallotPage';
import { VoteSuccessPage } from './pages/VoteSuccessPage';
import { VoterResultsPage } from './pages/VoterResultsPage';
import { AppShell } from './components/AppShell';
import { BallotBox } from './components/ui';

type Page =
  | 'home'
  | 'adminLogin'
  | 'adminDashboard'
  | 'superAdminPanel'
  | 'sessionManagement'
  | 'voterSession'
  | 'ballot'
  | 'voteSuccess'
  | 'voterResults';

/** Controlador de rutas: decide qué pantalla se ve; los datos y las acciones viven en pages/, hooks/ y context/. */
function AppContent() {
  const auth = useAuthFlow();
  const { user, voter, ownVotes } = auth;
  const [page, setPage] = useState<Page>('home');
  const [adminSessionId, setAdminSessionId] = useState<string | null>(null);
  const [electionId, setElectionId] = useState<string | null>(null);

  const goHome = () => setPage('home');
  const logout = () => { auth.logout(); setAdminSessionId(null); setElectionId(null); setPage('home'); };

  const handleVoterLogin = async (key: string) => { if (await auth.loginVoter(key)) setPage('voterSession'); };
  const handleAdminLogin = async (email: string, password: string) => { if (await auth.loginAdmin(email, password)) setPage('adminDashboard'); };
  const backToVoterSession = () => { setElectionId(null); setPage('voterSession'); };

  const home = <HomePage onLogin={handleVoterLogin} onAdminClick={() => setPage('adminLogin')} error={auth.error} loading={auth.loading} />;

  const renderPage = () => {
    // Mostrar pantalla de carga durante la inicialización
    if (auth.initializing) {
      return (
        <div className="card-surface p-8 text-center">
          <div className="mx-auto mb-4 grid h-16 w-16 place-items-center text-cyan-900"><span className="animate-pulse"><BallotBox size={60} /></span></div>
          <h2 className="text-xl font-extrabold text-cyan-900 mb-1">Preparando la sala</h2>
          <p className="text-slate-500">Conectando con Firebase</p>
        </div>
      );
    }

    switch (page) {
      case 'adminLogin':
        return <AdminLoginPage onLogin={handleAdminLogin} onBack={goHome} error={auth.error} loading={auth.loading} />;
      case 'adminDashboard':
        if (!user) return home;
        return (
          <AdminDashboardPage
            user={user}
            onManageSession={(id) => { setAdminSessionId(id); setPage('sessionManagement'); }}
            onManageAdmins={() => setPage('superAdminPanel')}
            onLogout={logout}
          />
        );
      case 'superAdminPanel':
        if (!user || user.role !== 'superadmin') return home;
        return <SuperAdminPage currentUid={user.uid} onBack={() => setPage('adminDashboard')} />;
      case 'sessionManagement':
        if (!user || !adminSessionId) return home;
        return (
          <SessionDataProvider key={adminSessionId} sessionId={adminSessionId} mode="admin">
            <SessionManagementPage user={user} onBack={() => setPage('adminDashboard')} />
          </SessionDataProvider>
        );
      case 'voterSession':
      case 'ballot':
      case 'voteSuccess':
      case 'voterResults': {
        if (!voter) return home;
        const open = (view: Page, id: string) => { setElectionId(id); setPage(view); };
        return (
          // Una sola suscripción para toda la sesión del votante, aunque cambie de pantalla; con `key`, otra
          // persona en el mismo navegador nunca hereda el estado del votante anterior.
          <SessionDataProvider key={voter.voterKey} sessionId={voter.sessionId} mode="voter" voterKey={voter.voterKey} ownVotes={ownVotes}>
            {page === 'voterSession' && (
              <VoterSessionPage ownVotes={ownVotes} onVote={(id) => open('ballot', id)} onResults={(id) => open('voterResults', id)} onExit={logout} />
            )}
            {page === 'ballot' && electionId && (
              <BallotPage
                electionId={electionId}
                previousVotes={ownVotes[electionId] ?? []}
                onVote={async (id, selections) => {
                  const failure = await auth.castVote(id, selections);
                  if (!failure) setPage('voteSuccess');
                  return failure;
                }}
                onBack={backToVoterSession}
              />
            )}
            {page === 'voteSuccess' && <VoteSuccessPage onBackToSession={backToVoterSession} onExit={logout} />}
            {page === 'voterResults' && electionId && <VoterResultsPage electionId={electionId} onBack={backToVoterSession} />}
          </SessionDataProvider>
        );
      }
      default:
        return home;
    }
  };

  return (
    <AppShell page={page} onHome={goHome} ready={!auth.initializing}>
      {renderPage()}
    </AppShell>
  );
}

export default function App() {
  return (
    <NotifyProvider>
      <AppContent />
    </NotifyProvider>
  );
}
