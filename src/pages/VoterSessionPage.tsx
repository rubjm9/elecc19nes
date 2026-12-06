import { NavigationButton } from '../components/ui';
import { useSessionData } from '../context/sessionDataContext';
import type { Election } from '../types';

interface Props {
  /** Votos propios del votante: { electionId: ids votados }. */
  ownVotes: { [electionId: string]: string[] };
  onVote: (electionId: string) => void;
  onResults: (electionId: string) => void;
  onExit: () => void;
}

const STATUS_LABEL: { [status in Election['status']]: { text: string; color: string } } = {
  Abierta: { text: 'Votación abierta', color: 'text-green-600' },
  Cerrada: { text: 'Votación cerrada', color: 'text-red-600' },
  Prevista: { text: 'Aún no abierta', color: 'text-yellow-600' },
};

const card = 'bg-white p-6 rounded-lg shadow-xl border border-slate-200 w-full max-w-md';

/** Lista de votaciones de la sesión del votante (en tiempo real vía SessionDataProvider). */
export function VoterSessionPage({ ownVotes, onVote, onResults, onExit }: Props) {
  const { session, electionsList, ready, error } = useSessionData();

  if (!session) {
    return (
      <div className={card}>
        <div className="text-center py-8">
          {error || ready ? (
            <>
              <p role="alert" className="text-slate-600 mb-4">{error ? 'No se ha podido cargar la sesión.' : 'La sesión ya no existe.'}</p>
              <NavigationButton onClick={onExit} variant="exit" className="mx-auto">Salir</NavigationButton>
            </>
          ) : (
            <>
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-cyan-500 mx-auto mb-4"></div>
              <p className="text-slate-500">Cargando sesión...</p>
            </>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className={card}>
      <div className="flex justify-between items-center">
        <h2 className="text-2xl font-bold text-cyan-700 mb-2">{session.name}</h2>
        <NavigationButton onClick={onExit} variant="exit" className="text-sm">Salir</NavigationButton>
      </div>
      <p className="text-slate-500 mb-6">Selecciona una votación para participar.</p>
      <div className="space-y-3">
        {!ready && electionsList.length === 0 ? (
          <div className="text-center py-8">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-cyan-500 mx-auto mb-2"></div>
            <p className="text-slate-500 text-sm">Cargando elecciones...</p>
          </div>
        ) : electionsList.length === 0 ? (
          <p className="text-slate-500 text-center py-4">No hay elecciones disponibles.</p>
        ) : (
          electionsList.map((election) => {
            const id = election.id;
            if (!id) return null;
            const hasVoted = Boolean(ownVotes[id]);
            const state = hasVoted
              ? { text: 'Ya has votado', color: 'text-green-600' }
              : election.status === 'Cerrada'
                ? { text: 'No has votado', color: 'text-red-600' }
                : { text: 'Pendiente de voto', color: 'text-slate-500' };
            const label = STATUS_LABEL[election.status];
            return (
              <div key={id} className={`p-4 rounded-lg border border-slate-200 ${hasVoted || election.status === 'Cerrada' ? 'bg-slate-100' : 'bg-white'}`}>
                <div className="flex justify-between items-center">
                  <div>
                    <p className="font-bold">{election.name}</p>
                    <p className={`text-sm ${state.color}`}>{state.text}</p>
                  </div>
                  <div className="flex flex-col items-end gap-2">
                    <span className={`text-xs font-semibold ${label.color}`}>{label.text}</span>
                    {election.status === 'Abierta' && (
                      <button type="button" onClick={() => onVote(id)} className="bg-cyan-500 hover:bg-cyan-600 text-white font-bold min-h-[44px] py-2 px-4 rounded-lg text-sm">
                        {hasVoted ? 'Modificar' : 'Votar'}
                      </button>
                    )}
                    {election.status === 'Cerrada' && (
                      <button type="button" onClick={() => onResults(id)} className="bg-slate-500 hover:bg-slate-600 text-white font-bold min-h-[44px] py-2 px-4 rounded-lg text-sm">
                        Ver resultados
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
