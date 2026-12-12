import type { ReactNode } from 'react';
import { electedSummaryText } from '../../utils/electionResults';
import { getVoteText } from '../../utils';
import type { ElectionOutcome } from '../../utils';
import type { Election } from '../../types';

interface Props {
  election: Election;
  outcome: ElectionOutcome;
  /** id de miembro → nombre para mostrar. */
  nameOf: (id: string) => string;
  /** Recuento por candidato con barras (solo administradores). */
  showTally?: boolean;
  /** Botón para crear el desempate manual, entre el resumen y el recuento. */
  action?: ReactNode;
}

/** Resultado de una elección: papeletas, elegidos, empate y (opcional) recuento. Lo usan admin y votante. */
export function ResultsSummary({ election, outcome, nameOf, showTally = false, action }: Props) {
  const { electedEntries, tiedCandidates, tiebreakerPositions, tiedVoteCount, papeletasEmitidas, totalPapeletas, sortedResults, maxVotes } = outcome;
  const hasOutcome = electedEntries.length > 0 || tiedCandidates.length > 0;
  return (
    <>
      <div data-reveal className="card-surface p-5 mb-3 flex items-baseline gap-2">
        <span className="font-display text-5xl font-extrabold text-cyan-900">{papeletasEmitidas}</span>
        <span className="text-2xl font-bold text-slate-400">/{totalPapeletas}</span>
        <span className="ml-1 text-sm font-semibold text-slate-500">papeletas emitidas</span>
      </div>
      <div data-reveal className="card-surface p-5 mb-3 space-y-2 empty:hidden">
        {hasOutcome ? (
          <>
            {electedEntries.length > 0 && (
              <p className="text-slate-800">
                <span className="font-bold text-cyan-900">Los primeros {election.positionsToElect}:</span> {electedSummaryText(electedEntries, nameOf)}{tiedCandidates.length === 0 ? '.' : ''}
              </p>
            )}
            {tiedCandidates.length > 0 && (
              <p className="text-slate-800 font-bold">
                Empate para los {tiebreakerPositions} puesto(s) restantes entre {tiedCandidates.map(nameOf).join(', ')} con {getVoteText(tiedVoteCount)}.
              </p>
            )}
          </>
        ) : !showTally ? (
          <p className="text-slate-500">Sin votos emitidos.</p>
        ) : null}
      </div>
      {action}
      {showTally && (
        <div className="space-y-3 overflow-y-auto scroll-list pr-2">
          {sortedResults.map(([id, count], index) => (
            <div key={id} className="card-surface !rounded-2xl p-4">
              <div className="flex justify-between items-center gap-3 text-slate-800">
                <span className="flex min-w-0 items-center gap-3 font-bold"><span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-cyan-900 text-sm text-gold">{index + 1}</span><span className="truncate">{nameOf(id)}</span></span>
                <span className="shrink-0 font-bold text-cyan-700">{getVoteText(count)}</span>
              </div>
              <div className="w-full bg-cyan-900/10 rounded-full h-2.5 mt-3 overflow-hidden">
                <div className="bg-gradient-to-r from-cyan-500 to-gold h-2.5 rounded-full transition-[width] duration-300 ease-out motion-reduce:duration-0" style={{ width: maxVotes > 0 ? `${(count / maxVotes) * 100}%` : '0%' }} />
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
