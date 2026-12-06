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
      <div className="flex gap-4 text-center border-b border-slate-200 pb-4 mb-4">
        <div className="flex-1">
          <div className="text-2xl font-bold text-slate-700">{papeletasEmitidas}<span className="text-lg text-slate-400">/{totalPapeletas}</span></div>
          <div className="text-sm text-slate-500">Papeletas emitidas</div>
        </div>
      </div>
      <div className="mt-4 mb-4 space-y-2">
        {hasOutcome ? (
          <>
            {electedEntries.length > 0 && (
              <p className="text-slate-800">
                <span className="font-semibold">Los primeros {election.positionsToElect}:</span> {electedSummaryText(electedEntries, nameOf)}{tiedCandidates.length === 0 ? '.' : ''}
              </p>
            )}
            {tiedCandidates.length > 0 && (
              <p className="text-slate-800 font-semibold">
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
            <div key={id} className="bg-slate-50 p-3 rounded-lg border border-slate-200">
              <div className="flex justify-between items-center text-slate-800">
                <span className="font-semibold">{index + 1}. {nameOf(id)}</span>
                <span className="font-bold text-cyan-600">{getVoteText(count)}</span>
              </div>
              <div className="w-full bg-slate-200 rounded-full h-2.5 mt-2">
                <div className="bg-cyan-500 h-2.5 rounded-full transition-[width] duration-300 ease-out motion-reduce:duration-0" style={{ width: maxVotes > 0 ? `${(count / maxVotes) * 100}%` : '0%' }} />
              </div>
            </div>
          ))}
        </div>
      )}
    </>
  );
}
