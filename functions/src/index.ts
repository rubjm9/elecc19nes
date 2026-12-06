/**
 * Backend autoritativo de elecciones: abrir, votar y cerrar se validan y escriben aquí,
 * dentro de transacciones. La identidad viene de Firebase Auth:
 * - votantes: usuario anónimo con claims { role: 'voter', sessionId, memberId, voterKey }
 *   asignados por `redeemVoterKey`;
 * - administradores: email/contraseña con claim role 'admin' | 'superadmin'. Las reglas de negocio viven en `src/utils/electionAuthority.ts`
 * (compartidas con el cliente) para que servidor y papeleta decidan exactamente igual.
 *
 * Sustituye al trigger anterior `enforceSessionElectedVoteExclusions`, que borraba votos a
 * posteriori sin avisar: ahora un voto no válido se rechaza antes de escribirse.
 */
import { createHash } from 'node:crypto';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { DocumentData, Query, QueryDocumentSnapshot, Transaction } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import type { CallableRequest, FunctionsErrorCode } from 'firebase-functions/v2/https';
import * as logger from 'firebase-functions/logger';
import {
  ELECTION_REJECTIONS,
  planElectionOpen,
  insertAfterInOrder,
  planElectionClose,
  sessionNeedsLiveVotes,
  validateBallot,
} from '../../src/utils/electionAuthority';
import type { ElectionRejection, SessionView } from '../../src/utils/electionAuthority';
import { normalizeElection, normalizeSelections, normalizeVotesMap } from '../../src/utils/memberIdentity';
import { validateElectionReorder } from '../../src/utils/electionOrdering';
import { generateUniqueKeys } from '../../src/utils/voterKeys';
import type {
  ElectionForExclusion,
  MemberForElectionTally,
  SessionVotesMap,
} from '../../src/utils/sessionElectedExclusions';
import { isWellFormedVoterKey, normalizeVoterKey } from '../../src/utils/voterKeys';
import { isRateLimited, registerFailure } from '../../src/utils/rateLimit';
import type { RateLimitState } from '../../src/utils/rateLimit';

if (!getApps().length) {
  initializeApp();
}

const db = getFirestore();
const auth = getAuth();
const REGION = 'europe-west1';
/**
 * App Check en las callables: se exige solo si ENFORCE_APP_CHECK=true (functions/.env al desplegar).
 * En desarrollo y en el emulador no se exige, así que nada se rompe sin configurarlo.
 */
const CALLABLE_OPTIONS = {
  region: REGION,
  enforceAppCheck: process.env.ENFORCE_APP_CHECK === 'true',
} as const;

// --- Identidad -----------------------------------------------------------------

type AdminRole = 'admin' | 'superadmin';

interface AdminIdentity {
  uid: string;
  role: AdminRole;
  /** Nombre con el que el admin figura en `sessions.createdBy` (claim username o, si falta, su email). */
  username: string;
}

function requireAdmin(request: CallableRequest): AdminIdentity {
  const role = request.auth?.token.role;
  if (!request.auth) throw new HttpsError('unauthenticated', 'UNAUTHENTICATED', { reason: 'UNAUTHENTICATED' });
  if (role !== 'admin' && role !== 'superadmin') {
    throw new HttpsError('permission-denied', 'NOT_ADMIN', { reason: 'NOT_ADMIN' });
  }
  const t = request.auth.token;
  const username = typeof t.username === 'string' && t.username ? t.username : typeof t.email === 'string' ? t.email : '';
  return { uid: request.auth.uid, role, username };
}

function requireSuperadmin(request: CallableRequest): AdminIdentity {
  const admin = requireAdmin(request);
  if (admin.role !== 'superadmin') throw new HttpsError('permission-denied', 'NOT_SUPERADMIN', { reason: 'NOT_SUPERADMIN' });
  return admin;
}

/** Un admin solo gestiona sus propias sesiones (createdBy); el superadmin gestiona todas. */
function assertCanManageSession(admin: AdminIdentity, createdBy: unknown): void {
  if (admin.role === 'superadmin') return;
  if (!admin.username || createdBy !== admin.username) reject(ELECTION_REJECTIONS.SESSION_FORBIDDEN, 'permission-denied');
}

