/**
 * Backend autoritativo de elecciones: abrir, votar y cerrar se validan y escriben aquí,
 * dentro de transacciones. Las reglas de negocio viven en `src/utils/electionAuthority.ts`
 * (compartidas con el cliente) para que servidor y papeleta decidan exactamente igual.
 *
 * Sustituye al trigger anterior `enforceSessionElectedVoteExclusions`, que borraba votos a
 * posteriori sin avisar: ahora un voto no válido se rechaza antes de escribirse.
 */
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore, FieldValue, Timestamp } from 'firebase-admin/firestore';
import type { DocumentData, QueryDocumentSnapshot, Transaction } from 'firebase-admin/firestore';
import { onCall, HttpsError } from 'firebase-functions/v2/https';
import type { FunctionsErrorCode } from 'firebase-functions/v2/https';
import * as logger from 'firebase-functions/logger';
import {
  ELECTION_REJECTIONS,
  computeEligibleNamesAtOpen,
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

if (!getApps().length) {
  initializeApp();
}

const db = getFirestore();
const REGION = 'europe-west1';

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
  return { view: { elections, members, electionOrder }, electionOrder, sessionExists: sessionSnap.exists };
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
    const eligibleNames = computeEligibleNamesAtOpen(view, electionId, votes);
    tx.update(electionRef, { status: 'Abierta', eligibleNames, openedAt: FieldValue.serverTimestamp() });
    logger.info('Elección abierta', { sessionId, electionId, eligible: eligibleNames.length });
    return { status: 'Abierta', eligibleNames };
  });
});

/**
 * Cierra una elección: relee sus votos en la transacción, fija el resultado y, si hay más
 * empatados elegibles que plazas, crea la ronda de desempate con ID determinista.
 * Un doble disparo o dos administradores a la vez producen un único cierre y un único desempate.
 */
export const closeElection = onCall({ region: REGION }, async (request) => {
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
 * Registra un voto: la elección debe estar Abierta, el votante Presente y las selecciones
 * válidas y dentro del censo elegible (sin personas ya elegidas). Un único documento por
 * votante y elección (`${electionId}_${voterKey}`); al leer la elección dentro de la
 * transacción, un voto no puede colarse después del cierre.
 */
export const castVote = onCall({ region: REGION }, async (request) => {
  const sessionId = requireString(request.data?.sessionId, ELECTION_REJECTIONS.MISSING_SESSION);
  const electionId = requireString(request.data?.electionId, ELECTION_REJECTIONS.ELECTION_NOT_FOUND);
  const voterKey = requireString(request.data?.voterKey, ELECTION_REJECTIONS.VOTER_NOT_FOUND);
  const selections: unknown = request.data?.selections;
  const voteId = voteDocId(electionId, voterKey);
  const voteRef = db.collection('votes').doc(voteId);

  await db.runTransaction(async (tx) => {
    const { view } = await loadSession(tx, sessionId);
    const election = view.elections[electionId];
    if (!election) reject(ELECTION_REJECTIONS.ELECTION_NOT_FOUND, 'not-found');
    if (election.status !== 'Abierta') reject(ELECTION_REJECTIONS.ELECTION_NOT_OPEN);

    const voter = view.members.find((m) => m.key === voterKey);
    if (!voter) reject(ELECTION_REJECTIONS.VOTER_NOT_FOUND, 'permission-denied');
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
