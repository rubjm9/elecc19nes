import { useMemo, useRef, useState } from 'react';
import { NavigationButton } from '../components/ui';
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

  const candidates = useMemo(() => {
    if (!election) return [];
    const nameOf = buildNameResolver([], election);
    return getAllowedCandidateIds(view, electionId, votes)
      .map((id) => ({ id, name: nameOf(id) }))
      .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
  }, [election, view, votes, electionId]);

  if (!election) {
    return (
      <div className="bg-white p-6 rounded-lg shadow-xl border border-slate-200">
        <NavigationButton onClick={onBack} variant="back" className="mb-4">Volver a la sesión</NavigationButton>
        <p className="text-slate-500">Esta votación ya no existe.</p>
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

  return (
    <div className="bg-white p-6 rounded-lg shadow-xl border border-slate-200">
      <NavigationButton onClick={onBack} variant="back" className="mb-4">Volver a la sesión</NavigationButton>
      <h2 className="text-2xl font-bold mb-2 text-cyan-700">{election.name}</h2>
      <p className="text-slate-500 mb-4 italic">{election.description}</p>
      {!isOpen && (
        <div role="alert" className="bg-red-50 border-l-4 border-red-500 text-red-900 p-4 mb-6 rounded-r-lg">
          <p className="font-bold">Esta votación no está abierta</p>
          <p className="text-sm mt-1">Ya no es posible emitir ni modificar el voto.</p>
        </div>
      )}
      {isOpen && cannotCompleteBallot && (
        <div role="alert" className="bg-orange-50 border-l-4 border-orange-500 text-orange-900 p-4 mb-6 rounded-r-lg">
          <p className="font-bold">No se puede completar la papeleta</p>
          <p className="text-sm mt-1">Hay {candidates.length} candidato(s) elegible(s) y se requieren {positions} puesto(s). Quien ya ha resultado elegido en una votación anterior de esta sesión no puede volver a figurar como candidato.</p>
        </div>
      )}
      {previousVotes.length > 0 && (
        <div className="bg-yellow-100 border-l-4 border-yellow-500 text-yellow-700 p-4 mb-6 rounded-r-lg">
          <p className="font-bold">Ya has votado en esta elección.</p>
          <p className="text-sm">Puedes modificar tu voto hasta que se cierre la votación.</p>
        </div>
      )}
      <p className="text-slate-500 mb-6">Debes elegir a {positions} persona(s).</p>
      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {slots.map((value, index) => (
          <div key={index}>
            <label htmlFor={`vote-${index}`} className="block text-sm font-medium text-slate-600 mb-1">Voto {index + 1}</label>
            <select
              id={`vote-${index}`}
              value={value}
              onChange={(e) => {
                const next = [...slots];
                next[index] = e.target.value;
                setSelections(next);
              }}
              disabled={locked}
              className="w-full bg-slate-50 border border-slate-200 rounded-lg p-3 disabled:opacity-50"
            >
              <option value="" disabled>Selecciona una persona...</option>
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
        ))}
        {error && <div role="alert"><p className="text-red-500 mt-4 text-center">{error}</p></div>}
        <button
          type="submit"
          disabled={locked}
          className="mt-4 bg-gradient-to-r from-cyan-500 to-cyan-600 hover:from-cyan-600 hover:to-cyan-700 text-white font-bold py-3 rounded-lg shadow-md disabled:opacity-50 disabled:pointer-events-none"
        >
          {submitting ? 'Enviando...' : previousVotes.length > 0 ? 'Modificar papeleta' : 'Emitir mi voto'}
        </button>
      </form>
    </div>
  );
}