/** Votante autenticado: la identidad sale de los claims, nunca de datos enviados por el cliente. */
function requireVoter(request: CallableRequest): { sessionId: string; memberId: string; voterKey: string } {
  if (!request.auth) throw new HttpsError('unauthenticated', 'UNAUTHENTICATED', { reason: 'UNAUTHENTICATED' });
  const t = request.auth.token;
  if (t.role !== 'voter' || typeof t.sessionId !== 'string' || typeof t.memberId !== 'string' || typeof t.voterKey !== 'string') {
    throw new HttpsError('permission-denied', 'NOT_VOTER', { reason: 'NOT_VOTER' });
  }
  return { sessionId: t.sessionId, memberId: t.memberId, voterKey: t.voterKey };
}

/** Rechazo con motivo legible por el cliente en `details.reason`. */
function reject(reason: ElectionRejection, code: FunctionsErrorCode = 'failed-precondition'): never {
  throw new HttpsError(code, reason, { reason });
}

function requireString(value: unknown, reason: ElectionRejection): string {
  if (typeof value !== 'string' || value.trim() === '') reject(reason, 'invalid-argument');
  return value as string;
}

const voteDocId = (electionId: string, voterKey: string) => `${electionId}_${voterKey}`;

function createdAtMillis(d: QueryDocumentSnapshot<DocumentData>): number {
  const c = d.get('createdAt');
  return c instanceof Timestamp ? c.toMillis() : 0;
}

/** Vuelca votos a SessionVotesMap; ante duplicados heredados gana el más reciente. */
function foldVotes(docs: QueryDocumentSnapshot<DocumentData>[], into: SessionVotesMap = {}): SessionVotesMap {
  [...docs]
    .sort((a, b) => createdAtMillis(a) - createdAtMillis(b))
    .forEach((d) => {
      const v = d.data() as { voterKey: string; electionId: string; selections: string[] };
      into[v.voterKey] = { ...(into[v.voterKey] ?? {}), [v.electionId]: v.selections };
    });
  return into;
}

interface LoadedSession {
  /** Elecciones ya normalizadas a ids de miembro (las antiguas guardan nombres). */
  view: SessionView;
  electionOrder: string[] | null;
  sessionExists: boolean;
  createdBy: unknown;
}

/** Sesión, elecciones y miembros leídos dentro de la transacción (consistentes con abrir/cerrar). */
async function loadSession(tx: Transaction, sessionId: string): Promise<LoadedSession> {
  const [sessionSnap, electionsSnap, membersSnap] = await Promise.all([
    tx.get(db.collection('sessions').doc(sessionId)),
    tx.get(db.collection('elections').where('sessionId', '==', sessionId)),
    tx.get(db.collection('members').where('sessionId', '==', sessionId)),
  ]);
  const members: MemberForElectionTally[] = membersSnap.docs.map((d) => {
    const m = d.data();
    return { id: d.id, key: m.key, name: m.name, status: m.status, isEligible: Boolean(m.isEligible) };
  });
  const elections: { [id: string]: ElectionForExclusion } = {};
  electionsSnap.forEach((d) => {
    elections[d.id] = normalizeElection({ ...(d.data() as ElectionForExclusion), id: d.id }, members) as ElectionForExclusion;
  });
  const order = sessionSnap.get('electionOrder');
  const electionOrder = Array.isArray(order) ? (order as string[]) : null;
  return {
    view: { elections, members, electionOrder },
    electionOrder,
    sessionExists: sessionSnap.exists,
    createdBy: sessionSnap.get('createdBy'),
  };
}

/**
 * Votos necesarios solo para elecciones cerradas antiguas sin resultado fijado.
 * Se leen fuera de la transacción: esas elecciones ya no cambian y así los votos
 * concurrentes no compiten entre sí.
 */
async function loadLegacyClosedVotes(sessionId: string, view: SessionView): Promise<SessionVotesMap> {
  if (!sessionNeedsLiveVotes(view)) return {};
  const legacyIds = new Set(
    Object.values(view.elections)
      .filter((e) => e.status === 'Cerrada' && !e.result)
      .map((e) => e.id)
  );
  const snap = await db.collection('votes').where('sessionId', '==', sessionId).get();
  // Los votos antiguos guardan nombres: se convierten a ids con los miembros de la sesión.
  return normalizeVotesMap(foldVotes(snap.docs.filter((d) => legacyIds.has(d.get('electionId')))), view.members);
}

