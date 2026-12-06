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

const KEY_ALPHABET = '123456789ABCDEFGHIJKLMNPRSTUVWXYZ';
const randomKey = () => Array.from({ length: 5 }, () => KEY_ALPHABET[Math.floor(Math.random() * KEY_ALPHABET.length)]).join('');

let n = 0;
/** Sesión con votantes v1..vN (no elegibles) y candidatos P, Q, R presentes y elegibles. */
async function seedSession(nVoters = 4) {
  const sessionId = `s${Date.now()}_${n++}`;
  await db.collection('sessions').doc(sessionId).set({ name: 'Test', createdBy: 'test', electionOrder: [] });
  const batch = db.batch();
  for (let i = 1; i <= nVoters; i++) {
    batch.set(db.collection('members').doc(), { name: `V${i}`, key: `${sessionId}V${i}`, status: 'Presente', isEligible: false, sessionId });
  }
  for (const name of ['P', 'Q', 'R']) {
    batch.set(db.collection('members').doc(), { name, key: `${sessionId}${name}`, status: 'Presente', isEligible: true, sessionId });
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
  superadminToken = await idTokenFor('superadmin-test', { role: 'superadmin', username: 'super' });
});

test('doble envío concurrente deja un único documento de voto', async () => {
  const s = await seedSession();
  const e = `${s}_A`;
  await addElection(s, e, 'Presidencia');
  assert.equal((await adminCall('openElection', { sessionId: s, electionId: e })).ok, true);
  const results = await Promise.all([vote(s, e, 'V1', ['P']), vote(s, e, 'V1', ['P']), vote(s, e, 'V1', ['Q'])]);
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
  assert.equal((await vote(s, e, 'V2', ['P'])).reason, 'VOTER_NOT_PRESENT');
  assert.equal((await vote(s, e, 'V1', ['V3'])).reason, 'CANDIDATE_NOT_ELIGIBLE');
  assert.equal((await vote(s, e, 'V1', ['P', 'Q'])).reason, 'INVALID_SELECTIONS');

  await vote(s, e, 'V1', ['P']);
  assert.equal((await adminCall('closeElection', { sessionId: s, electionId: e })).ok, true);
  assert.equal((await vote(s, e, 'V3', ['Q'])).reason, 'ELECTION_NOT_OPEN');
});

test('empate: dos cierres simultáneos crean un único desempate con parentElectionId y round', async () => {
  const s = await seedSession();
  const e = `${s}_A`;
  await addElection(s, e, 'Presidencia');
  await adminCall('openElection', { sessionId: s, electionId: e });
  await Promise.all([vote(s, e, 'V1', ['P']), vote(s, e, 'V2', ['P']), vote(s, e, 'V3', ['Q']), vote(s, e, 'V4', ['Q'])]);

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
  assert.deepEqual([...tb.get('candidates')].sort(), ['P', 'Q']);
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
  await Promise.all([vote(s, a, 'V1', ['P']), vote(s, a, 'V2', ['P']), vote(s, a, 'V3', ['Q']), vote(s, a, 'V4', ['Q'])]);
  await adminCall('closeElection', { sessionId: s, electionId: a });

  // Antes de resolver el desempate se vota B y sale Q.
  await adminCall('openElection', { sessionId: s, electionId: b });
  await Promise.all([vote(s, b, 'V1', ['Q']), vote(s, b, 'V2', ['Q']), vote(s, b, 'V3', ['R'])]);
  await adminCall('closeElection', { sessionId: s, electionId: b });

  const tbId = `${a}_tb1`;
  const opened = await adminCall('openElection', { sessionId: s, electionId: tbId });
  assert.deepEqual(opened.data.eligibleNames, ['P']);
  assert.equal((await vote(s, tbId, 'V1', ['Q'])).reason, 'CANDIDATE_NOT_ELIGIBLE');
  // Q (elegido) sigue pudiendo votar.
  assert.equal((await vote(s, tbId, 'Q', ['P'])).ok, true);
});

test('control de acceso: sin token, votante en operaciones de admin y admin en operaciones de superadmin', async () => {
  const s = await seedSession();
  const e = `${s}_A`;
  await addElection(s, e, 'Presidencia');
  assert.equal((await call('castVote', { electionId: e, selections: ['P'] })).reason, 'UNAUTHENTICATED');
  assert.equal((await call('openElection', { sessionId: s, electionId: e }, await voterToken(s, 'V1'))).reason, 'NOT_ADMIN');
  assert.equal((await adminCall('castVote', { electionId: e, selections: ['P'] })).reason, 'NOT_VOTER');
  assert.equal((await adminCall('deleteSession', { sessionId: s })).reason, 'NOT_SUPERADMIN');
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
  assert.equal((await call('castVote', { electionId: e, selections: ['P'] }, token)).ok, true);
  const myVotes = await call('getMyVotes', {}, token);
  assert.deepEqual(myVotes.data.votes, { [e]: ['P'] });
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
