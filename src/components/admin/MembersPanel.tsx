import { useMemo, useState } from 'react';
import { DoorIcon, DownloadIcon, PlusIcon, TrashIcon } from '../icons';
import type { Member } from '../../types';

interface Props {
  members: Member[];
  /** Columna estrecha (mientras hay un panel de detalle abierto en escritorio). */
  compact?: boolean;
  /** Solo el superadministrador puede eliminar electores. */
  canDelete: boolean;
  onAccredit: (memberId: string) => void;
  onUnaccredit: (memberId: string) => void;
  onDelete: (member: Member) => void;
  onAdd: () => void;
  onDownload: () => void;
}

const byName = (a: Member, b: Member) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' });

/** Acreditación: buscador, lista de electores y acciones. Un único componente para móvil y escritorio. */
export function MembersPanel({ members, compact = false, canDelete, onAccredit, onUnaccredit, onDelete, onAdd, onDownload }: Props) {
  const [filter, setFilter] = useState('');
  const filtered = useMemo(
    () => members.filter((m) => m.name.toLowerCase().includes(filter.toLowerCase())).sort(byName),
    [members, filter]
  );
  const iconBtn = compact ? 'min-w-[36px] min-h-[36px] p-1 rounded' : 'min-w-[44px] min-h-[44px] p-2 rounded-lg';

  return (
    <div className={`flex flex-col min-h-0 min-w-0 ${compact ? 'overflow-hidden' : ''}`}>
      <h3 className={`text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 truncate ${compact ? 'mb-2' : 'mb-4'}`}>Acreditación</h3>
      <input
        type="text"
        placeholder={compact ? 'Buscar...' : 'Buscar miembro...'}
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        className={`w-full bg-slate-50 border border-slate-200 p-2 rounded-lg ${compact ? 'mb-2 text-sm' : 'mb-4'}`}
      />
      <div className={`space-y-2 flex-1 scroll-list ${compact ? 'min-h-0 overflow-y-auto pr-1' : 'min-h-[12rem] md:min-h-[20rem] max-h-96 pr-2 mb-4'}`}>
        {filtered.map((member) => (
          <div key={member.id} className={`bg-slate-100 p-2 rounded-lg flex items-center justify-between shrink-0 ${compact ? 'gap-1' : 'gap-2'}`}>
            <div className="min-w-0 flex-1">
              <p className={`font-semibold ${compact ? 'text-sm truncate' : ''}`}>{member.name}</p>
              <p className={`${compact ? 'text-xs' : 'text-sm'} ${member.status === 'Presente' ? 'text-green-600' : 'text-slate-500'}`}>
                {member.status === 'Invitado' ? 'Ausente' : member.status}
              </p>
            </div>
            <div className={`flex items-center shrink-0 ${compact ? 'gap-1' : 'gap-2'}`}>
              {member.status === 'Invitado' ? (
                <button
                  type="button"
                  onClick={() => onAccredit(member.id)}
                  className={`bg-green-500 hover:bg-green-600 text-white font-bold ${compact ? 'text-xs py-1 px-2 rounded' : 'text-sm min-h-[44px] py-2 px-4 rounded-lg'}`}
                >
                  Acreditar
                </button>
              ) : (
                <div className={`flex items-center ${compact ? 'gap-1' : 'gap-2'}`}>
                  <span className={`font-mono bg-slate-200 rounded ${compact ? 'px-1 py-0.5 text-xs truncate max-w-[4rem]' : 'px-2 py-1 text-sm'}`} title={member.key}>
                    {member.key}
                  </span>
                  <button
                    type="button"
                    onClick={() => onUnaccredit(member.id)}
                    className={`${iconBtn} flex items-center justify-center text-slate-600 hover:bg-slate-100 hover:text-slate-800 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2`}
                    title="Desacreditar"
                    aria-label="Desacreditar"
                  >
                    <DoorIcon />
                  </button>
                </div>
              )}
              {canDelete && (
                <button
                  type="button"
                  onClick={(e) => { e.stopPropagation(); onDelete(member); }}
                  className={`${iconBtn} flex items-center justify-center text-red-600 hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2`}
                  aria-label="Eliminar elector"
                  title="Eliminar"
                >
                  <TrashIcon />
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      <div className={`flex flex-shrink-0 ${compact ? 'gap-2 mt-2' : 'justify-between items-center gap-4'}`}>
        <button
          type="button"
          onClick={onAdd}
          aria-label="Añadir electores"
          className={`flex items-center justify-center gap-2 bg-cyan-500 hover:bg-cyan-600 text-white font-bold rounded-lg ${compact ? 'flex-1 gap-1 py-1.5 px-2 text-sm' : 'py-2 px-4 shadow'}`}
        >
          <PlusIcon /> {!compact && 'Añadir'}
        </button>
        <button
          type="button"
          onClick={onDownload}
          aria-label="Descargar lista"
          className={`flex items-center justify-center gap-2 bg-slate-500 hover:bg-slate-600 text-white font-bold rounded-lg ${compact ? 'flex-1 gap-1 py-1.5 px-2 text-sm' : 'py-2 px-4 shadow'}`}
        >
          <DownloadIcon /> {!compact && 'Descargar lista'}
        </button>
      </div>
    </div>
  );
}