/** Abre una elección fijando el censo elegible (sin personas ya elegidas en la sesión). */
export const openElection = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = requireAdmin(request);
  const sessionId = requireString(request.data?.sessionId, ELECTION_REJECTIONS.MISSING_SESSION);
  const electionId = requireString(request.data?.electionId, ELECTION_REJECTIONS.ELECTION_NOT_FOUND);
  const electionRef = db.collection('elections').doc(electionId);

  return db.runTransaction(async (tx) => {
    const { view, createdBy } = await loadSession(tx, sessionId);
    assertCanManageSession(admin, createdBy);
    const election = view.elections[electionId];
    if (!election) reject(ELECTION_REJECTIONS.ELECTION_NOT_FOUND, 'not-found');
    if (election.status === 'Abierta') return { status: 'Abierta', eligibleIds: election.eligibleIds ?? [] };
    if (election.status !== 'Prevista') reject(ELECTION_REJECTIONS.ELECTION_INVALID_TRANSITION);

    const votes = await loadLegacyClosedVotes(sessionId, view);
    const plan = planElectionOpen(view, electionId, votes);
    if (!plan) reject(ELECTION_REJECTIONS.ELECTION_NOT_FOUND, 'not-found');

    if (plan.kind === 'resolved') {
      // Desempate sin nada que votar: quedan elegidos los disponibles (o plaza vacante).
      tx.update(electionRef, {
        status: 'Cerrada',
        eligibleIds: plan.eligibleIds,
        candidateNames: plan.candidateNames,
        eligibleNames: FieldValue.delete(),
        result: plan.result,
        openedAt: FieldValue.serverTimestamp(),
        closedAt: FieldValue.serverTimestamp(),
      });
      logger.info('Desempate resuelto sin votación', { sessionId, electionId, elected: plan.result.electedIds });
      return {
        status: 'Cerrada',
        eligibleIds: plan.eligibleIds,
        resolvedWithoutVote: true,
        electedIds: plan.result.electedIds,
      };
    }

    tx.update(electionRef, {
      status: 'Abierta',
      eligibleIds: plan.eligibleIds,
      candidateNames: plan.candidateNames,
      eligibleNames: FieldValue.delete(),
      openedAt: FieldValue.serverTimestamp(),
    });
    logger.info('Elección abierta', { sessionId, electionId, eligible: plan.eligibleIds.length });
    return { status: 'Abierta', eligibleIds: plan.eligibleIds, resolvedWithoutVote: false };
  });
});

/**
 * Cierra una elección: relee sus votos en la transacción, fija el resultado y, si hay más
 * empatados elegibles que plazas, crea la ronda de desempate con ID determinista.
 * Un doble disparo o dos administradores a la vez producen un único cierre y un único desempate.
 */
export const closeElection = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = requireAdmin(request);
  const sessionId = requireString(request.data?.sessionId, ELECTION_REJECTIONS.MISSING_SESSION);
  const electionId = requireString(request.data?.electionId, ELECTION_REJECTIONS.ELECTION_NOT_FOUND);
  const electionRef = db.collection('elections').doc(electionId);

  return db.runTransaction(async (tx) => {
    const { view, electionOrder, sessionExists, createdBy } = await loadSession(tx, sessionId);
    assertCanManageSession(admin, createdBy);
    const election = view.elections[electionId];
    if (!election) reject(ELECTION_REJECTIONS.ELECTION_NOT_FOUND, 'not-found');
    if (election.status === 'Cerrada') return { status: 'Cerrada', alreadyClosed: true };
    if (election.status !== 'Abierta') reject(ELECTION_REJECTIONS.ELECTION_INVALID_TRANSITION);

    const currentVotesSnap = await tx.get(db.collection('votes').where('electionId', '==', electionId));
    const votes = foldVotes(
      currentVotesSnap.docs.filter((d) => d.get('sessionId') === sessionId),
      await loadLegacyClosedVotes(sessionId, view)
    );
    // Papeletas antiguas con nombres -> ids (las nuevas ya los son).
    const normalizedVotes = normalizeVotesMap(votes, view.members);

    const plan = planElectionClose(view, electionId, normalizedVotes, sessionId);
    if (!plan) reject(ELECTION_REJECTIONS.ELECTION_NOT_FOUND, 'not-found');

    const tiebreakerRef = plan.tiebreaker ? db.collection('elections').doc(plan.tiebreaker.id) : null;
    const tiebreakerSnap = tiebreakerRef ? await tx.get(tiebreakerRef) : null;

    // Escrituras (todas las lecturas ya están hechas).
    tx.update(electionRef, { status: 'Cerrada', result: plan.result, closedAt: FieldValue.serverTimestamp() });
    if (plan.tiebreaker && tiebreakerRef && !tiebreakerSnap?.exists) {
      tx.set(tiebreakerRef, { ...plan.tiebreaker.data, createdAt: FieldValue.serverTimestamp() });
      if (sessionExists && electionOrder && electionOrder.length > 0) {
        tx.update(db.collection('sessions').doc(sessionId), {
          electionOrder: insertAfterInOrder(electionOrder, electionId, plan.tiebreaker.id),
        });
      }
    }
    logger.info('Elección cerrada', {
      sessionId,
      electionId,
      elected: plan.result.electedIds,
      tied: plan.result.tiedIds,
      tiebreakerId: plan.tiebreaker?.id ?? null,
    });
    return { status: 'Cerrada', alreadyClosed: false, tiebreakerId: plan.tiebreaker?.id ?? null };
  });
});

