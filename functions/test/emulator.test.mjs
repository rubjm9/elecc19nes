/**
 * Tests de integración contra Firebase Emulator Suite (Auth + Firestore + Functions).
 * Ejecutar desde functions/:  npm run test:emulator   (requiere Java para el emulador de Firestore).
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';

const PROJECT = process.env.GCLOUD_PROJECT || 'demo-elecc19nes';
const FUNCTIONS = `http://127.0.0.1:5001/${PROJECT}/europe-west1`;
const AUTH_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST;

assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'Ejecuta con firebase emulators:exec (falta FIRESTORE_EMULATOR_HOST)');
assert.ok(AUTH_HOST, 'Ejecuta con firebase emulators:exec --only auth,... (falta FIREBASE_AUTH_EMULATOR_HOST)');
initializeApp({ projectId: PROJECT });
const db = getFirestore();
const auth = getAuth();

const AUTH_REST = `http://${AUTH_HOST}/identitytoolkit.googleapis.com/v1`;
const TOKEN_REST = `http://${AUTH_HOST}/securetoken.googleapis.com/v1/token`;
const API_KEY = 'fake-api-key';

async function postJson(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return res.json();
}

/** ID token del emulador de Auth con los claims indicados (vía custom token). */
async function idTokenFor(uid, claims) {
  const customToken = await auth.createCustomToken(uid, claims);
  const body = await postJson(`${AUTH_REST}/accounts:signInWithCustomToken?key=${API_KEY}`, { token: customToken, returnSecureToken: true });
  return body.idToken;
}

/** Usuario anónimo nuevo, como hace el navegador del votante antes de canjear su clave. */
async function anonymousUser() {
  const body = await postJson(`${AUTH_REST}/accounts:signUp?key=${API_KEY}`, { returnSecureToken: true });
  return { uid: body.localId, idToken: body.idToken, refreshToken: body.refreshToken };
}

