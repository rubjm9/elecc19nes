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
    <div className="space-y-4">
      <div data-reveal><NavigationButton onClick={onBack} variant="back">Volver a la sesión</NavigationButton></div>
      {!election || !outcome ? (
        <div className="card-surface p-6"><p className="text-slate-500">Esta votación ya no existe.</p></div>
      ) : (
        <>
          <h2 data-reveal className="px-1 text-3xl font-extrabold leading-tight text-cyan-900">Resultados: {election.name}</h2>
          {!outcome.fromSnapshot ? (
            <div data-reveal className="card-surface p-5"><p className="text-slate-500">Los resultados estarán disponibles cuando se cierre la votación.</p></div>
          ) : (
            <ResultsSummary election={election} outcome={outcome} nameOf={nameOf} />
          )}
        </>
      )}
    </div>
  );
}