/**
 * Registra un voto del votante autenticado (identidad desde los claims): la elección debe estar
 * Abierta, el votante seguir Presente y las selecciones ser válidas y estar dentro del censo
 * elegible (sin personas ya elegidas). Un único documento por votante y elección
 * (`${electionId}_${voterKey}`); al leer la elección dentro de la transacción, un voto no puede
 * colarse después del cierre.
 */
export const castVote = onCall(CALLABLE_OPTIONS, async (request) => {
  const { sessionId, memberId, voterKey } = requireVoter(request);
  const electionId = requireString(request.data?.electionId, ELECTION_REJECTIONS.ELECTION_NOT_FOUND);
  const rawSelections: unknown = request.data?.selections;
  const voteId = voteDocId(electionId, voterKey);
  const voteRef = db.collection('votes').doc(voteId);

  await db.runTransaction(async (tx) => {
    const { view } = await loadSession(tx, sessionId);
    const election = view.elections[electionId];
    if (!election) reject(ELECTION_REJECTIONS.ELECTION_NOT_FOUND, 'not-found');
    if (election.status !== 'Abierta') reject(ELECTION_REJECTIONS.ELECTION_NOT_OPEN);

    const voter = view.members.find((m) => m.id === memberId);
    if (!voter || voter.key !== voterKey) reject(ELECTION_REJECTIONS.VOTER_NOT_FOUND, 'permission-denied');
    if (voter.status !== 'Presente') reject(ELECTION_REJECTIONS.VOTER_NOT_PRESENT, 'permission-denied');

    const votes = await loadLegacyClosedVotes(sessionId, view);
    // La papeleta lleva ids de miembro; un cliente antiguo que envíe nombres se convierte aquí.
    const selections: unknown = Array.isArray(rawSelections) && rawSelections.every((s) => typeof s === 'string')
      ? normalizeSelections(rawSelections as string[], view.members)
      : rawSelections;
    const rejection = validateBallot(view, electionId, votes, selections);
    if (rejection) reject(rejection, rejection === ELECTION_REJECTIONS.INVALID_SELECTIONS ? 'invalid-argument' : 'failed-precondition');

    // Duplicados heredados (IDs aleatorios anteriores a la Fase 0) del mismo votante y elección.
    const legacySnap = await tx.get(
      db.collection('votes').where('voterKey', '==', voterKey).where('electionId', '==', electionId)
    );
    legacySnap.docs.filter((d) => d.id !== voteId).forEach((d) => tx.delete(d.ref));
    tx.set(voteRef, {
      voterKey,
      electionId,
      sessionId,
      selections: selections as string[],
      createdAt: FieldValue.serverTimestamp(),
    });
  });

  return { voteId };
});

/** Votos propios del votante autenticado en su sesión ({ electionId: selections }). */
export const getMyVotes = onCall(CALLABLE_OPTIONS, async (request) => {
  const { sessionId, voterKey } = requireVoter(request);
  const snap = await db
    .collection('votes')
    .where('voterKey', '==', voterKey)
    .where('sessionId', '==', sessionId)
    .get();
  const members = (await db.collection('members').where('sessionId', '==', sessionId).get()).docs.map((d) => ({
    id: d.id,
    name: String(d.get('name') ?? ''),
  }));
  const votes = normalizeVotesMap(foldVotes(snap.docs), members)[voterKey] ?? {};
  return { votes };
});

// --- Acceso de votantes ----------------------------------------------------------