/** Renueva el token para que incluya los claims recién asignados. */
async function refreshIdToken(refreshToken) {
  const res = await fetch(`${TOKEN_REST}?key=${API_KEY}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refreshToken }),
  });
  return (await res.json()).id_token;
}

async function call(name, data, idToken) {
  const headers = { 'Content-Type': 'application/json' };
  if (idToken) headers.Authorization = `Bearer ${idToken}`;
  const res = await fetch(`${FUNCTIONS}/${name}`, { method: 'POST', headers, body: JSON.stringify({ data }) });
  const body = await res.json();
  if (body.error) return { ok: false, reason: body.error.details?.reason, error: body.error };
  return { ok: true, data: body.result };
}

let adminToken;
let superadminToken;
let otherAdminToken;
const adminCall = (name, data) => call(name, data, adminToken);

const voterTokens = new Map();
/** Token de votante con los claims que asignaría redeemVoterKey. */
async function voterToken(sessionId, voter) {
  const key = `${sessionId}${voter}`;
  if (!voterTokens.has(key)) {
    const member = (await db.collection('members').where('key', '==', key).get()).docs[0];
    voterTokens.set(key, await idTokenFor(`voter_${member.id}`, { role: 'voter', sessionId, memberId: member.id, voterKey: key }));
  }
  return voterTokens.get(key);
}

/** Id del miembro `name` de la sesión `s` (seedSession los crea con id determinista). */
const mid = (s, name) => `${s}_${name}`;

const KEY_ALPHABET = '123456789ABCDEFGHIJKLMNPRSTUVWXYZ';
const randomKey = () => Array.from({ length: 5 }, () => KEY_ALPHABET[Math.floor(Math.random() * KEY_ALPHABET.length)]).join('');

let n = 0;
/** Sesión con votantes v1..vN (no elegibles) y candidatos P, Q, R presentes y elegibles. */
async function seedSession(nVoters = 4) {
  const sessionId = `s${Date.now()}_${n++}`;
  await db.collection('sessions').doc(sessionId).set({ name: 'Test', createdBy: 'test', electionOrder: [] });
  const batch = db.batch();
  for (let i = 1; i <= nVoters; i++) {
    batch.set(db.collection('members').doc(`${sessionId}_V${i}`), { name: `V${i}`, key: `${sessionId}V${i}`, status: 'Presente', isEligible: false, sessionId });
  }
  for (const name of ['P', 'Q', 'R']) {
    batch.set(db.collection('members').doc(`${sessionId}_${name}`), { name, key: `${sessionId}${name}`, status: 'Presente', isEligible: true, sessionId });
  }
  await batch.commit();
  return sessionId;
}

async function addElection(sessionId, id, name, extra = {}) {
  await db.collection('elections').doc(id).set({ name, description: '', positionsToElect: 1, status: 'Prevista', sessionId, ...extra });
  const order = (await db.collection('sessions').doc(sessionId).get()).get('electionOrder') || [];
  await db.collection('sessions').doc(sessionId).update({ electionOrder: [...order, id] });
}

const vote = async (sessionId, electionId, voter, selections) =>
  call('castVote', { electionId, selections }, await voterToken(sessionId, voter));

before(async () => {
  // Espera a que el emulador de Functions responda.
  for (let i = 0; i < 30; i++) {
    try { await fetch(`${FUNCTIONS}/castVote`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"data":{}}' }); break; } catch { await new Promise((r) => setTimeout(r, 500)); }
  }
  adminToken = await idTokenFor('admin-test', { role: 'admin', username: 'test' });
  otherAdminToken = await idTokenFor('admin-other', { role: 'admin', username: 'otro' });
  superadminToken = await idTokenFor('superadmin-test', { role: 'superadmin', username: 'super' });
});

test('doble envío concurrente deja un único documento de voto', async () => {
  const s = await seedSession();
  const e = `${s}_A`;
  await addElection(s, e, 'Presidencia');
  assert.equal((await adminCall('openElection', { sessionId: s, electionId: e })).ok, true);
  const results = await Promise.all([vote(s, e, 'V1', [mid(s, 'P')]), vote(s, e, 'V1', [mid(s, 'P')]), vote(s, e, 'V1', [mid(s, 'Q')])]);
  assert.ok(results.every((r) => r.ok));
  const docs = await db.collection('votes').where('electionId', '==', e).get();
  assert.equal(docs.size, 1);
  assert.equal(docs.docs[0].id, `${e}_${s}V1`);
});

test('rechaza votante no presente, candidato fuera del censo y voto tras el cierre', async () => {
  const s = await seedSession();
  const e = `${s}_A`;
  await addElection(s, e, 'Presidencia');
  await adminCall('openElection', { sessionId: s, electionId: e });

  const v2 = (await db.collection('members').where('key', '==', `${s}V2`).get()).docs[0];
  await v2.ref.update({ status: 'Invitado' });
  assert.equal((await vote(s, e, 'V2', [mid(s, 'P')])).reason, 'VOTER_NOT_PRESENT');
  assert.equal((await vote(s, e, 'V1', [mid(s, 'V3')])).reason, 'CANDIDATE_NOT_ELIGIBLE');
  assert.equal((await vote(s, e, 'V1', [mid(s, 'P'), mid(s, 'Q')])).reason, 'INVALID_SELECTIONS');

  await vote(s, e, 'V1', [mid(s, 'P')]);
  assert.equal((await adminCall('closeElection', { sessionId: s, electionId: e })).ok, true);
  assert.equal((await vote(s, e, 'V3', [mid(s, 'Q')])).reason, 'ELECTION_NOT_OPEN');
});

test('empate: dos cierres simultáneos crean un único desempate con parentElectionId y round', async () => {
  const s = await seedSession();
  const e = `${s}_A`;
  await addElection(s, e, 'Presidencia');
  await adminCall('openElection', { sessionId: s, electionId: e });
  await Promise.all([vote(s, e, 'V1', [mid(s, 'P')]), vote(s, e, 'V2', [mid(s, 'P')]), vote(s, e, 'V3', [mid(s, 'Q')]), vote(s, e, 'V4', [mid(s, 'Q')])]);

  const closes = await Promise.all([
    adminCall('closeElection', { sessionId: s, electionId: e }),
    adminCall('closeElection', { sessionId: s, electionId: e }),
  ]);
  assert.ok(closes.every((c) => c.ok));
  const tbs = await db.collection('elections').where('parentElectionId', '==', e).get();
  assert.equal(tbs.size, 1);
  const tb = tbs.docs[0];
  assert.equal(tb.id, `${e}_tb1`);
  assert.equal(tb.get('round'), 1);
  assert.deepEqual([...tb.get('candidates')].sort(), [mid(s, 'P'), mid(s, 'Q')]);
  const order = (await db.collection('sessions').doc(s).get()).get('electionOrder');
  assert.deepEqual(order, [e, tb.id]);
});

test('quien sale elegido en otra elección deja de ser elegible en el desempate pendiente, pero sigue votando', async () => {
  const s = await seedSession();
  const a = `${s}_A`;
  const b = `${s}_B`;
  await addElection(s, a, 'Presidencia');
  await addElection(s, b, 'Secretaría');
  await adminCall('openElection', { sessionId: s, electionId: a });
  await Promise.all([vote(s, a, 'V1', [mid(s, 'P')]), vote(s, a, 'V2', [mid(s, 'P')]), vote(s, a, 'V3', [mid(s, 'Q')]), vote(s, a, 'V4', [mid(s, 'Q')])]);
  await adminCall('closeElection', { sessionId: s, electionId: a });

  // Antes de resolver el desempate se vota B y sale Q.
  await adminCall('openElection', { sessionId: s, electionId: b });
  await Promise.all([vote(s, b, 'V1', [mid(s, 'Q')]), vote(s, b, 'V2', [mid(s, 'Q')]), vote(s, b, 'V3', [mid(s, 'R')])]);
  await adminCall('closeElection', { sessionId: s, electionId: b });

  const tbId = `${a}_tb1`;
  const opened = await adminCall('openElection', { sessionId: s, electionId: tbId });
  assert.deepEqual(opened.data.eligibleIds, [mid(s, 'P')]);
  assert.deepEqual((await db.collection('elections').doc(tbId).get()).get('candidateNames'), { [mid(s, 'P')]: 'P' });
  assert.equal((await vote(s, tbId, 'V1', [mid(s, 'Q')])).reason, 'CANDIDATE_NOT_ELIGIBLE');
  // Q (elegido) sigue pudiendo votar.
  assert.equal((await vote(s, tbId, 'Q', [mid(s, 'P')])).ok, true);
});

test('control de acceso: sin token, votante en operaciones de admin y admin en operaciones de superadmin', async () => {
  const s = await seedSession();
  const e = `${s}_A`;
  await addElection(s, e, 'Presidencia');
  assert.equal((await call('castVote', { electionId: e, selections: [mid(s, 'P')] })).reason, 'UNAUTHENTICATED');
  assert.equal((await call('openElection', { sessionId: s, electionId: e }, await voterToken(s, 'V1'))).reason, 'NOT_ADMIN');
  assert.equal((await adminCall('castVote', { electionId: e, selections: [mid(s, 'P')] })).reason, 'NOT_VOTER');
  assert.equal((await adminCall('deleteSession', { sessionId: s })).reason, 'NOT_SUPERADMIN');
  // Un administrador solo gestiona sus sesiones (createdBy == username); el superadmin, todas.
  const foreign = (name, data) => call(name, data, otherAdminToken);
  assert.equal((await foreign('openElection', { sessionId: s, electionId: e })).reason, 'SESSION_FORBIDDEN');
  assert.equal((await foreign('closeElection', { sessionId: s, electionId: e })).reason, 'SESSION_FORBIDDEN');
  assert.equal((await foreign('reorderElections', { sessionId: s, electionIds: [e] })).reason, 'SESSION_FORBIDDEN');
  assert.equal((await call('openElection', { sessionId: s, electionId: e }, superadminToken)).ok, true);
  assert.equal((await call('deleteSession', { sessionId: s }, superadminToken)).ok, true);
  assert.equal((await db.collection('sessions').doc(s).get()).exists, false);
  assert.equal((await db.collection('members').where('sessionId', '==', s).get()).size, 0);
});

test('redeemVoterKey: canje de clave, claims de votante y voto con la identidad del token', async () => {
  const s = await seedSession();
  const e = `${s}_A`;
  await addElection(s, e, 'Presidencia');
  await adminCall('openElection', { sessionId: s, electionId: e });
  const key = randomKey();
  const memberRef = db.collection('members').doc();
  await memberRef.set({ name: 'Nuevo', key, status: 'Invitado', isEligible: false, sessionId: s });

  const user = await anonymousUser();
  // Sin acreditar: no se asignan claims.
  const notYet = await call('redeemVoterKey', { key: key.toLowerCase() }, user.idToken);
  assert.equal(notYet.ok, true);
  assert.equal(notYet.data.accredited, false);
  assert.equal((await auth.getUser(user.uid)).customClaims?.role, undefined);

  await memberRef.update({ status: 'Presente' });
  const redeemed = await call('redeemVoterKey', { key }, user.idToken);
  assert.deepEqual(redeemed.data, { accredited: true, sessionId: s, memberId: memberRef.id, voterKey: key });
  assert.deepEqual((await auth.getUser(user.uid)).customClaims, { role: 'voter', sessionId: s, memberId: memberRef.id, voterKey: key });

  const token = await refreshIdToken(user.refreshToken);
  assert.equal((await call('castVote', { electionId: e, selections: [mid(s, 'P')] }, token)).ok, true);
  const myVotes = await call('getMyVotes', {}, token);
  assert.deepEqual(myVotes.data.votes, { [e]: [mid(s, 'P')] });
  // El voto queda a nombre de la clave del token, no de lo que envíe el cliente.
  assert.equal((await db.collection('votes').doc(`${e}_${key}`).get()).get('voterKey'), key);
});

test('redeemVoterKey: claves inválidas y límite de intentos por usuario', async () => {
  const user = await anonymousUser();
  assert.equal((await call('redeemVoterKey', { key: 'ZZ' }, user.idToken)).reason, 'INVALID_KEY');
  let last;
  for (let i = 0; i < 12; i++) {
    last = await call('redeemVoterKey', { key: 'ZZZZZ' }, user.idToken);
  }
  assert.equal(last.reason, 'RATE_LIMITED');
  assert.equal((await call('redeemVoterKey', { key: 'ZZZZZ' })).reason, 'UNAUTHENTICATED');
});

test('reorderElections: solo se mueven las Prevista; las abiertas/cerradas conservan su posición', async () => {
  const s = await seedSession();
  const [a, b, c] = [`${s}_A`, `${s}_B`, `${s}_C`];
  await addElection(s, a, 'Presidencia');
  await addElection(s, b, 'Secretaría');
  await addElection(s, c, 'Tesorería');
  await adminCall('openElection', { sessionId: s, electionId: a });

  // A está abierta (posición 0): moverla es rechazado y el orden no cambia.
  assert.equal((await adminCall('reorderElections', { sessionId: s, electionIds: [c, b, a] })).reason, 'ORDER_LOCKED');
  assert.equal((await adminCall('reorderElections', { sessionId: s, electionIds: [a, b] })).reason, 'INVALID_ORDER');
  assert.equal((await adminCall('reorderElections', { sessionId: s, electionIds: [a, b, 'otra'] })).reason, 'INVALID_ORDER');
  assert.deepEqual((await db.collection('sessions').doc(s).get()).get('electionOrder'), [a, b, c]);

  assert.equal((await adminCall('reorderElections', { sessionId: s, electionIds: [a, c, b] })).ok, true);
  assert.deepEqual((await db.collection('sessions').doc(s).get()).get('electionOrder'), [a, c, b]);
});

test('deleteMember borra al miembro y sus votos; solo el superadmin', async () => {
  const s = await seedSession();
  const e = `${s}_A`;
  await addElection(s, e, 'Presidencia');
  await adminCall('openElection', { sessionId: s, electionId: e });
  await vote(s, e, 'V1', [mid(s, 'P')]);
  await vote(s, e, 'V2', [mid(s, 'P')]);

  assert.equal((await adminCall('deleteMember', { memberId: mid(s, 'V1') })).reason, 'NOT_SUPERADMIN');
  const res = await call('deleteMember', { memberId: mid(s, 'V1') }, superadminToken);
  assert.deepEqual(res.data, { votes: 1, deleted: true });
  assert.equal((await db.collection('members').doc(mid(s, 'V1')).get()).exists, false);
  const left = await db.collection('votes').where('electionId', '==', e).get();
  assert.deepEqual(left.docs.map((d) => d.id), [`${e}_${s}V2`]);
});

test('allocateVoterKeys devuelve claves únicas que no existen en ningún miembro', async () => {
  const s = await seedSession();
  const res = await adminCall('allocateVoterKeys', { count: 200 });
  assert.equal(res.ok, true);
  assert.equal(new Set(res.data.keys).size, 200);
  assert.ok(res.data.keys.every((k) => /^[1-9A-Z]{5}$/.test(k)));
  const taken = await db.collection('members').where('key', 'in', res.data.keys.slice(0, 30)).get();
  assert.equal(taken.size, 0);
  assert.equal((await adminCall('allocateVoterKeys', { count: 0 })).reason, 'INVALID_COUNT');
  assert.equal((await adminCall('allocateVoterKeys', { count: 5000 })).reason, 'INVALID_COUNT');
  assert.equal((await call('allocateVoterKeys', { count: 5 }, await voterToken(s, 'V1'))).reason, 'NOT_ADMIN');
});

test('deleteSession borra más de 500 documentos sin fallar', async () => {
  const s = await seedSession(1);
  const e = `${s}_A`;
  await addElection(s, e, 'Presidencia');
  for (let start = 0; start < 1200; start += 400) {
    const batch = db.batch();
    for (let i = start; i < Math.min(start + 400, 1200); i++) {
      batch.set(db.collection('votes').doc(`${e}_K${i}`), { voterKey: `K${i}`, electionId: e, sessionId: s, selections: [mid(s, 'P')] });
    }
    await batch.commit();
  }
  const res = await call('deleteSession', { sessionId: s }, superadminToken);
  assert.equal(res.ok, true);
  assert.equal(res.data.votes, 1200);
  assert.equal((await db.collection('votes').where('sessionId', '==', s).get()).size, 0);
  assert.equal((await db.collection('elections').where('sessionId', '==', s).get()).size, 0);
  assert.equal((await db.collection('members').where('sessionId', '==', s).get()).size, 0);
});

test('compatibilidad con datos antiguos: censo y votos por nombre se leen como ids', async () => {
  const s = await seedSession();
  const e = `${s}_A`;
  // Elección abierta con el formato antiguo (nombres) y un voto antiguo con nombres.
  await addElection(s, e, 'Presidencia', { status: 'Abierta', eligibleNames: ['P', 'Q'] });
  await db.collection('votes').doc(`${e}_${s}V2`).set({ voterKey: `${s}V2`, electionId: e, sessionId: s, selections: ['P'] });

  // El votante envía un nombre antiguo y el servidor lo guarda como id.
  assert.equal((await vote(s, e, 'V1', ['P'])).ok, true);
  assert.deepEqual((await db.collection('votes').doc(`${e}_${s}V1`).get()).get('selections'), [mid(s, 'P')]);
  assert.equal((await vote(s, e, 'V3', ['R'])).reason, 'CANDIDATE_NOT_ELIGIBLE');

  // Al cerrar, el recuento junta ids y nombres antiguos y el resultado queda con ids.
  assert.equal((await adminCall('closeElection', { sessionId: s, electionId: e })).ok, true);
  const result = (await db.collection('elections').doc(e).get()).get('result');
  assert.deepEqual(result.electedIds, [mid(s, 'P')]);
  assert.deepEqual(result.tally[0], { id: mid(s, 'P'), votes: 2 });
});
