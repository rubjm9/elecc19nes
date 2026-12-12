import { useState } from 'react';
import { PlusIcon, TrashIcon } from '../icons';
import { getVoteCount } from '../../utils/participation';
import type { Election, Member, VotesMap } from '../../types';

interface Props {
  elections: Election[];
  members: Member[];
  votes: VotesMap;
  /** Elección cuyo detalle está abierto. */
  selectedId: string | null;
  canDelete: boolean;
  busy: boolean;
  onOpen: (electionId: string) => void;
  onClose: (election: Election) => void;
  onManage: (electionId: string) => void;
  onResults: (electionId: string) => void;
  onDelete: (election: Election) => void;
  onAdd: () => void;
  /** Mueve una elección Prevista sobre otra Prevista (el servidor rechaza mover las ya abiertas o cerradas). */
  onReorder: (draggedId: string, targetId: string) => void;
}

const STATUS_STYLES = {
  Abierta: 'chip chip-open',
  Cerrada: 'chip chip-closed',
  Prevista: 'chip chip-soon',
} as const;

const actionBtn = '!min-h-11 !px-4 !py-2 text-sm disabled:opacity-50';

export function ElectionsPanel({ elections, members, votes, selectedId, canDelete, busy, onOpen, onClose, onManage, onResults, onDelete, onAdd, onReorder }: Props) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const present = members.filter((m) => m.status === 'Presente').length;

  return (
    <div className="min-w-0">
      <h3 className="text-xl font-extrabold text-cyan-900 mb-3">Elecciones</h3>
      <div className="space-y-3">
        {elections.map((election) => {
          const id = election.id;
          if (!id) return null;
          const votesCount = getVoteCount(votes, id);
          const progress = present > 0 ? (votesCount / present) * 100 : 0;
          // Solo las 'Prevista' se pueden arrastrar: las abiertas y cerradas conservan su posición.
          const movable = election.status === 'Prevista';
          return (
            <div
              key={id}
              draggable={movable}
              onDragStart={() => movable && setDraggedId(id)}
              onDragOver={(e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'; }}
              onDrop={(e) => {
                e.preventDefault();
                const from = draggedId;
                setDraggedId(null);
                if (from && from !== id) onReorder(from, id);
              }}
              onDragEnd={() => setDraggedId(null)}
              className={`p-4 pr-12 rounded-2xl relative transition-all duration-300 ease-out motion-reduce:duration-0 ${selectedId === id ? 'bg-white ring-2 ring-cyan-500 shadow-md' : 'bg-white/80 shadow-sm'} ${movable ? 'cursor-grab active:cursor-grabbing' : ''} ${draggedId === id ? 'opacity-50' : ''}`}
            >
              {canDelete && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onDelete(election); }}
                  className="absolute top-2 right-2 min-w-11 min-h-11 p-2 flex items-center justify-center rounded-xl text-rose-600 hover:bg-rose-100"
                  aria-label="Eliminar elección"
                  title="Eliminar"
                >
                  <TrashIcon />
                </button>
              )}
              <p className="font-bold text-cyan-900">{election.name}</p>
              {election.status === 'Abierta' && (
                <div className="mt-3">
                  <div className="flex justify-between text-sm text-slate-500 mb-1"><span>Participación</span><span>{votesCount} / {present}</span></div>
                  <div className="w-full bg-cyan-900/10 rounded-full h-2.5 overflow-hidden"><div className="bg-gradient-to-r from-cyan-500 to-gold h-2.5 rounded-full transition-[width] duration-300 ease-out motion-reduce:duration-0" style={{ width: `${progress}%` }} /></div>
                </div>
              )}
              <div className="flex flex-wrap justify-between items-center gap-2 mt-3">
                <span className={STATUS_STYLES[election.status]}>{election.status}</span>
                <div className="flex gap-2">
                  {election.status === 'Prevista' && <button type="button" disabled={busy} onClick={() => onOpen(id)} className={`btn-primary ${actionBtn}`}>Abrir</button>}
                  {election.status === 'Abierta' && <button type="button" onClick={() => onManage(id)} className={`btn-soft ${actionBtn}`}>Gestionar</button>}
                  {election.status === 'Abierta' && <button type="button" disabled={busy} onClick={() => onClose(election)} className={`btn-soft !bg-rose-100 !text-rose-800 hover:!bg-rose-200 ${actionBtn}`}>Cerrar</button>}
                  {election.status === 'Cerrada' && <button type="button" onClick={() => onResults(id)} className={`btn-soft ${actionBtn}`}>Resultados</button>}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <button type="button" onClick={onAdd} className="btn-soft w-full mt-4"><PlusIcon /> Añadir elección</button>
    </div>
  );
}
