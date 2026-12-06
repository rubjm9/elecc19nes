import { useCallback, useState } from 'react';
import { FirestoreService } from '../firebase/firestoreService';
import { ERROR_MESSAGES } from '../constants';
import { parseMembersList } from '../utils';
import { moveWithinPrevista } from '../utils/electionOrdering';
import { tiebreakerElectionName } from '../utils/electionResults';
import { adminErrorMessage } from '../utils/rejectionMessages';
import { useNotify } from '../context/notify';
import { useSessionData } from '../context/sessionDataContext';
import type { Election } from '../types';

/**
 * Acciones de administración sobre la sesión actual. Todas informan del error (toast) y ninguna
 * actualiza estado local: los cambios llegan por las suscripciones del SessionDataProvider.
 */
export function useSessionActions() {
  const { sessionId, members, electionsList } = useSessionData();
  const notify = useNotify();
  const [pending, setPending] = useState(0);

  const run = useCallback(
    async <T,>(task: () => Promise<T>, fallback: string): Promise<T | undefined> => {
      setPending((n) => n + 1);
      try {
        return await task();
      } catch (error) {
        console.error(fallback, error);
        notify(adminErrorMessage(error, fallback));
        return undefined;
      } finally {
        setPending((n) => n - 1);
      }
    },
    [notify]
  );

  const accredit = useCallback(
    (memberId: string) =>
      run(async () => {
        const member = members.find((m) => m.id === memberId);
        if (!member) return;
        // La clave se asigna al crear al miembro; solo se genera si falta (datos antiguos).
        const updates: { status: 'Presente'; key?: string } = { status: 'Presente' };
        if (!member.key) [updates.key] = await FirestoreService.allocateUniqueKeys(1);
        await FirestoreService.updateMember(memberId, updates);
      }, ERROR_MESSAGES.MEMBER_ACCREDITATION_ERROR),
    [members, run]
  );

  const unaccredit = useCallback(
    // La clave no cambia: se puede reacreditar con el mismo código.
    (memberId: string) =>
      run(() => FirestoreService.updateMember(memberId, { status: 'Invitado' }), 'Error al desacreditar al miembro'),
    [run]
  );

  const addMembers = useCallback(
    (membersList: string) =>
      run(async () => {
        const { memberData, duplicates } = parseMembersList(membersList);
        const existing = new Set(members.map((m) => m.name.trim().toLowerCase()));
        const fresh = memberData.filter((m) => {
          if (!existing.has(m.name.toLowerCase())) return true;
          duplicates.push(m.name);
          return false;
        });
        if (duplicates.length > 0) notify(`Estos miembros ya existían y no se han añadido: ${duplicates.join(', ')}`, 'info');
        if (fresh.length === 0) return;
        const keys = await FirestoreService.allocateUniqueKeys(fresh.length);
        await FirestoreService.createMembers(
          fresh.map((m, i) => ({
            name: m.name,
            email: m.email,
            key: keys[i],
            status: 'Invitado' as const,
            isEligible: true,
            sessionId,
          }))
        );
      }, 'Error al agregar miembros'),
    [members, notify, run, sessionId]
  );

  const createElection = useCallback(
    (data: { name: string; description: string; positionsToElect: number }) =>
      run(
        () => FirestoreService.createElection({ ...data, status: 'Prevista', sessionId }),
        ERROR_MESSAGES.ELECTION_CREATION_ERROR
      ),
    [run, sessionId]
  );

  const changeStatus = useCallback(
    (electionId: string, status: 'Abierta' | 'Cerrada') =>
      run<unknown>(
        () =>
          status === 'Abierta'
            ? FirestoreService.openElection(sessionId, electionId)
            : FirestoreService.closeElection(sessionId, electionId),
        ERROR_MESSAGES.ELECTION_STATUS_UPDATE_ERROR
      ),
    [run, sessionId]
  );

  /** Arrastrar una elección Prevista sobre otra Prevista: las abiertas/cerradas no se mueven. */
  const reorder = useCallback(
    (draggedId: string, targetId: string) => {
      const orderedIds = electionsList.map((e) => e.id).filter((id): id is string => Boolean(id));
      const statusById = Object.fromEntries(electionsList.map((e) => [e.id ?? '', e.status]));
      const next = moveWithinPrevista(orderedIds, statusById, draggedId, targetId);
      if (!next) return Promise.resolve(undefined);
      return run(() => FirestoreService.reorderElections(sessionId, next), 'Error al reordenar elecciones');
    },
    [electionsList, run, sessionId]
  );

  const deleteMember = useCallback(
    (memberId: string) => run(() => FirestoreService.deleteMember(memberId), 'Error al eliminar al elector'),
    [run]
  );

  const deleteElection = useCallback(
    (electionId: string) =>
      run(() => FirestoreService.deleteElection(electionId, sessionId), 'Error al eliminar la elección'),
    [run, sessionId]
  );

  /**
   * Desempate manual para elecciones cerradas antiguas que no tienen ronda enlazada. Las nuevas
   * las crea el servidor al cerrar, de forma idempotente.
   */
  const createTiebreaker = useCallback(
    (election: Election, tiedIds: string[], positions: number, nameOf: (id: string) => string) =>
      run(
        () =>
          FirestoreService.createElection({
            name: tiebreakerElectionName(election.name),
            description: `Votación de desempate para ${positions} puesto(s). Candidatos: ${tiedIds.map(nameOf).join(', ')}.`,
            positionsToElect: positions,
            status: 'Prevista',
            candidates: tiedIds,
            parentElectionId: election.id,
            sessionId,
          }),
        ERROR_MESSAGES.ELECTION_CREATION_ERROR
      ),
    [run, sessionId]
  );

  return {
    busy: pending > 0,
    accredit,
    unaccredit,
    addMembers,
    createElection,
    changeStatus,
    reorder,
    deleteMember,
    deleteElection,
    createTiebreaker,
  };
}
