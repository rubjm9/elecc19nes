import { useRef } from 'react';
import { BallotBox, NavigationButton } from '../components/ui';
import { gsap, useGSAP, prefersReducedMotion } from '../lib/motion';
import { useSessionData } from '../context/sessionDataContext';
import type { Election } from '../types';

interface Props {
  /** Votos propios del votante: { electionId: ids votados }. */
  ownVotes: { [electionId: string]: string[] };
  onVote: (electionId: string) => void;
  onResults: (electionId: string) => void;
  onExit: () => void;
}

const STATUS_CHIP: { [status in Election['status']]: { text: string; className: string } } = {
  Abierta: { text: 'Votación abierta', className: 'chip chip-open' },
  Cerrada: { text: 'Votación cerrada', className: 'chip chip-closed' },
  Prevista: { text: 'Aún no abierta', className: 'chip chip-soon' },
};

/** Lista de votaciones de la sesión del votante (en tiempo real vía SessionDataProvider). */
export function VoterSessionPage({ ownVotes, onVote, onResults, onExit }: Props) {
  const { session, electionsList, ready, error } = useSessionData();
  const listRef = useRef<HTMLDivElement>(null);

  // Las tarjetas entran escalonadas cuando llegan (o cambian en número) desde tiempo real
  useGSAP(() => {
    if (!listRef.current || prefersReducedMotion()) return;
    gsap.from(listRef.current.querySelectorAll('[data-election]'), {
      y: 30, opacity: 0, stagger: 0.08, duration: 0.8, delay: 0.1, clearProps: 'transform,opacity',
    });
  }, { dependencies: [electionsList.length, Boolean(session)], scope: listRef });

  if (!session) {
    return (
      <div className="card-surface p-8 text-center">
        {error || ready ? (
          <>
            <p role="alert" className="text-slate-600 mb-4">{error ? 'No se ha podido cargar la sesión.' : 'La sesión ya no existe.'}</p>
            <NavigationButton onClick={onExit} variant="exit" className="mx-auto">Salir</NavigationButton>
          </>
        ) : (
          <>
            <div className="mx-auto mb-3 grid h-12 w-12 place-items-center text-cyan-900"><span className="animate-pulse"><BallotBox size={44} /></span></div>
            <p className="text-slate-500">Cargando sesión…</p>
          </>
        )}
      </div>
    );
  }

  const pending = electionsList.filter((e) => e.status === 'Abierta' && e.id && !ownVotes[e.id]).length;

  return (
    <div className="space-y-4">
      <div data-reveal className="flex items-start justify-between gap-3 px-1">
        <div className="min-w-0">
          <h2 className="text-3xl font-extrabold leading-tight text-cyan-900">{session.name}</h2>
          <p className="mt-1 text-slate-500">
            {pending > 0
              ? `Tienes ${pending} ${pending === 1 ? 'votación pendiente' : 'votaciones pendientes'}.`
              : 'Selecciona una votación para participar.'}
          </p>
        </div>
        <NavigationButton onClick={onExit} variant="exit" className="shrink-0 text-sm">Salir</NavigationButton>
      </div>
      <div ref={listRef} className="space-y-3">
        {!ready && electionsList.length === 0 ? (
          <div className="card-surface p-8 text-center">
            <div className="mx-auto mb-2 grid h-9 w-9 place-items-center text-cyan-900"><span className="animate-pulse"><BallotBox size={32} /></span></div>
            <p className="text-slate-500 text-sm">Cargando elecciones…</p>
          </div>
        ) : electionsList.length === 0 ? (
          <div className="card-surface p-8 text-center"><p className="text-slate-500">Todavía no hay votaciones. Aparecerán aquí en cuanto se creen.</p></div>
        ) : (
          electionsList.map((election) => {
            const id = election.id;
            if (!id) return null;
            const hasVoted = Boolean(ownVotes[id]);
            const isOpen = election.status === 'Abierta';
            const state = hasVoted
              ? { text: 'Ya has votado', color: 'text-emerald-700' }
              : election.status === 'Cerrada'
                ? { text: 'No has votado', color: 'text-rose-700' }
                : { text: 'Pendiente de voto', color: 'text-slate-500' };
            const chip = STATUS_CHIP[election.status];
            return (
              <article
                key={id}
                data-election
                className={`card-surface p-5 ${isOpen && !hasVoted ? 'ring-2 ring-gold/70' : ''} ${!isOpen && !hasVoted ? '!bg-white/50' : ''}`}
              >
                <div className="mb-3 flex items-center justify-between gap-3">
                  <span className={chip.className}>{chip.text}</span>
                  {hasVoted && (
                    <span className="inline-flex items-center gap-1 text-sm font-bold text-emerald-700">
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                      Votado
                    </span>
                  )}
                </div>
                <h3 className="text-xl font-extrabold leading-snug text-cyan-900">{election.name}</h3>
                <p className={`mt-0.5 text-sm font-medium ${state.color}`}>{state.text}</p>
                {isOpen && (
                  <button type="button" onClick={() => onVote(id)} className="btn-primary mt-4 w-full">
                    {hasVoted ? 'Modificar mi voto' : 'Votar ahora'}
                  </button>
                )}
                {election.status === 'Cerrada' && (
                  <button type="button" onClick={() => onResults(id)} className="btn-soft mt-4 w-full">
                    Ver resultados
                  </button>
                )}
              </article>
            );
          })
        )}
      </div>
    </div>
  );
}
