import React, { useMemo, useRef } from 'react';
import { gsap, useGSAP, prefersReducedMotion } from '../lib/motion';
import type { VoterSessionViewProps } from '../types';
import { useRealtimeSession, useRealtimeVotes } from '../hooks/useRealtimeData';
import { getElectionsOrdered } from '../utils';
import { NavigationButton, NineStar } from './ui';
import type { Session, Election } from '../types';

export const VoterSessionView: React.FC<VoterSessionViewProps> = ({
  session: initialSession,
  votes: initialVotes,
  onVoteClick,
  onExit,
  onViewResults
}) => {
  // Asegurar que tenemos el sessionId correcto
  const sessionId = initialSession?.id || null;
  
  // Usar useRealtimeSession para obtener la sesión completa en tiempo real (incluye miembros y elecciones)
  const { session: realtimeSession, members, elections: realtimeElections, loading: sessionLoading } = useRealtimeSession(sessionId);
  const { votes: _allRealtimeVotes } = useRealtimeVotes(sessionId);

  // Combinar sesión en tiempo real con la inicial
  const session: Session = useMemo(() => {
    // Si tenemos sesión en tiempo real y la suscripción está activa, usarla completamente
    // Una vez que sessionLoading es false, confiar en los datos en tiempo real
    if (realtimeSession && !sessionLoading) {
      return {
        ...realtimeSession,
        members: members.length > 0 ? members : (initialSession?.members || []),
        // SIEMPRE usar elecciones en tiempo real una vez que la suscripción está activa
        // Incluso si están vacías, para que se actualicen cuando haya cambios
        elections: realtimeElections
      };
    }
    // Si no, usar la sesión inicial mientras carga
    if (!initialSession) return null as any;
    return initialSession;
  }, [realtimeSession, initialSession, members, realtimeElections, sessionLoading]);

  // Obtener elecciones de la sesión combinada
  // Una vez que la suscripción está activa, usar siempre las elecciones en tiempo real
  const elections = useMemo(() => {
    if (!session) return [];
    const source = !sessionLoading && realtimeSession ? realtimeElections : (session.elections || {});
    return getElectionsOrdered(source, session.electionOrder);
  }, [session, realtimeElections, sessionLoading, realtimeSession]);

  // Los votos del votante ya vienen filtrados en initialVotes
  // Usamos allRealtimeVotes solo para calcular el progreso de votación
  const votes = initialVotes;

  const listRef = useRef<HTMLDivElement>(null);
  // Las tarjetas entran escalonadas cuando llegan (o cambian en número) desde tiempo real
  useGSAP(() => {
    if (!listRef.current || prefersReducedMotion()) return;
    gsap.from(listRef.current.querySelectorAll('[data-election]'), {
      y: 30, opacity: 0, stagger: 0.08, duration: 0.8, delay: 0.1, clearProps: 'transform,opacity',
    });
  }, { dependencies: [elections.length], scope: listRef });

  const getStatusLabel = (election: Election) => {
    switch (election.status) {
      case 'Abierta': return <span className="chip chip-open">Votación abierta</span>;
      case 'Cerrada': return <span className="chip chip-closed">Votación cerrada</span>;
      case 'Prevista': return <span className="chip chip-soon">Aún no abierta</span>;
      default: return null;
    }
  };

  if (!session) {
    return (
      <div className="card-surface p-8 text-center">
        <div className="mx-auto mb-3 grid h-12 w-12 place-items-center text-cyan-900"><span className="animate-spin"><NineStar size={44} strokeWidth={3} /></span></div>
        <p className="text-slate-500">Cargando sesión…</p>
      </div>
    );
  }

  const openCount = elections.filter(e => e.status === 'Abierta' && !(e.id && votes[e.id])).length;

  return (
    <div className="space-y-4">
      <div data-reveal className="flex items-start justify-between gap-3 px-1">
        <div className="min-w-0">
          <h2 className="text-3xl font-extrabold leading-tight text-cyan-900">{session.name}</h2>
          <p className="mt-1 text-slate-500">
            {openCount > 0
              ? `Tienes ${openCount} ${openCount === 1 ? 'votación pendiente' : 'votaciones pendientes'}.`
              : 'Selecciona una votación para participar.'}
          </p>
        </div>
        <NavigationButton onClick={onExit} variant="exit" className="shrink-0 text-sm">Salir</NavigationButton>
      </div>
      <div ref={listRef} className="space-y-3">
        {sessionLoading && elections.length === 0 ? (
          <div className="card-surface p-8 text-center">
            <div className="mx-auto mb-2 grid h-9 w-9 place-items-center text-cyan-900"><span className="animate-spin"><NineStar size={32} strokeWidth={3} /></span></div>
            <p className="text-slate-500 text-sm">Cargando elecciones…</p>
          </div>
        ) : elections.length === 0 ? (
          <div className="card-surface p-8 text-center"><p className="text-slate-500">Todavía no hay votaciones. Aparecerán aquí en cuanto se creen.</p></div>
        ) : (
          elections.map(election => {
            const hasVoted = election.id ? votes[election.id] : false;
            const isOpen = election.status === 'Abierta';
            let statusText = 'Pendiente de voto';
            let statusColor = 'text-slate-500';
            if (hasVoted) {
              statusText = 'Ya has votado';
              statusColor = 'text-emerald-700';
            } else if (election.status === 'Cerrada') {
              statusText = 'No has votado';
              statusColor = 'text-rose-700';
            }
            return (
              <article
                key={election.id}
                data-election
                className={`card-surface p-5 ${isOpen && !hasVoted ? 'ring-2 ring-gold/70' : ''} ${!isOpen && !hasVoted ? '!bg-white/50' : ''}`}
              >
                <div className="mb-3 flex items-center justify-between gap-3">
                  {getStatusLabel(election)}
                  {hasVoted && (
                    <span className="inline-flex items-center gap-1 text-sm font-bold text-emerald-700">
                      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                      Votado
                    </span>
                  )}
                </div>
                <h3 className="text-xl font-extrabold leading-snug text-cyan-900">{election.name}</h3>
                <p className={`mt-0.5 text-sm font-medium ${statusColor}`}>{statusText}</p>
                {isOpen && election.id && (
                  <button type="button" onClick={() => onVoteClick(election.id!)} className="btn-primary mt-4 w-full">
                    {hasVoted ? 'Modificar mi voto' : 'Votar ahora'}
                  </button>
                )}
                {election.status === 'Cerrada' && election.id && onViewResults && (
                  <button type="button" onClick={() => onViewResults(election.id!)} className="btn-soft mt-4 w-full">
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
};
