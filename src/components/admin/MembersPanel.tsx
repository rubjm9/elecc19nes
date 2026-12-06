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
  const iconBtn = compact ? 'min-w-9 min-h-9 p-1 rounded-lg' : 'min-w-11 min-h-11 p-2 rounded-xl';

  return (
    <div className={`flex flex-col min-h-0 min-w-0 ${compact ? 'overflow-hidden' : ''}`}>
      <h3 className={`text-xl font-extrabold text-cyan-900 truncate ${compact ? 'mb-2' : 'mb-3'}`}>Acreditación</h3>
      <input
        type="text"
        placeholder={compact ? 'Buscar...' : 'Buscar miembro...'}
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        className={`w-full px-4 ${compact ? 'mb-2' : 'mb-4'}`}
      />
      <div className={`space-y-2 flex-1 scroll-list ${compact ? 'min-h-0 overflow-y-auto pr-1' : 'min-h-[12rem] md:min-h-[20rem] max-h-96 pr-2 mb-4'}`}>
        {filtered.map((member) => (
          <div key={member.id} className={`rounded-2xl bg-white/80 shadow-sm flex items-center justify-between shrink-0 ${compact ? 'gap-1 p-2' : 'gap-2 px-3 py-2.5'}`}>
            <div className="min-w-0 flex-1">
              <p className={`font-bold text-cyan-900 ${compact ? 'text-sm truncate' : ''}`}>{member.name}</p>
              <p className={`${compact ? 'text-xs' : 'text-sm'} ${member.status === 'Presente' ? 'text-emerald-700 font-semibold' : 'text-slate-500'}`}>
                {member.status === 'Invitado' ? 'Ausente' : member.status}
              </p>
            </div>
            <div className={`flex items-center shrink-0 ${compact ? 'gap-1' : 'gap-2'}`}>
              {member.status === 'Invitado' ? (
                <button
                  type="button"
                  onClick={() => onAccredit(member.id)}
                  className={`btn-primary ${compact ? '!min-h-9 !px-2.5 !py-1 text-xs !rounded-lg' : '!min-h-11 !px-4 !py-2 text-sm !rounded-xl'}`}
                >
                  Acreditar
                </button>
              ) : (
                <div className={`flex items-center ${compact ? 'gap-1' : 'gap-2'}`}>
                  <span className={`font-mono font-bold tracking-wider bg-gold/25 text-amber-900 ${compact ? 'rounded-md px-1.5 py-0.5 text-xs truncate max-w-[4rem]' : 'rounded-lg px-2.5 py-1 text-sm'}`} title={member.key}>
                    {member.key}
                  </span>
                  <button
                    type="button"
                    onClick={() => onUnaccredit(member.id)}
                    className={`${iconBtn} flex items-center justify-center text-slate-600 hover:bg-cyan-900/8 hover:text-cyan-900`}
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
                  className={`${iconBtn} flex items-center justify-center text-rose-600 hover:bg-rose-100`}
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
          className={`btn-primary ${compact ? 'flex-1 !min-h-10 !px-2 text-sm' : ''}`}
        >
          <PlusIcon /> {!compact && 'Añadir'}
        </button>
        <button
          type="button"
          onClick={onDownload}
          aria-label="Descargar lista"
          className={`btn-soft ${compact ? 'flex-1 !min-h-10 !px-2 text-sm' : ''}`}
        >
          <DownloadIcon /> {!compact && 'Descargar lista'}
        </button>
      </div>
    </div>
  );
}