const RATE_WINDOW_MS = 15 * 60 * 1000;
/** Fallos por usuario anónimo (un navegador) y por IP (generoso: una sala comparte wifi). */
const RATE_MAX_PER_UID = 10;
const RATE_MAX_PER_IP = 200;

const rateDocId = (kind: 'uid' | 'ip', value: string) =>
  `${kind}_${createHash('sha256').update(value).digest('hex').slice(0, 40)}`;

/**
 * Canjea una clave de acceso por claims de votante en el usuario anónimo que llama.
 * Busca el miembro en el servidor, limita los intentos fallidos por usuario y por IP y no
 * revela si una clave existe en otra sesión.
 */
export const redeemVoterKey = onCall(CALLABLE_OPTIONS, async (request) => {
  if (!request.auth) throw new HttpsError('unauthenticated', 'UNAUTHENTICATED', { reason: 'UNAUTHENTICATED' });
  const uid = request.auth.uid;
  const ip = request.rawRequest?.ip || 'unknown';
  const key = normalizeVoterKey(String(request.data?.key ?? ''));
  const limitRefs = [
    { ref: db.collection('rateLimits').doc(rateDocId('uid', uid)), max: RATE_MAX_PER_UID },
    { ref: db.collection('rateLimits').doc(rateDocId('ip', ip)), max: RATE_MAX_PER_IP },
  ];

  const now = Date.now();
  const limitSnaps = await Promise.all(limitRefs.map((l) => l.ref.get()));
  if (limitSnaps.some((snap, i) => isRateLimited(snap.data() as RateLimitState | undefined, now, RATE_WINDOW_MS, limitRefs[i].max))) {
    throw new HttpsError('resource-exhausted', 'RATE_LIMITED', { reason: 'RATE_LIMITED' });
  }

  const fail = async (reason: string): Promise<never> => {
    await db.runTransaction(async (tx) => {
      const snaps = await Promise.all(limitRefs.map((l) => tx.get(l.ref)));
      snaps.forEach((snap, i) => {
        tx.set(limitRefs[i].ref, registerFailure(snap.data() as RateLimitState | undefined, Date.now(), RATE_WINDOW_MS));
      });
    });
    logger.warn('Clave de votante rechazada', { reason, uid });
    throw new HttpsError('not-found', reason, { reason });
  };

  if (!isWellFormedVoterKey(key)) return fail('INVALID_KEY');
  const matches = await db.collection('members').where('key', '==', key).limit(2).get();
  if (matches.empty) return fail('INVALID_KEY');
  if (matches.size > 1) {
    // Clave repetida en dos sesiones (datos antiguos): no se puede saber quién es.
    logger.error('Clave de votante duplicada entre miembros', { memberIds: matches.docs.map((d) => d.id) });
    throw new HttpsError('failed-precondition', 'VOTER_KEY_AMBIGUOUS', { reason: 'VOTER_KEY_AMBIGUOUS' });
  }

  const memberDoc = matches.docs[0];
  const member = memberDoc.data() as { sessionId: string; status: string; name: string };
  if (member.status !== 'Presente') {
    return { accredited: false, sessionId: null, memberId: null };
  }
  await auth.setCustomUserClaims(uid, {
    role: 'voter',
    sessionId: member.sessionId,
    memberId: memberDoc.id,
    voterKey: key,
  });
  return { accredited: true, sessionId: member.sessionId, memberId: memberDoc.id, voterKey: key };
});

// --- Operaciones de superadmin --------------------------------------------------

const DELETE_PAGE_SIZE = 1000;

/**
 * Borra todos los documentos de una consulta sin el límite de 500 de un WriteBatch: lee por páginas
 * de 1000 y escribe con BulkWriter (que trocea y reintenta). Devuelve cuántos borró.
 */
async function deleteQueryDocs(q: Query): Promise<number> {
  let total = 0;
  for (;;) {
    const snap = await q.limit(DELETE_PAGE_SIZE).get();
    if (snap.empty) return total;
    const writer = db.bulkWriter();
    snap.docs.forEach((d) => writer.delete(d.ref));
    await writer.close();
    total += snap.size;
    if (snap.size < DELETE_PAGE_SIZE) return total;
  }
}

