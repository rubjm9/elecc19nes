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
        <div className="text-center p-8 bg-white rounded-lg shadow-xl border border-slate-200">
          <div className="animate-spin rounded-full h-16 w-16 border-b-2 border-cyan-500 mx-auto mb-4"></div>
          <h2 className="text-xl font-bold text-slate-800 mb-2">Inicializando aplicación...</h2>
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
        onClick={goHome} 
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

export default function App() {
  return (
    <NotifyProvider>
      <AppContent />
    </NotifyProvider>
  );
}
