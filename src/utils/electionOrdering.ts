/** Ordenar elecciones: por electionOrder si existe, sino por createdAt (cronológico). */
export const getElectionsOrdered = <T extends { id?: string; createdAt?: { toMillis?: () => number } }>(
  elections: { [key: string]: T },
  electionOrder?: string[] | null
): T[] => {
  const list = Object.values(elections);
  if (!list.length) return [];
  if (electionOrder && electionOrder.length > 0) {
    const orderSet = new Set(electionOrder);
    const byOrder: T[] = [];
    electionOrder.forEach((id) => {
      if (elections[id]) byOrder.push(elections[id]);
    });
    const rest = list.filter((e) => !orderSet.has(e.id || ''));
    const byCreated = rest.sort((a, b) => {
      const ta = a.createdAt?.toMillis?.() ?? 0;
      const tb = b.createdAt?.toMillis?.() ?? 0;
      return ta - tb;
    });
    return [...byOrder, ...byCreated];
  }
  return list.sort((a, b) => {
    const ta = a.createdAt?.toMillis?.() ?? 0;
    const tb = b.createdAt?.toMillis?.() ?? 0;
    return ta - tb;
  });
};

/**
 * Valida un nuevo orden de elecciones. Debe ser una permutación del orden efectivo actual y las
 * elecciones ya abiertas o cerradas conservan su posición: solo las 'Prevista' se pueden mover
 * (entre los huecos que dejan las demás). Así un resultado ya fijado no cambia de lugar.
 */
export const validateElectionReorder = (
  elections: { [key: string]: { id?: string; status: string; createdAt?: { toMillis?: () => number } } },
  currentOrder: string[] | null | undefined,
  requested: unknown
): 'OK' | 'INVALID_ORDER' | 'ORDER_LOCKED' => {
  if (!Array.isArray(requested) || requested.some((id) => typeof id !== 'string')) return 'INVALID_ORDER';
  const effective = getElectionsOrdered(elections, currentOrder).map((e) => e.id || '');
  if (requested.length !== effective.length || new Set(requested).size !== requested.length) return 'INVALID_ORDER';
  const known = new Set(effective);
  if (requested.some((id) => !known.has(id))) return 'INVALID_ORDER';
  for (let i = 0; i < effective.length; i++) {
    if (elections[effective[i]]?.status !== 'Prevista' && requested[i] !== effective[i]) return 'ORDER_LOCKED';
  }
  return 'OK';
};

/**
 * Nuevo orden al arrastrar `draggedId` sobre `targetId`: solo se mueven las elecciones 'Prevista'
 * entre sus propios huecos; las abiertas y cerradas se quedan donde están (ver validateElectionReorder).
 * Devuelve null si el movimiento no es posible.
 */
export const moveWithinPrevista = (
  orderedIds: string[],
  statusById: { [id: string]: string },
  draggedId: string,
  targetId: string
): string[] | null => {
  if (draggedId === targetId) return null;
  if (statusById[draggedId] !== 'Prevista' || statusById[targetId] !== 'Prevista') return null;
  const slots = orderedIds.map((id, i) => (statusById[id] === 'Prevista' ? i : -1)).filter((i) => i >= 0);
  const pending = slots.map((i) => orderedIds[i]);
  const from = pending.indexOf(draggedId);
  const to = pending.indexOf(targetId);
  if (from === -1 || to === -1) return null;
  pending.splice(from, 1);
  pending.splice(to, 0, draggedId);
  const next = [...orderedIds];
  slots.forEach((slot, i) => {
    next[slot] = pending[i];
  });
  return next;
};
