import { useCallback, useEffect, useState } from 'react';
import { ConfirmDeleteModal, NavigationButton } from '../components/ui';
import { TrashIcon } from '../components/icons';
import { callCreateAdmin, callDeleteAdmin, callListAdmins, getRejectionReason } from '../firebase/functions';
import type { AdminSummary } from '../firebase/functions';
import { ERROR_MESSAGES } from '../constants';
import { useNotify } from '../context/notify';

const CREATE_ERRORS: { [reason: string]: string } = {
  ADMIN_EXISTS: 'Ya existe una cuenta con ese email.',
  ADMIN_INVALID: 'Email no válido o contraseña demasiado corta (mínimo 8 caracteres).',
};
const DELETE_ERRORS: { [reason: string]: string } = {
  CANNOT_DELETE_SELF: 'No puedes eliminar tu propia cuenta.',
  NOT_DELETABLE: 'Solo se pueden eliminar administradores (no superadministradores).',
};

/** Gestión de administradores (superadmin). Carga y modifica la lista con las callables, sin estado global. */
export function SuperAdminPage({ currentUid, onBack }: { currentUid: string; onBack: () => void }) {
  const notify = useNotify();
  const [admins, setAdmins] = useState<AdminSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<{ uid: string; adminName: string } | null>(null);

  const reload = useCallback(async () => {
    try {
      const res = await callListAdmins();
      setAdmins(res.data.admins);
    } catch (error) {
      console.error('Error loading admins:', error);
      notify('Error al cargar los administradores');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => { reload(); }, [reload]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!email || !password || !name) { notify('Por favor, completa todos los campos.'); return; }
    if (password.length < 8) { notify('La contraseña debe tener al menos 8 caracteres.'); return; }
    setLoading(true);
    try {
      await callCreateAdmin({ email: email.trim(), password, name: name.trim() });
      setEmail(''); setPassword(''); setName('');
      await reload();
    } catch (error) {
      console.error('Error adding admin:', error);
      notify(CREATE_ERRORS[getRejectionReason(error) ?? ''] ?? ERROR_MESSAGES.ADMIN_CREATION_ERROR);
      setLoading(false);
    }
  };

  const handleDelete = async (uid: string) => {
    setLoading(true);
    try {
      await callDeleteAdmin({ uid });
      setAdmins((prev) => prev.filter((a) => a.uid !== uid));
    } catch (error) {
      console.error('Error deleting admin:', error);
      notify(DELETE_ERRORS[getRejectionReason(error) ?? ''] ?? ERROR_MESSAGES.ADMIN_DELETION_ERROR);
    } finally {
      setLoading(false);
    }
  };

  const sortedAdmins = [...admins].sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
  const inputClass = 'w-full p-3';
  return (
    <div className="card-surface p-5 sm:p-6 w-full" data-reveal>
      <NavigationButton onClick={onBack} variant="back" className="mb-4">Volver al panel</NavigationButton>
      <h2 className="text-3xl font-extrabold text-cyan-900 mb-4">Gestionar administradores</h2>
      <div className="mb-6 rounded-2xl bg-white/60 p-4">
        <h3 className="text-xl font-extrabold text-cyan-900 mb-3">Crear nuevo administrador</h3>
        <form onSubmit={handleSubmit} className="space-y-3">
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} placeholder="Nombre completo" disabled={loading} />
          <input type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} placeholder="Email" disabled={loading} />
          <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} placeholder="Contraseña (mínimo 8 caracteres)" disabled={loading} />
          <button type="submit" disabled={loading} className="btn-primary w-full">Crear administrador</button>
        </form>
      </div>
      <h3 className="text-xl font-extrabold text-cyan-900 mb-3">Lista de administradores</h3>
      <div className="space-y-2 max-h-60 scroll-list pr-2">
        {sortedAdmins.map((admin) => (
          <div key={admin.uid} className="rounded-2xl bg-white/80 shadow-sm p-3 pr-14 flex justify-between items-center relative">
            {admin.role === 'admin' && admin.uid !== currentUid && (
              <button type="button" onClick={() => setDeleteTarget({ uid: admin.uid, adminName: admin.name })} className="absolute top-1/2 -translate-y-1/2 right-2 min-w-11 min-h-11 p-2 flex items-center justify-center rounded-xl text-rose-600 hover:bg-rose-100" aria-label="Eliminar administrador" title="Eliminar"><TrashIcon /></button>
            )}
            <div>
              <p className="font-bold text-cyan-900">{admin.name}{admin.role === 'superadmin' && <span className="chip chip-soon ml-2 !py-0.5 !text-xs">superadmin</span>}</p>
              <p className="text-sm text-slate-500">{admin.email ?? admin.username}</p>
            </div>
          </div>
        ))}
        {sortedAdmins.length === 0 && <p className="text-slate-500 text-center py-4">{loading ? 'Cargando…' : 'No hay administradores.'}</p>}
      </div>
      {deleteTarget && (
        <ConfirmDeleteModal
          isOpen
          onClose={() => setDeleteTarget(null)}
          onConfirm={() => { handleDelete(deleteTarget.uid); setDeleteTarget(null); }}
          title="Eliminar administrador"
          message={`¿Eliminar a ${deleteTarget.adminName}? Esta acción no se puede deshacer.`}
        />
      )}
    </div>
  );
}
