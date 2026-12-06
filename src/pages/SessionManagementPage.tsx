import { useEffect, useState } from 'react';
import { BallotBox, ConfirmDeleteModal, Modal, NavigationButton } from '../components/ui';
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

const cancelBtn = 'btn-soft';
const primaryBtn = 'btn-primary';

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
      <div className="card-surface p-5 sm:p-6 w-full">
        <div className="text-center py-8">
          {error ? (
            <p role="alert" className="text-rose-700">No se ha podido cargar la sesión: {error}</p>
          ) : ready ? (
            <p className="text-slate-500">La sesión ya no existe.</p>
          ) : (
            <>
              <div className="mx-auto mb-3 grid h-12 w-12 place-items-center text-cyan-900"><span className="animate-pulse"><BallotBox size={44} /></span></div>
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
      className={`min-h-11 rounded-xl px-4 text-sm font-bold transition-all ${activeTab === tab ? 'bg-white text-cyan-900 shadow-md' : 'text-slate-600 hover:text-cyan-900'}`}
    >
      {label}
    </button>
  );

  return (
    <>
      <Modal isOpen={Boolean(closeTarget)} onClose={() => setCloseTarget(null)} title="Confirmar cierre">
        <p className="text-slate-600 mb-4">¿Estás seguro? Una vez cerrada no podrá votar nadie más.</p>
        {pendingToClose > 0 && <p className="font-bold text-amber-700 mb-4">Atención: Todavía {pendingToClose === 1 ? 'falta 1 persona' : `faltan ${pendingToClose} personas`} por votar.</p>}
        <div className="flex justify-end gap-3 mt-4">
          <button type="button" onClick={() => setCloseTarget(null)} className={cancelBtn}>Cancelar</button>
          <button
            type="button"
            onClick={() => { if (closeTarget?.id) actions.changeStatus(closeTarget.id, 'Cerrada'); setCloseTarget(null); }}
            className="btn-soft !bg-rose-600 !text-white hover:!bg-rose-700"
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
          <textarea value={newMembersList} onChange={(e) => setNewMembersList(e.target.value)} rows={6} className="w-full p-3" placeholder="Nombre, email@opcional.com - Una persona por línea"></textarea>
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
          <input type="text" placeholder="Nombre de la elección" value={newElection.name} onChange={(e) => setNewElection({ ...newElection, name: e.target.value })} className="w-full p-3" required />
          <textarea placeholder="Descripción / Instrucciones" value={newElection.description} onChange={(e) => setNewElection({ ...newElection, description: e.target.value })} className="w-full p-3" rows={3}></textarea>
          <input type="number" placeholder="Puestos a elegir" value={newElection.positionsToElect} onChange={(e) => setNewElection({ ...newElection, positionsToElect: parseInt(e.target.value) })} className="w-full p-3" min="1" required />
          <div className="flex justify-end gap-3">
            <button type="button" onClick={() => setShowCreateElection(false)} className={cancelBtn}>Cancelar</button>
            <button type="submit" className={primaryBtn}>Crear</button>
          </div>
        </form>
      </Modal>

      <div className="card-surface p-5 sm:p-6 w-full" data-reveal>
        <NavigationButton onClick={onBack} variant="back" className="mb-4">Volver al panel</NavigationButton>
        <h2 className="text-3xl font-extrabold leading-tight text-cyan-900">{session.name}</h2>
        <div className="mt-3 mb-5 flex flex-wrap gap-2" aria-label="Resumen de la sesión">
          <span className="chip chip-open">{present} presentes</span>
          <span className="chip chip-soon">{members.length} miembros</span>
        </div>
        {error && <p role="alert" className="text-sm text-rose-700 mb-4">Error de sincronización: {error}</p>}

        {isDesktop ? (
          // Escritorio: acreditación | elecciones | detalle (la tercera columna mide 0 mientras no hay panel).
          <div className={`grid mt-4 gap-4 session-grid-columns min-w-0 ${panelOpen || panelClosing ? 'md:grid-cols-[200px_1fr_1fr]' : 'md:grid-cols-[1fr_1fr_0fr]'}`}>
            <div role="tabpanel">{membersPanel}</div>
            <div role="tabpanel" id="panel-elecciones" aria-labelledby="tab-elecciones" className="min-w-0">{electionsPanel}</div>
            <div className="relative min-w-0 overflow-hidden">
              {panelOpen && (
                <div
                  className={`absolute inset-0 z-10 flex flex-col overflow-auto rounded-2xl bg-white/70 backdrop-blur-md p-4 border border-white transition-opacity duration-300 ease-out motion-reduce:duration-0 ${panelClosing ? 'opacity-0' : panelAnimated ? 'opacity-100' : 'opacity-0'}`}
                  aria-hidden={!panelAnimated && !panelClosing}
                >
                  <button type="button" onClick={closeDetailPanel} className="btn-soft self-end !min-h-11 !px-4 text-sm mb-4">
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
            <button type="button" onClick={closeDetailPanel} className="btn-soft !min-h-11 !pl-2.5 !pr-4 mb-4">
              <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><polyline points="15 18 9 12 15 6" /></svg>
              Volver
            </button>
            {detailContent}
          </div>
        ) : (
          <>
            <div role="tablist" className="mb-4 grid grid-cols-2 gap-1 rounded-2xl bg-cyan-900/8 p-1" aria-label="Secciones de gestión">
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