/** Elimina una sesión con sus elecciones, miembros y votos (sin límite de 500 documentos). */
export const deleteSession = onCall(CALLABLE_OPTIONS, async (request) => {
  requireSuperadmin(request);
  const sessionId = requireString(request.data?.sessionId, ELECTION_REJECTIONS.MISSING_SESSION);
  const [votes, elections, members] = await Promise.all([
    deleteQueryDocs(db.collection('votes').where('sessionId', '==', sessionId)),
    deleteQueryDocs(db.collection('elections').where('sessionId', '==', sessionId)),
    deleteQueryDocs(db.collection('members').where('sessionId', '==', sessionId)),
  ]);
  await db.collection('sessions').doc(sessionId).delete();
  logger.info('Sesión eliminada', { sessionId, votes, elections, members });
  return { votes, elections, members };
});

/**
 * Elimina un miembro y sus votos (votos con su clave en esa sesión), para que no queden papeletas
 * de alguien que ya no está en el censo.
 */
export const deleteMember = onCall(CALLABLE_OPTIONS, async (request) => {
  requireSuperadmin(request);
  const memberId = requireString(request.data?.memberId, ELECTION_REJECTIONS.VOTER_NOT_FOUND);
  const ref = db.collection('members').doc(memberId);
  const snap = await ref.get();
  if (!snap.exists) return { votes: 0, deleted: false };
  const { key, sessionId } = snap.data() as { key?: string; sessionId?: string };
  let votes = 0;
  if (key && sessionId) {
    votes = await deleteQueryDocs(db.collection('votes').where('sessionId', '==', sessionId).where('voterKey', '==', key));
  }
  await ref.delete();
  logger.info('Miembro eliminado', { memberId, sessionId, votes });
  return { votes, deleted: true };
});

/** Elimina una elección, sus votos y sus rondas de desempate. */
export const deleteElection = onCall(CALLABLE_OPTIONS, async (request) => {
  requireSuperadmin(request);
  const rootId = requireString(request.data?.electionId, ELECTION_REJECTIONS.ELECTION_NOT_FOUND);
  const toDelete = [rootId];
  for (let i = 0; i < toDelete.length && i < 50; i++) {
    const children = await db.collection('elections').where('parentElectionId', '==', toDelete[i]).get();
    children.docs.forEach((d) => toDelete.push(d.id));
  }
  let votes = 0;
  for (const id of toDelete) {
    votes += await deleteQueryDocs(db.collection('votes').where('electionId', '==', id));
    await db.collection('elections').doc(id).delete();
  }
  const sessionId = typeof request.data?.sessionId === 'string' ? request.data.sessionId : null;
  if (sessionId) {
    await db.collection('sessions').doc(sessionId).update({ electionOrder: FieldValue.arrayRemove(...toDelete) }).catch(() => undefined);
  }
  return { elections: toDelete, votes };
});

// --- Operaciones de administrador sobre sus sesiones ---------------------------------

/**
 * Reordena las elecciones de una sesión. Solo se pueden mover las 'Prevista': las abiertas y
 * cerradas conservan su posición para que el orden de un resultado ya fijado no cambie.
 * Las reglas de Firestore impiden escribir `electionOrder` desde el cliente.
 */
export const reorderElections = onCall(CALLABLE_OPTIONS, async (request) => {
  const admin = requireAdmin(request);
  const sessionId = requireString(request.data?.sessionId, ELECTION_REJECTIONS.MISSING_SESSION);
  const requested: unknown = request.data?.electionIds;
  const sessionRef = db.collection('sessions').doc(sessionId);

  return db.runTransaction(async (tx) => {
    const { view, electionOrder, sessionExists, createdBy } = await loadSession(tx, sessionId);
    if (!sessionExists) reject(ELECTION_REJECTIONS.MISSING_SESSION, 'not-found');
    assertCanManageSession(admin, createdBy);
    const verdict = validateElectionReorder(view.elections, electionOrder, requested);
    if (verdict !== 'OK') reject(verdict === 'ORDER_LOCKED' ? ELECTION_REJECTIONS.ORDER_LOCKED : ELECTION_REJECTIONS.INVALID_ORDER);
    tx.update(sessionRef, { electionOrder: requested as string[] });
    return { electionOrder: requested as string[] };
  });
});

const MAX_KEYS_PER_CALL = 2000;
const IN_QUERY_LIMIT = 30;

/**
 * Reserva claves de votante nuevas: distintas entre sí y que no existen en NINGUNA sesión.
 * Lo hace el servidor porque un administrador solo puede leer los miembros de sus sesiones.
 */
