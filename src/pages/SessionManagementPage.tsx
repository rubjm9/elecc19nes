import { useEffect, useState } from 'react';
import { ConfirmDeleteModal, Modal, NavigationButton } from '../components/ui';
import { MembersPanel } from '../components/admin/MembersPanel';
import { ElectionsPanel } from '../components/admin/ElectionsPanel';
import { ElectionDetail } from '../components/admin/ElectionDetail';
import type { DetailView } from '../components/admin/ElectionDetail';
import { useSessionData } from '../context/sessionDataContext';
import { useNotify } from '../context/notify';
import { useSessionActions } from '../hooks/useSessionActions';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { downloadMemberList } from '../utils/exportMembers';
import { getVoteCount } from '../utils/participation';
import type { Election, Member, User } from '../types';

type DeleteTarget = { type: 'member'; member: Member } | { type: 'election'; election: Election };

const cancelBtn = 'bg-slate-200 hover:bg-slate-300 font-bold py-2 px-4 rounded-lg';
const primaryBtn = 'bg-cyan-500 hover:bg-cyan-600 text-white font-bold py-2 px-4 rounded-lg';

/** Gestión de una sesión (acreditación + elecciones + detalle). Debe montarse dentro de <SessionDataProvider mode="admin">. */
export function SessionManagementPage({ user, onBack }: { user: User; onBack: () => void }) {
  const { session, members, electionsList, elections, votes, ready, error } = useSessionData();
  const actions = useSessionActions();
  const notify = useNotify();
  const isDesktop = useMediaQuery('(min-width: 768px)');
  const isSuper = user.role === 'superadmin';

  const [activeTab, setActiveTab] = useState<'acreditacion' | 'elecciones'>('acreditacion');
  const [detail, setDetail] = useState<{ electionId: string; view: DetailView } | null>(null);
  const [panelClosing, setPanelClosing] = useState(false);
  const [panelAnimated, setPanelAnimated] = useState(false);
  const [showAddMembers, setShowAddMembers] = useState(false);
  const [newMembersList, setNewMembersList] = useState('');
  const [showCreateElection, setShowCreateElection] = useState(false);
  const [newElection, setNewElection] = useState({ name: '', description: '', positionsToElect: 1 });
  const [closeTarget, setCloseTarget] = useState<Election | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<DeleteTarget | null>(null);

  const detailElection = detail ? elections[detail.electionId] : undefined;
  const panelOpen = Boolean(detailElection);

  // Si la elección del panel desaparece (p. ej. la borra el superadmin) se cierra el panel.
  useEffect(() => {
    if (detail && ready && !elections[detail.electionId]) setDetail(null);
  }, [detail, ready, elections]);

  useEffect(() => {
    if (!detail) {
      setPanelAnimated(false);
      setPanelClosing(false);
      return;
    }
    const t = requestAnimationFrame(() => requestAnimationFrame(() => setPanelAnimated(true)));
    return () => cancelAnimationFrame(t);
  }, [detail]);

  useEffect(() => {
    if (!panelClosing) return;
    const id = setTimeout(() => {
      setDetail(null);
      setPanelClosing(false);
    }, 300);
    return () => clearTimeout(id);
  }, [panelClosing]);

  if (!session) {
    return (
      <div className="bg-white p-6 rounded-lg shadow-xl border border-slate-200 w-full">
        <div className="text-center py-8">
          {error ? (
            <p role="alert" className="text-red-500">No se ha podido cargar la sesión: {error}</p>
          ) : ready ? (
            <p className="text-slate-500">La sesión ya no existe.</p>
          ) : (
            <>
              <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-cyan-500 mx-auto mb-4"></div>
              <p className="text-slate-500">Cargando sesión...</p>
            </>
          )}
          <div className="mt-4"><NavigationButton onClick={onBack} variant="back" className="mx-auto">Volver al panel</NavigationButton></div>
        </div>
      </div>
    );
  }

  const present = members.filter((m) => m.status === 'Presente').length;
  const pendingToClose = closeTarget?.id ? present - getVoteCount(votes, closeTarget.id) : 0;
  const closeDetailPanel = () => setPanelClosing(true);
  const openDetail = (electionId: string, view: DetailView) => { setPanelClosing(false); setDetail({ electionId, view }); };

  const handleExport = () => {
    downloadMemberList(session.name, members).catch((e) => {
      console.error('Error exporting members:', e);
      notify('No se ha podido generar el archivo de Excel.');
    });
  };

  const membersPanel = (
    <MembersPanel
      members={members}
      compact={isDesktop && panelOpen}
      canDelete={isSuper}
      onAccredit={actions.accredit}
      onUnaccredit={actions.unaccredit}
      onDelete={(member) => setDeleteTarget({ type: 'member', member })}
      onAdd={() => setShowAddMembers(true)}
      onDownload={handleExport}
    />
  );
  const electionsPanel = (
    <ElectionsPanel
      elections={electionsList}
      members={members}
      votes={votes}
      selectedId={detail?.electionId ?? null}
      canDelete={isSuper}
      busy={actions.busy}
      onOpen={(id) => actions.changeStatus(id, 'Abierta')}
      onClose={setCloseTarget}
      onManage={(id) => openDetail(id, 'progress')}
      onResults={(id) => openDetail(id, 'results')}
      onDelete={(election) => setDeleteTarget({ type: 'election', election })}
      onAdd={() => setShowCreateElection(true)}
      onReorder={actions.reorder}
    />
  );
  const detailContent = detailElection && detail && (
    <ElectionDetail election={detailElection} view={detail.view} onDone={closeDetailPanel} />
  );

  const tabButton = (tab: 'acreditacion' | 'elecciones', label: string) => (
    <button
      type="button"
      role="tab"
      id={`tab-${tab}`}
      aria-selected={activeTab === tab}
      tabIndex={activeTab === tab ? 0 : -1}
      onClick={() => setActiveTab(tab)}
      className={`py-2 px-4 text-sm font-bold rounded-t-lg focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 ${activeTab === tab ? 'bg-white border-b-0 border border-slate-200' : 'bg-slate-100 border border-slate-200'}`}
    >
      {label}
    </button>
  );

  return (
    <>
      <Modal isOpen={Boolean(closeTarget)} onClose={() => setCloseTarget(null)} title="Confirmar cierre">
        <p className="text-slate-600 mb-4">¿Estás seguro? Una vez cerrada no podrá votar nadie más.</p>
        {pendingToClose > 0 && <p className="font-bold text-orange-600 mb-4">Atención: Todavía {pendingToClose === 1 ? 'falta 1 persona' : `faltan ${pendingToClose} personas`} por votar.</p>}
        <div className="flex justify-end gap-3 mt-4">
          <button type="button" onClick={() => setCloseTarget(null)} className={cancelBtn}>Cancelar</button>
          <button
            type="button"
            onClick={() => { if (closeTarget?.id) actions.changeStatus(closeTarget.id, 'Cerrada'); setCloseTarget(null); }}
            className="bg-red-500 hover:bg-red-600 text-white font-bold py-2 px-4 rounded-lg"
          >
            Cerrar elección
          </button>
        </div>
      </Modal>

      {deleteTarget && isSuper && (
        <ConfirmDeleteModal
          isOpen
          onClose={() => setDeleteTarget(null)}
          onConfirm={() => {
            if (deleteTarget.type === 'member') actions.deleteMember(deleteTarget.member.id);
            else if (deleteTarget.election.id) actions.deleteElection(deleteTarget.election.id);
            setDeleteTarget(null);
          }}
          title={deleteTarget.type === 'member' ? 'Eliminar elector' : 'Eliminar elección'}
          message={`¿Eliminar ${deleteTarget.type === 'member' ? 'al elector' : 'la elección'} "${deleteTarget.type === 'member' ? deleteTarget.member.name : deleteTarget.election.name}"? Esta acción no se puede deshacer.`}
        />
      )}

      <Modal isOpen={showAddMembers} onClose={() => setShowAddMembers(false)} title="Añadir nuevos electores">
        <form
          onSubmit={(e) => { e.preventDefault(); actions.addMembers(newMembersList); setNewMembersList(''); setShowAddMembers(false); }}
          className="space-y-4"
        >
          <textarea value={newMembersList} onChange={(e) => setNewMembersList(e.target.value)} rows={6} className="w-full bg-slate-50 border border-slate-200 p-2 rounded-lg" placeholder="Nombre, email@opcional.com - Una persona por línea"></textarea>
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setShowAddMembers(false)} className={cancelBtn}>Cancelar</button>
            <button type="submit" className={primaryBtn}>Añadir</button>
          </div>
        </form>
      </Modal>

      <Modal isOpen={showCreateElection} onClose={() => setShowCreateElection(false)} title="Crear nueva elección">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            actions.createElection({ ...newElection, positionsToElect: Math.max(1, newElection.positionsToElect || 1) });
            setShowCreateElection(false);
            setNewElection({ name: '', description: '', positionsToElect: 1 });
          }}
          className="space-y-4"
        >
          <input type="text" placeholder="Nombre de la elección" value={newElection.name} onChange={(e) => setNewElection({ ...newElection, name: e.target.value })} className="w-full bg-slate-50 border p-2 rounded-lg" required />
          <textarea placeholder="Descripción / Instrucciones" value={newElection.description} onChange={(e) => setNewElection({ ...newElection, description: e.target.value })} className="w-full bg-slate-50 border p-2 rounded-lg" rows={3}></textarea>
          <input type="number" placeholder="Puestos a elegir" value={newElection.positionsToElect} onChange={(e) => setNewElection({ ...newElection, positionsToElect: parseInt(e.target.value) })} className="w-full bg-slate-50 border p-2 rounded-lg" min="1" required />
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setShowCreateElection(false)} className={cancelBtn}>Cancelar</button>
            <button type="submit" className={primaryBtn}>Crear</button>
          </div>
        </form>
      </Modal>

      <div className="bg-white p-6 rounded-lg shadow-xl border border-slate-200 w-full">
        <NavigationButton onClick={onBack} variant="back" className="mb-4">Volver al panel</NavigationButton>
        <h2 className="text-2xl font-bold text-cyan-700 mb-4">{session.name}</h2>
        {error && <p role="alert" className="text-sm text-red-500 mb-4">Error de sincronización: {error}</p>}

        {isDesktop ? (
          // Escritorio: acreditación | elecciones | detalle (la tercera columna mide 0 mientras no hay panel).
          <div className={`grid mt-4 gap-4 session-grid-columns min-w-0 ${panelOpen || panelClosing ? 'md:grid-cols-[200px_1fr_1fr]' : 'md:grid-cols-[1fr_1fr_0fr]'}`}>
            <div role="tabpanel">{membersPanel}</div>
            <div role="tabpanel" id="panel-elecciones" aria-labelledby="tab-elecciones" className="min-w-0">{electionsPanel}</div>
            <div className="relative min-w-0 overflow-hidden">
              {panelOpen && (
                <div
                  className={`absolute inset-0 z-10 flex flex-col overflow-auto border-l border-slate-200 pl-4 bg-white transition-opacity duration-300 ease-out motion-reduce:duration-0 ${panelClosing ? 'opacity-0' : panelAnimated ? 'opacity-100' : 'opacity-0'}`}
                  aria-hidden={!panelAnimated && !panelClosing}
                >
                  <button type="button" onClick={closeDetailPanel} className="self-end flex items-center gap-2 font-bold text-cyan-600 hover:text-cyan-700 mb-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 rounded">
                    Cerrar panel <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="9 18 15 12 9 6" /></svg>
                  </button>
                  {detailContent}
                </div>
              )}
            </div>
          </div>
        ) : panelOpen ? (
          // Móvil con panel abierto: solo el contenido del panel.
          <div className={`mt-4 transition-all duration-300 ease-out motion-reduce:duration-0 ${panelClosing ? 'opacity-0 translate-x-4' : panelAnimated ? 'opacity-100 translate-x-0' : 'opacity-0 translate-x-4'}`}>
            <button type="button" onClick={closeDetailPanel} className="flex items-center gap-2 font-bold text-cyan-600 hover:text-cyan-700 mb-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2 rounded">
              <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6" /></svg>
              Volver
            </button>
            {detailContent}
          </div>
        ) : (
          <>
            <div role="tablist" className="border-b border-slate-200 mb-4 flex gap-2" aria-label="Secciones de gestión">
              {tabButton('acreditacion', 'Acreditación')}
              {tabButton('elecciones', 'Elecciones')}
            </div>
            <div className="mt-4">
              {activeTab === 'acreditacion' ? (
                <div role="tabpanel" id="panel-acreditacion" aria-labelledby="tab-acreditacion">{membersPanel}</div>
              ) : (
                <div role="tabpanel" id="panel-elecciones" aria-labelledby="tab-elecciones">{electionsPanel}</div>
              )}
            </div>
          </>
        )}
      </div>
    </>
  );
}
