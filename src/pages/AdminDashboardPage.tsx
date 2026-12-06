import { useMemo, useState } from 'react';
import { ConfirmDeleteModal, Modal, NavigationButton } from '../components/ui';
import { PlusIcon, TrashIcon, UsersIcon } from '../components/icons';
import { useRealtimeSessions } from '../hooks/useRealtimeData';
import { useMemberCounts } from '../hooks/useMemberCounts';
import { useNotify } from '../context/notify';
import { FirestoreService } from '../firebase/firestoreService';
import { ERROR_MESSAGES } from '../constants';
import { parseMembersList } from '../utils';
import { adminErrorMessage } from '../utils/rejectionMessages';
import type { User } from '../types';

interface Props {
  user: User;
  onManageSession: (id: string) => void;
  onManageAdmins: () => void;
  onLogout: () => void;
}

/**
 * Panel de administración. Escucha solo las sesiones propias (`createdBy`), o todas si es
 * superadministrador; la suscripción se cancela al salir de esta pantalla.
 */
export function AdminDashboardPage({ user, onManageSession, onManageAdmins, onLogout }: Props) {
  const isSuper = user.role === 'superadmin';
  const notify = useNotify();
  const { sessions, loading, error } = useRealtimeSessions(true, isSuper ? null : user.username);
  const [showCreate, setShowCreate] = useState(false);
  const [creating, setCreating] = useState(false);
  const [sessionName, setSessionName] = useState('');
  const [membersList, setMembersList] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);

  const sorted = useMemo(
    () => Object.values(sessions).sort((a, b) => (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0)),
    [sessions]
  );
  const { counts, refresh } = useMemberCounts(useMemo(() => sorted.map((s) => s.id!).filter(Boolean), [sorted]));

  const createSession = async (e: React.FormEvent) => {
    e.preventDefault();
    if (creating) return;
    const { memberData, duplicates } = parseMembersList(membersList);
    if (duplicates.length > 0) notify(`Estos miembros estaban duplicados y no se han añadido: ${duplicates.join(', ')}`, 'info');
    if (memberData.length === 0) { notify('Añade al menos un miembro.'); return; }
    setCreating(true);
    try {
      // Claves únicas en toda la base de datos (no solo en la sesión), reservadas en el servidor.
      const keys = await FirestoreService.allocateUniqueKeys(memberData.length);
      const sessionId = await FirestoreService.createSession({ name: sessionName.trim(), createdBy: user.username });
      await FirestoreService.createMembers(
        memberData.map((m, i) => ({ name: m.name, email: m.email, key: keys[i], status: 'Invitado' as const, isEligible: true, sessionId }))
      );
      refresh(sessionId);
      setShowCreate(false);
      setSessionName('');
      setMembersList('');
    } catch (err) {
      console.error('Error creating session:', err);
      notify(adminErrorMessage(err, ERROR_MESSAGES.SESSION_CREATION_ERROR));
    } finally {
      setCreating(false);
    }
  };

  const deleteSession = async (id: string) => {
    try {
      await FirestoreService.deleteSession(id);
    } catch (err) {
      console.error('Error deleting session:', err);
      notify(adminErrorMessage(err, 'Error al eliminar la sesión'));
    }
  };

  return (
    <>
      <Modal isOpen={showCreate} onClose={() => !creating && setShowCreate(false)} title="Nueva sesión">
        <form onSubmit={createSession} className="space-y-4">
          <input type="text" placeholder="Nombre de la sesión" value={sessionName} onChange={(e) => setSessionName(e.target.value)} className="w-full p-3" required disabled={creating} />
          <textarea placeholder="Lista de miembros (Nombre, email@opcional.com) Agrega una única persona por línea." value={membersList} onChange={(e) => setMembersList(e.target.value)} className="w-full p-3" rows={5} required disabled={creating}></textarea>
          <div className="flex gap-3">
            <button type="button" onClick={() => setShowCreate(false)} disabled={creating} className="btn-soft flex-1 disabled:opacity-50">Cancelar</button>
            <button type="submit" disabled={creating} className="btn-primary flex-1">{creating ? 'Creando...' : 'Crear'}</button>
          </div>
        </form>
      </Modal>
      {isSuper && deleteTarget && (
        <ConfirmDeleteModal
          isOpen
          onClose={() => setDeleteTarget(null)}
          onConfirm={() => { deleteSession(deleteTarget.id); setDeleteTarget(null); }}
          title="Eliminar sesión"
          message={`¿Eliminar la sesión "${deleteTarget.name}"? Esta acción no se puede deshacer.`}
        />
      )}
      <div className="card-surface p-5 sm:p-6 w-full" data-reveal>
        <div className="flex justify-between items-center gap-3 mb-6">
          <h2 className="text-2xl font-extrabold text-cyan-900">Panel de administración</h2>
          <NavigationButton onClick={onLogout} variant="exit">Cerrar sesión</NavigationButton>
        </div>
        <p className="text-slate-500 mb-6 -mt-4"><strong className="text-cyan-900">¡Bienvenido, {user.name}!</strong> Para crear elecciones primero debes crear una sesión de votaciones, en la cual podrás añadir votantes y elecciones.</p>
        <div className="flex flex-col sm:flex-row gap-4 mb-6">
          <button type="button" onClick={() => setShowCreate(true)} className="btn-primary w-full"><PlusIcon /> Nueva sesión</button>
          {isSuper && <button type="button" onClick={onManageAdmins} className="btn-soft w-full !min-h-14"><UsersIcon /> Gestionar admins</button>}
        </div>
        <h3 className="text-xl font-extrabold text-cyan-900 mb-3">Sesiones de votación</h3>
        {error && <p role="alert" className="text-sm text-rose-700 mb-3">No se han podido cargar las sesiones: {error}</p>}
        <div className="space-y-4 max-h-96 scroll-list">
          {sorted.map((session) => (
            <div key={session.id} className="rounded-2xl bg-white/80 border border-white p-4 shadow-md">
              <div className="flex justify-between items-start gap-3">
                <div className="min-w-0">
                  <h4 className="font-bold text-cyan-900">{session.name}</h4>
                  <p className="text-sm text-slate-500">{session.id && counts[session.id] !== undefined ? `${counts[session.id]} miembros` : '…'}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button type="button" onClick={() => session.id && onManageSession(session.id)} className="btn-soft !min-h-11 text-sm">Gestionar</button>
                  {isSuper && session.id && (
                    <button type="button" onClick={() => setDeleteTarget({ id: session.id!, name: session.name })} className="min-w-11 min-h-11 p-2 flex items-center justify-center rounded-xl text-rose-600 hover:bg-rose-100" aria-label="Eliminar sesión" title="Eliminar"><TrashIcon /></button>
                  )}
                </div>
              </div>
            </div>
          ))}
          {sorted.length === 0 && <p className="text-slate-500 text-center py-4">{loading ? 'Cargando sesiones…' : 'No has creado ninguna sesión.'}</p>}
        </div>
      </div>
    </>
  );
}
