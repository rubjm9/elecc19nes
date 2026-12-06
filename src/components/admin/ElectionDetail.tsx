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
        <h3 className="text-xl font-extrabold text-cyan-900 mb-3">Progreso: {election.name}</h3>
        <div className="flex justify-between text-sm text-slate-500 mb-1"><span>Participación</span><span>{voted} / {present.length}</span></div>
        <div className="w-full bg-cyan-900/10 rounded-full h-2.5 mb-4 overflow-hidden">
          <div className="bg-gradient-to-r from-cyan-500 to-gold h-2.5 rounded-full transition-[width] duration-300 ease-out motion-reduce:duration-0" style={{ width: `${present.length > 0 ? (voted / present.length) * 100 : 0}%` }} />
        </div>
        <h4 className="font-bold text-cyan-900 mt-5 mb-2">Estado de votantes</h4>
        <div className="space-y-2 flex-1 min-h-0 max-h-96 md:max-h-none overflow-y-auto scroll-list pr-2">
          {sortedMembers.map((member) => {
            const hasVoted = Boolean(votes[member.key]?.[electionId]);
            return (
              <div key={member.id} className="rounded-2xl bg-white/80 px-3 py-2.5 shadow-sm flex items-center justify-between gap-2">
                <p className="min-w-0 truncate font-medium">{member.name}</p>
                {hasVoted ? (
                  <span className="flex items-center gap-2 text-sm font-semibold text-emerald-700 shrink-0"><CheckCircleIcon /> Votó</span>
                ) : member.status === 'Presente' ? (
                  <span className="flex items-center gap-2 text-sm font-semibold text-amber-700 shrink-0"><ClockIcon /> Pendiente</span>
                ) : (
                  <span className="flex items-center gap-2 text-sm font-semibold text-rose-700 shrink-0"><XCircleIcon /> No presente</span>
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
      <h3 className="text-xl font-extrabold text-cyan-900 mb-3">Resultados: {election.name}</h3>
      <ResultsSummary
        election={election}
        outcome={outcome}
        nameOf={nameOf}
        showTally
        action={
          needsManualTiebreaker ? (
            <div className="my-4">
              <button type="button" onClick={onCreateTiebreaker} className="btn-soft w-full !bg-amber-400 !text-cyan-950 hover:!bg-amber-300">Crear votación de desempate</button>
            </div>
          ) : null
        }
      />
    </>
  );
}
