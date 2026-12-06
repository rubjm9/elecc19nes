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
  Abierta: 'bg-green-100 text-green-800',
  Cerrada: 'bg-red-100 text-red-800',
  Prevista: 'bg-yellow-100 text-yellow-800',
} as const;

const actionBtn = 'text-white text-sm font-bold min-h-[44px] py-2 px-4 rounded-lg disabled:opacity-50';

export function ElectionsPanel({ elections, members, votes, selectedId, canDelete, busy, onOpen, onClose, onManage, onResults, onDelete, onAdd, onReorder }: Props) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const present = members.filter((m) => m.status === 'Presente').length;

  return (
    <div className="min-w-0">
      <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-4">Elecciones</h3>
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
              className={`p-3 pr-9 rounded-lg relative transition-colors duration-300 ease-out motion-reduce:duration-0 ${selectedId === id ? 'bg-cyan-50' : 'bg-slate-100'} ${movable ? 'cursor-grab active:cursor-grabbing' : ''} ${draggedId === id ? 'opacity-50' : ''}`}
            >
              {canDelete && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onDelete(election); }}
                  className="absolute top-2 right-2 min-w-[44px] min-h-[44px] p-2 flex items-center justify-center rounded-lg text-red-600 hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2"
                  aria-label="Eliminar elección"
                  title="Eliminar"
                >
                  <TrashIcon />
                </button>
              )}
              <p className="font-bold">{election.name}</p>
              {election.status === 'Abierta' && (
                <div className="mt-2">
                  <div className="flex justify-between text-sm text-slate-500 mb-1"><span>Participación</span><span>{votesCount} / {present}</span></div>
                  <div className="w-full bg-slate-200 rounded-full h-2.5"><div className="bg-cyan-500 h-2.5 rounded-full transition-[width] duration-300 ease-out motion-reduce:duration-0" style={{ width: `${progress}%` }} /></div>
                </div>
              )}
              <div className="flex justify-between items-center mt-2">
                <span className={`text-xs font-semibold px-2 py-1 rounded-full ${STATUS_STYLES[election.status]}`}>{election.status}</span>
                <div className="flex gap-2">
                  {election.status === 'Prevista' && <button type="button" disabled={busy} onClick={() => onOpen(id)} className={`bg-green-500 hover:bg-green-600 ${actionBtn}`}>Abrir</button>}
                  {election.status === 'Abierta' && <button type="button" onClick={() => onManage(id)} className={`bg-slate-500 hover:bg-slate-600 ${actionBtn}`}>Gestionar</button>}
                  {election.status === 'Abierta' && <button type="button" disabled={busy} onClick={() => onClose(election)} className={`bg-red-500 hover:bg-red-600 ${actionBtn}`}>Cerrar</button>}
                  {election.status === 'Cerrada' && <button type="button" onClick={() => onResults(id)} className={`bg-blue-500 hover:bg-blue-600 ${actionBtn}`}>Resultados</button>}
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <button type="button" onClick={onAdd} className="w-full mt-4 flex items-center justify-center gap-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold py-2 rounded-lg"><PlusIcon /> Añadir elección</button>
    </div>
  );
}
