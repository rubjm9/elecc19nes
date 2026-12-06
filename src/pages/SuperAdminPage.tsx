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
  const inputClass = 'w-full bg-slate-50 border border-slate-200 p-3 rounded-lg';
  return (
    <div className="bg-white p-6 rounded-lg shadow-xl border border-slate-200 w-full">
      <NavigationButton onClick={onBack} variant="back" className="mb-4">Volver al panel</NavigationButton>
      <h2 className="text-2xl font-bold text-cyan-700 mb-4">Gestionar administradores</h2>
      <div className="mb-6 border-t border-slate-200 pt-4">
        <h3 className="text-lg font-semibold text-slate-700 mb-2">Crear nuevo administrador</h3>
        <form onSubmit={handleSubmit} className="space-y-3">
          <input type="text" value={name} onChange={(e) => setName(e.target.value)} className={inputClass} placeholder="Nombre completo" disabled={loading} />
          <input type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} className={inputClass} placeholder="Email" disabled={loading} />
          <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} className={inputClass} placeholder="Contraseña (mínimo 8 caracteres)" disabled={loading} />
          <button type="submit" disabled={loading} className="w-full bg-cyan-500 hover:bg-cyan-600 text-white font-bold py-2 rounded-lg shadow disabled:opacity-50">Crear administrador</button>
        </form>
      </div>
      <h3 className="text-lg font-semibold text-slate-700 border-b border-slate-200 pb-2 mb-4">Lista de administradores</h3>
      <div className="space-y-2 max-h-60 scroll-list pr-2">
        {sortedAdmins.map((admin) => (
          <div key={admin.uid} className="bg-slate-100 p-3 pr-8 rounded-lg flex justify-between items-center relative">
            {admin.role === 'admin' && admin.uid !== currentUid && (
              <button type="button" onClick={() => setDeleteTarget({ uid: admin.uid, adminName: admin.name })} className="absolute top-2 right-2 min-w-[44px] min-h-[44px] p-2 flex items-center justify-center rounded-lg text-red-600 hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2" aria-label="Eliminar administrador" title="Eliminar"><TrashIcon /></button>
            )}
            <div>
              <p className="font-semibold text-slate-800">{admin.name}{admin.role === 'superadmin' && <span className="ml-2 text-xs font-semibold text-slate-500">superadmin</span>}</p>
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
