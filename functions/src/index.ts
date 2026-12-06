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

// --- Identidad -----------------------------------------------------------------

type AdminRole = 'admin' | 'superadmin';

function requireAdmin(request: CallableRequest): { uid: string; role: AdminRole } {
  const role = request.auth?.token.role;
  if (!request.auth) throw new HttpsError('unauthenticated', 'UNAUTHENTICATED', { reason: 'UNAUTHENTICATED' });
  if (role !== 'admin' && role !== 'superadmin') {
    throw new HttpsError('permission-denied', 'NOT_ADMIN', { reason: 'NOT_ADMIN' });
  }
  return { uid: request.auth.uid, role };
}

function requireSuperadmin(request: CallableRequest): { uid: string } {
  const { uid, role } = requireAdmin(request);
  if (role !== 'superadmin') throw new HttpsError('permission-denied', 'NOT_SUPERADMIN', { reason: 'NOT_SUPERADMIN' });
  return { uid };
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
  view: SessionView;
  /** IDs de documento de los miembros, en el mismo orden que view.members. */
  memberIds: string[];
  electionOrder: string[] | null;
  sessionExists: boolean;
}

/** Sesión, elecciones y miembros leídos dentro de la transacción (consistentes con abrir/cerrar). */
async function loadSession(tx: Transaction, sessionId: string): Promise<LoadedSession> {
  const [sessionSnap, electionsSnap, membersSnap] = await Promise.all([
    tx.get(db.collection('sessions').doc(sessionId)),
    tx.get(db.collection('elections').where('sessionId', '==', sessionId)),
    tx.get(db.collection('members').where('sessionId', '==', sessionId)),
  ]);
  const elections: { [id: string]: ElectionForExclusion } = {};
  electionsSnap.forEach((d) => {
    elections[d.id] = { ...(d.data() as ElectionForExclusion), id: d.id };
  });
  const members: MemberForElectionTally[] = membersSnap.docs.map((d) => {
    const m = d.data();
    return { key: m.key, name: m.name, status: m.status, isEligible: Boolean(m.isEligible) };
  });
  const order = sessionSnap.get('electionOrder');
  const electionOrder = Array.isArray(order) ? (order as string[]) : null;
  return {
    view: { elections, members, electionOrder },
    memberIds: membersSnap.docs.map((d) => d.id),
    electionOrder,
    sessionExists: sessionSnap.exists,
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
  return foldVotes(snap.docs.filter((d) => legacyIds.has(d.get('electionId'))));
}

/** Abre una elección fijando el censo elegible (sin personas ya elegidas en la sesión). */
export const openElection = onCall({ region: REGION }, async (request) => {
  requireAdmin(request);
  const sessionId = requireString(request.data?.sessionId, ELECTION_REJECTIONS.MISSING_SESSION);
  const electionId = requireString(request.data?.electionId, ELECTION_REJECTIONS.ELECTION_NOT_FOUND);
  const electionRef = db.collection('elections').doc(electionId);

  return db.runTransaction(async (tx) => {
    const { view } = await loadSession(tx, sessionId);
    const election = view.elections[electionId];
    if (!election) reject(ELECTION_REJECTIONS.ELECTION_NOT_FOUND, 'not-found');
    if (election.status === 'Abierta') return { status: 'Abierta', eligibleNames: election.eligibleNames ?? [] };
    if (election.status !== 'Prevista') reject(ELECTION_REJECTIONS.ELECTION_INVALID_TRANSITION);

    const votes = await loadLegacyClosedVotes(sessionId, view);
    const plan = planElectionOpen(view, electionId, votes);
    if (!plan) reject(ELECTION_REJECTIONS.ELECTION_NOT_FOUND, 'not-found');

    if (plan.kind === 'resolved') {
      // Desempate sin nada que votar: quedan elegidos los disponibles (o plaza vacante).
      tx.update(electionRef, {
        status: 'Cerrada',
        eligibleNames: plan.eligibleNames,
        result: plan.result,
        openedAt: FieldValue.serverTimestamp(),
        closedAt: FieldValue.serverTimestamp(),
      });
      logger.info('Desempate resuelto sin votación', { sessionId, electionId, elected: plan.result.electedNames });
      return {
        status: 'Cerrada',
        eligibleNames: plan.eligibleNames,
        resolvedWithoutVote: true,
        electedNames: plan.result.electedNames,
      };
    }

    tx.update(electionRef, { status: 'Abierta', eligibleNames: plan.eligibleNames, openedAt: FieldValue.serverTimestamp() });
    logger.info('Elección abierta', { sessionId, electionId, eligible: plan.eligibleNames.length });
    return { status: 'Abierta', eligibleNames: plan.eligibleNames, resolvedWithoutVote: false };
  });
});

/**
 * Cierra una elección: relee sus votos en la transacción, fija el resultado y, si hay más
 * empatados elegibles que plazas, crea la ronda de desempate con ID determinista.
 * Un doble disparo o dos administradores a la vez producen un único cierre y un único desempate.
 */
export const closeElection = onCall({ region: REGION }, async (request) => {
  requireAdmin(request);
  const sessionId = requireString(request.data?.sessionId, ELECTION_REJECTIONS.MISSING_SESSION);
  const electionId = requireString(request.data?.electionId, ELECTION_REJECTIONS.ELECTION_NOT_FOUND);
  const electionRef = db.collection('elections').doc(electionId);

  return db.runTransaction(async (tx) => {
    const { view, electionOrder, sessionExists } = await loadSession(tx, sessionId);
    const election = view.elections[electionId];
    if (!election) reject(ELECTION_REJECTIONS.ELECTION_NOT_FOUND, 'not-found');
    if (election.status === 'Cerrada') return { status: 'Cerrada', alreadyClosed: true };
    if (election.status !== 'Abierta') reject(ELECTION_REJECTIONS.ELECTION_INVALID_TRANSITION);

    const currentVotesSnap = await tx.get(db.collection('votes').where('electionId', '==', electionId));
    const votes = foldVotes(
      currentVotesSnap.docs.filter((d) => d.get('sessionId') === sessionId),
      await loadLegacyClosedVotes(sessionId, view)
    );

    const plan = planElectionClose(view, electionId, votes, sessionId);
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
      elected: plan.result.electedNames,
      tied: plan.result.tiedNames,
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
export const castVote = onCall({ region: REGION }, async (request) => {
  const { sessionId, memberId, voterKey } = requireVoter(request);
  const electionId = requireString(request.data?.electionId, ELECTION_REJECTIONS.ELECTION_NOT_FOUND);
  const selections: unknown = request.data?.selections;
  const voteId = voteDocId(electionId, voterKey);
  const voteRef = db.collection('votes').doc(voteId);

  await db.runTransaction(async (tx) => {
    const { view, memberIds } = await loadSession(tx, sessionId);
    const election = view.elections[electionId];
    if (!election) reject(ELECTION_REJECTIONS.ELECTION_NOT_FOUND, 'not-found');
    if (election.status !== 'Abierta') reject(ELECTION_REJECTIONS.ELECTION_NOT_OPEN);

    const voter = view.members[memberIds.indexOf(memberId)];
    if (!voter || voter.key !== voterKey) reject(ELECTION_REJECTIONS.VOTER_NOT_FOUND, 'permission-denied');
    if (voter.status !== 'Presente') reject(ELECTION_REJECTIONS.VOTER_NOT_PRESENT, 'permission-denied');

    const votes = await loadLegacyClosedVotes(sessionId, view);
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
export const getMyVotes = onCall({ region: REGION }, async (request) => {
  const { sessionId, voterKey } = requireVoter(request);
  const snap = await db
    .collection('votes')
    .where('voterKey', '==', voterKey)
    .where('sessionId', '==', sessionId)
    .get();
  const votes = foldVotes(snap.docs)[voterKey] ?? {};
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
export const redeemVoterKey = onCall({ region: REGION }, async (request) => {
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

async function deleteQueryDocs(q: Query): Promise<number> {
  const snap = await q.get();
  if (snap.empty) return 0;
  const writer = db.bulkWriter();
  snap.docs.forEach((d) => writer.delete(d.ref));
  await writer.close();
  return snap.size;
}

/** Elimina una sesión con sus elecciones, miembros y votos (sin límite de 500 documentos). */
export const deleteSession = onCall({ region: REGION }, async (request) => {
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

/** Elimina una elección, sus votos y sus rondas de desempate. */
export const deleteElection = onCall({ region: REGION }, async (request) => {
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

interface AdminSummary {
  uid: string;
  email: string | null;
  name: string;
  role: AdminRole;
  username: string;
}

/** Lista los administradores (usuarios de Auth con claim role admin/superadmin). */
export const listAdmins = onCall({ region: REGION }, async (request) => {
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
export const createAdmin = onCall({ region: REGION }, async (request) => {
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
export const deleteAdmin = onCall({ region: REGION }, async (request) => {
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
