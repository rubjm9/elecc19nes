import { useMemo } from 'react';
import { NavigationButton } from '../components/ui';
import { ResultsSummary } from '../components/admin/ResultsSummary';
import { useSessionData } from '../context/sessionDataContext';
import { getElectionOutcome } from '../utils';
import { buildNameResolver } from '../utils/memberIdentity';

/** Resultado fijado al cerrar la elección. Los votantes no pueden leer ni el censo ni los votos. */
export function VoterResultsPage({ electionId, onBack }: { electionId: string; onBack: () => void }) {
  const { elections, members, votes } = useSessionData();
  const election = elections[electionId];
  const outcome = useMemo(
    () => (election ? getElectionOutcome(election, members, votes) : null),
    [election, members, votes]
  );
  const nameOf = useMemo(() => buildNameResolver(members, election), [members, election]);

  return (
    <div className="bg-white p-6 rounded-lg shadow-xl border border-slate-200 w-full">
      <NavigationButton onClick={onBack} variant="back" className="mb-4">Volver a la sesión</NavigationButton>
      {!election || !outcome ? (
        <p className="text-slate-500">Esta votación ya no existe.</p>
      ) : (
        <>
          <h2 className="text-2xl font-bold text-cyan-700 mb-2">Resultados: {election.name}</h2>
          {!outcome.fromSnapshot ? (
            <p className="text-slate-500">Los resultados estarán disponibles cuando se cierre la votación.</p>
          ) : (
            <ResultsSummary election={election} outcome={outcome} nameOf={nameOf} />
          )}
        </>
      )}
    </div>
  );
}
