import { useMemo, useRef, useState } from 'react';
import { NavigationButton, Sheet } from '../components/ui';
import { gsap, useGSAP, prefersReducedMotion } from '../lib/motion';
import { ERROR_MESSAGES } from '../constants';
import { useSessionData } from '../context/sessionDataContext';
import { getAllowedCandidateIds } from '../utils/electionAuthority';
import { buildNameResolver } from '../utils/memberIdentity';

interface Props {
  electionId: string;
  /** Voto ya emitido en esta elección (ids de miembro). */
  previousVotes: string[];
  /** Envía la papeleta; devuelve el mensaje de error, o null si se registró. */
  onVote: (electionId: string, selections: string[]) => Promise<string | null>;
  onBack: () => void;
}

/** Papeleta. Las opciones son ids de miembro; los nombres salen del censo fijado en la elección. */
export function BallotPage({ electionId, previousVotes, onVote, onBack }: Props) {
  const { view, votes, elections } = useSessionData();
  const election = elections[electionId];
  const [selections, setSelections] = useState<string[]>(previousVotes);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [openSlot, setOpenSlot] = useState<number | null>(null);
  const progressRef = useRef<HTMLDivElement>(null);

  const candidates = useMemo(() => {
    if (!election) return [];
    const nameOf = buildNameResolver([], election);
    return getAllowedCandidateIds(view, electionId, votes)
      .map((id) => ({ id, name: nameOf(id) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
  }, [election, view, votes, electionId]);

  // La barra de progreso avanza con cada voto elegido (calculado aquí para no romper el orden de hooks)
  const positionsForProgress = election?.positionsToElect ?? 0;
  const candidateIdSet = new Set(candidates.map((c) => c.id));
  const filledCount = Array.from({ length: positionsForProgress }, (_, i) => selections[i]).filter((v) => v && candidateIdSet.has(v)).length;
  useGSAP(() => {
    if (!progressRef.current) return;
    gsap.to(progressRef.current, {
      scaleX: positionsForProgress > 0 ? filledCount / positionsForProgress : 0,
      duration: prefersReducedMotion() ? 0 : 0.6,
      ease: 'expo.out',
    });
  }, { dependencies: [filledCount, positionsForProgress] });

  if (!election) {
    return (
      <div className="space-y-4">
        <NavigationButton onClick={onBack} variant="back">Volver a la sesión</NavigationButton>
        <div className="card-surface p-6"><p className="text-slate-500">Esta votación ya no existe.</p></div>
      </div>
    );
  }

  const isOpen = election.status === 'Abierta';
  const positions = election.positionsToElect;
  const candidateIds = new Set(candidates.map((c) => c.id));
  // Una casilla por puesto; se descarta lo elegido antes si ya no es candidato.
  const slots = Array.from({ length: positions }, (_, i) => (candidateIds.has(selections[i]) ? selections[i] : ''));
  const cannotCompleteBallot = candidates.length < positions;
  const locked = cannotCompleteBallot || !isOpen || submitting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submittingRef.current) return;
    setError('');
    if (!isOpen) { setError(ERROR_MESSAGES.VOTE_ELECTION_NOT_OPEN); return; }
    if (cannotCompleteBallot) { setError('No hay suficientes candidatos elegibles para completar esta votación.'); return; }
    if (slots.some((s) => s === '')) { setError('Debes seleccionar un candidato para cada puesto.'); return; }
    if (new Set(slots).size !== slots.length) { setError('No puedes votar por la misma persona más de una vez.'); return; }
    if (typeof navigator !== 'undefined' && !navigator.onLine) { setError('No hay conexión. Conéctate a internet para emitir el voto.'); return; }
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const failure = await onVote(electionId, slots);
      if (failure) setError(failure);
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const chooseCandidate = (slot: number, id: string) => {
    const next = [...slots];
    next[slot] = id;
    setSelections(next);
    setOpenSlot(null);
    if (!prefersReducedMotion()) {
      requestAnimationFrame(() => {
        gsap.fromTo(`[data-slot="${slot}"]`, { scale: 0.97 }, { scale: 1, duration: 0.7, ease: 'elastic.out(1, 0.45)' });
      });
    }
  };
  const nameById = new Map(candidates.map((c) => [c.id, c.name]));

  return (
    <div className="space-y-4">
      <div data-reveal><NavigationButton onClick={onBack} variant="back">Volver a la sesión</NavigationButton></div>
      <div data-reveal className="px-1">
        <h2 className="text-3xl font-extrabold leading-tight text-cyan-900">{election.name}</h2>
        {election.description && <p className="mt-1.5 text-slate-500">{election.description}</p>}
        <p className="mt-3"><span className="chip chip-soon">Elige a {positions} {positions === 1 ? 'persona' : 'personas'}</span></p>
      </div>
      {!isOpen && (
        <div data-reveal role="alert" className="rounded-2xl border border-rose-200 bg-rose-50 p-4 text-rose-900">
          <p className="font-bold">Esta votación no está abierta</p>
          <p className="text-sm mt-1">Ya no es posible emitir ni modificar el voto.</p>
        </div>
      )}
      {isOpen && cannotCompleteBallot && (
        <div data-reveal role="alert" className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-amber-900">
          <p className="font-bold">No se puede completar la papeleta</p>
          <p className="text-sm mt-1">Hay {candidates.length} candidato(s) elegible(s) y se requieren {positions} puesto(s). Quien ya ha resultado elegido en una votación anterior de esta sesión no puede volver a figurar como candidato.</p>
        </div>
      )}
      {previousVotes.length > 0 && (
        <div data-reveal className="rounded-2xl bg-gold/20 p-4 text-amber-900">
          <p className="font-bold">Ya has votado en esta elección.</p>
          <p className="text-sm">Puedes modificar tu voto hasta que se cierre la votación.</p>
        </div>
      )}
      <form onSubmit={handleSubmit} className="space-y-3">
        {slots.map((value, index) => {
          const chosenName = value ? nameById.get(value) ?? '' : '';
          return (
            <button
              key={index}
              type="button"
              id={`vote-${index}`}
              data-reveal
              data-slot={index}
              disabled={locked}
              onClick={() => setOpenSlot(index)}
              aria-haspopup="dialog"
              aria-label={`Voto ${index + 1}: ${chosenName || 'sin elegir'}`}
              className={`card-surface flex w-full items-center gap-4 !rounded-[1.4rem] p-4 text-left transition-colors disabled:opacity-50 ${chosenName ? '!bg-white' : ''}`}
            >
              <span className={`grid h-12 w-12 shrink-0 place-items-center rounded-2xl font-display text-xl font-extrabold transition-colors ${chosenName ? 'bg-cyan-900 text-gold' : 'bg-cyan-900/8 text-cyan-800'}`}>
                {chosenName ? (
                  <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
                ) : index + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-sm font-semibold text-slate-500">Voto {index + 1}</span>
                <span className={`block truncate text-lg font-bold ${chosenName ? 'text-cyan-900' : 'text-slate-400'}`}>{chosenName || 'Toca para elegir'}</span>
              </span>
              <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-slate-400" aria-hidden="true"><polyline points="9 6 15 12 9 18" /></svg>
            </button>
          );
        })}
        {error && (
          <div role="alert" className="rounded-2xl bg-rose-50 border border-rose-200 p-3">
            <p className="text-rose-700 text-sm text-center font-medium">{error}</p>
          </div>
        )}
        <div data-reveal className="sticky bottom-[max(0.75rem,env(safe-area-inset-bottom))] z-30 pt-2">
          <div className="card-surface !rounded-[1.6rem] p-3 space-y-3">
            <div className="px-1 text-sm font-semibold text-slate-600">{filledCount} de {positions} votos elegidos</div>
            <div className="h-1.5 overflow-hidden rounded-full bg-cyan-900/10">
              <div ref={progressRef} className="h-full origin-left rounded-full bg-gradient-to-r from-cyan-500 to-gold" style={{ transform: 'scaleX(0)' }} />
            </div>
            <button type="submit" disabled={locked} className="btn-primary w-full">
              {submitting ? 'Enviando…' : previousVotes.length > 0 ? 'Modificar papeleta' : 'Emitir mi voto'}
            </button>
          </div>
        </div>
      </form>

      <Sheet isOpen={openSlot !== null} onClose={() => setOpenSlot(null)} title={openSlot !== null ? `Voto ${openSlot + 1}` : ''}>
        <ul role="listbox" aria-label="Candidatos" className="space-y-2">
          {candidates.map((c) => {
            const slot = openSlot ?? 0;
            const takenIdx = slots.findIndex((x, i) => x === c.id && i !== slot);
            const isCurrent = slots[slot] === c.id;
            return (
              <li key={c.id} data-sheet-item>
                <button
                  type="button"
                  role="option"
                  aria-selected={isCurrent}
                  onClick={() => chooseCandidate(slot, c.id)}
                  className={`flex min-h-14 w-full items-center gap-3 rounded-2xl px-4 py-3 text-left font-semibold transition-colors ${isCurrent ? 'bg-cyan-900 text-white' : 'bg-white text-slate-800 hover:bg-cyan-50'}`}
                >
                  <span className="min-w-0 flex-1 truncate">{c.name}</span>
                  {takenIdx >= 0 && !isCurrent && <span className="chip chip-soon shrink-0">En voto {takenIdx + 1}</span>}
                  {isCurrent && <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" className="shrink-0 text-gold" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>}
                </button>
              </li>
            );
          })}
        </ul>
      </Sheet>
    </div>
  );
}
