import { useMemo, useRef } from 'react';
import { CheckCircleIcon, ClockIcon, XCircleIcon } from '../icons';
import { ResultsSummary } from './ResultsSummary';
import { findTiebreakerElection, getElectionOutcome } from '../../utils';
import { buildNameResolver } from '../../utils/memberIdentity';
import { getVoteCount } from '../../utils/participation';
import { useSessionData } from '../../context/sessionDataContext';
import { useSessionActions } from '../../hooks/useSessionActions';
import type { Election } from '../../types';

export type DetailView = 'progress' | 'results';

/** Progreso de una elección abierta o resultados de una cerrada. Lee los datos del contexto (sin listeners propios). */
export function ElectionDetail({ election, view, onDone }: { election: Election; view: DetailView; onDone: () => void }) {
  const { members, votes, elections, ready } = useSessionData();
  const { createTiebreaker } = useSessionActions();
  const inFlight = useRef(false);
  const electionId = election.id ?? '';
  const nameOf = useMemo(() => buildNameResolver(members, election), [members, election]);

  const present = useMemo(() => members.filter((m) => m.status === 'Presente'), [members]);
  const sortedMembers = useMemo(
    () => [...members].sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' })),
    [members]
  );
  const voted = getVoteCount(votes, electionId);

  const outcome = useMemo(
    () => (view === 'results' && ready ? getElectionOutcome(election, members, votes) : null),
    [view, ready, election, members, votes]
  );
  const tiebreakerElection = useMemo(
    () => findTiebreakerElection(election, Object.values(elections)),
    [election, elections]
  );

  const onCreateTiebreaker = async () => {
    if (!outcome || inFlight.current) return;
    inFlight.current = true;
    try {
      const created = await createTiebreaker(election, outcome.tiedCandidates, outcome.tiebreakerPositions, nameOf);
      if (created !== undefined) onDone();
    } finally {
      inFlight.current = false;
    }
  };

  if (view === 'progress') {
    return (
      <>
        <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-4">Progreso: {election.name}</h3>
        <div className="flex justify-between text-sm text-slate-500 mb-1"><span>Participación</span><span>{voted} / {present.length}</span></div>
        <div className="w-full bg-slate-200 rounded-full h-2.5 mb-4">
          <div className="bg-cyan-500 h-2.5 rounded-full transition-[width] duration-300 ease-out motion-reduce:duration-0" style={{ width: `${present.length > 0 ? (voted / present.length) * 100 : 0}%` }} />
        </div>
        <h4 className="font-semibold text-slate-700 mt-4 mb-2">Estado de votantes</h4>
        <div className="space-y-2 flex-1 min-h-0 max-h-96 md:max-h-none overflow-y-auto scroll-list pr-2">
          {sortedMembers.map((member) => {
            const hasVoted = Boolean(votes[member.key]?.[electionId]);
            return (
              <div key={member.id} className="bg-slate-100 p-2 rounded-lg flex items-center justify-between">
                <p>{member.name}</p>
                {hasVoted ? (
                  <span className="flex items-center gap-2 text-sm text-green-600"><CheckCircleIcon /> Votó</span>
                ) : member.status === 'Presente' ? (
                  <span className="flex items-center gap-2 text-sm text-orange-600"><ClockIcon /> Pendiente</span>
                ) : (
                  <span className="flex items-center gap-2 text-sm text-red-600"><XCircleIcon /> No presente</span>
                )}
              </div>
            );
          })}
        </div>
      </>
    );
  }

  if (!outcome) return <p className="text-sm text-slate-500 py-4 text-center">Cargando resultados...</p>;

  const needsManualTiebreaker = election.status === 'Cerrada' && outcome.tiedCandidates.length > 0 && !tiebreakerElection;
  return (
    <>
      <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-4">Resultados: {election.name}</h3>
      <ResultsSummary
        election={election}
        outcome={outcome}
        nameOf={nameOf}
        showTally
        action={
          needsManualTiebreaker ? (
            <div className="my-4">
              <button type="button" onClick={onCreateTiebreaker} className="w-full bg-orange-500 hover:bg-orange-600 text-white font-bold py-2 rounded-lg">Crear votación de desempate</button>
            </div>
          ) : null
        }
      />
    </>
  );
}