export const allocateVoterKeys = onCall(CALLABLE_OPTIONS, async (request) => {
  requireAdmin(request);
  const count = Number(request.data?.count);
  if (!Number.isInteger(count) || count < 1 || count > MAX_KEYS_PER_CALL) {
    throw new HttpsError('invalid-argument', 'INVALID_COUNT', { reason: 'INVALID_COUNT' });
  }
  const avoid = new Set<string>();
  let keys = generateUniqueKeys(count, avoid);
  for (let attempt = 0; attempt < 5; attempt++) {
    const taken = new Set<string>();
    for (let i = 0; i < keys.length; i += IN_QUERY_LIMIT) {
      const chunk = keys.slice(i, i + IN_QUERY_LIMIT);
      const snap = await db.collection('members').where('key', 'in', chunk).get();
      snap.forEach((d) => taken.add(String(d.get('key'))));
    }
    if (taken.size === 0) return { keys };
    taken.forEach((k) => avoid.add(k));
    const kept = keys.filter((k) => !taken.has(k));
    kept.forEach((k) => avoid.add(k));
    keys = [...kept, ...generateUniqueKeys(keys.length - kept.length, avoid)];
  }
  throw new HttpsError('resource-exhausted', 'KEY_ALLOCATION_FAILED', { reason: 'KEY_ALLOCATION_FAILED' });
});

interface AdminSummary {
  uid: string;
  email: string | null;
  name: string;
  role: AdminRole;
  username: string;
}

/** Lista los administradores (usuarios de Auth con claim role admin/superadmin). */
export const listAdmins = onCall(CALLABLE_OPTIONS, async (request) => {
  requireSuperadmin(request);
  const admins: AdminSummary[] = [];
  let pageToken: string | undefined;
  do {
    const page = await auth.listUsers(1000, pageToken);
    page.users.forEach((u) => {
      const role = u.customClaims?.role;
      if (role === 'admin' || role === 'superadmin') {
        admins.push({
          uid: u.uid,
          email: u.email ?? null,
          name: u.displayName || u.email || u.uid,
          role,
          username: (u.customClaims?.username as string | undefined) || u.email || u.uid,
        });
      }
    });
    pageToken = page.pageToken;
  } while (pageToken);
  return { admins };
});

/** Crea un administrador (role 'admin'). Los superadmin se crean con el script de functions/scripts. */
export const createAdmin = onCall(CALLABLE_OPTIONS, async (request) => {
  requireSuperadmin(request);
  const email = requireString(request.data?.email, ELECTION_REJECTIONS.INVALID_SELECTIONS).trim().toLowerCase();
  const password = requireString(request.data?.password, ELECTION_REJECTIONS.INVALID_SELECTIONS);
  const name = requireString(request.data?.name, ELECTION_REJECTIONS.INVALID_SELECTIONS).trim();
  if (password.length < 8) throw new HttpsError('invalid-argument', 'ADMIN_INVALID', { reason: 'ADMIN_INVALID' });
  try {
    const user = await auth.createUser({ email, password, displayName: name });
    await auth.setCustomUserClaims(user.uid, { role: 'admin', username: email });
    return { uid: user.uid };
  } catch (err) {
    const code = (err as { code?: string }).code ?? '';
    if (code === 'auth/email-already-exists') throw new HttpsError('already-exists', 'ADMIN_EXISTS', { reason: 'ADMIN_EXISTS' });
    if (code === 'auth/invalid-password' || code === 'auth/invalid-email') {
      throw new HttpsError('invalid-argument', 'ADMIN_INVALID', { reason: 'ADMIN_INVALID' });
    }
    throw err;
  }
});

/** Elimina un administrador con role 'admin' (nunca a sí mismo ni a un superadmin). */
export const deleteAdmin = onCall(CALLABLE_OPTIONS, async (request) => {
  const { uid: callerUid } = requireSuperadmin(request);
  const uid = requireString(request.data?.uid, ELECTION_REJECTIONS.INVALID_SELECTIONS);
  if (uid === callerUid) throw new HttpsError('failed-precondition', 'CANNOT_DELETE_SELF', { reason: 'CANNOT_DELETE_SELF' });
  const user = await auth.getUser(uid);
  if (user.customClaims?.role !== 'admin') {
    throw new HttpsError('failed-precondition', 'NOT_DELETABLE', { reason: 'NOT_DELETABLE' });
  }
  await auth.deleteUser(uid);
  return { uid };
});
