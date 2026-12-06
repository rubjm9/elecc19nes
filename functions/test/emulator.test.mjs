/**
 * Tests de integración contra Firebase Emulator Suite (Firestore + Functions).
 * Ejecutar desde functions/:  npm run test:emulator   (requiere Java para el emulador de Firestore).
 */
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';

const PROJECT = process.env.GCLOUD_PROJECT || 'demo-elecc19nes';
const FUNCTIONS = `http://127.0.0.1:5001/${PROJECT}/europe-west1`;

assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'Ejecuta con firebase emulators:exec (falta FIRESTORE_EMULATOR_HOST)');
initializeApp({ projectId: PROJECT });
const db = getFirestore();

async function call(name, data) {
  const res = await fetch(`${FUNCTIONS}/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data }),
  });
  const body = await res.json();
  if (body.error) return { ok: false, reason: body.error.details?.reason, error: body.error };
  return { ok: true, data: body.result };
}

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

const vote = (sessionId, electionId, voter, selections) =>
  call('castVote', { sessionId, electionId, voterKey: `${sessionId}${voter}`, selections });

before(async () => {
  // Espera a que el emulador de Functions responda.
  for (let i = 0; i < 30; i++) {
    try { await fetch(`${FUNCTIONS}/castVote`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{"data":{}}' }); return; } catch { await new Promise((r) => setTimeout(r, 500)); }
  }
});

test('doble envío concurrente deja un único documento de voto', async () => {
  const s = await seedSession();
  const e = `${s}_A`;
  await addElection(s, e, 'Presidencia');
  assert.equal((await call('openElection', { sessionId: s, electionId: e })).ok, true);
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
  await call('openElection', { sessionId: s, electionId: e });

  const v2 = (await db.collection('members').where('key', '==', `${s}V2`).get()).docs[0];
  await v2.ref.update({ status: 'Invitado' });
  assert.equal((await vote(s, e, 'V2', ['P'])).reason, 'VOTER_NOT_PRESENT');
  assert.equal((await vote(s, e, 'V1', ['V3'])).reason, 'CANDIDATE_NOT_ELIGIBLE');
  assert.equal((await vote(s, e, 'V1', ['P', 'Q'])).reason, 'INVALID_SELECTIONS');

  await vote(s, e, 'V1', ['P']);
  assert.equal((await call('closeElection', { sessionId: s, electionId: e })).ok, true);
  assert.equal((await vote(s, e, 'V3', ['Q'])).reason, 'ELECTION_NOT_OPEN');
});

test('empate: dos cierres simultáneos crean un único desempate con parentElectionId y round', async () => {
  const s = await seedSession();
  const e = `${s}_A`;
  await addElection(s, e, 'Presidencia');
  await call('openElection', { sessionId: s, electionId: e });
  await Promise.all([vote(s, e, 'V1', ['P']), vote(s, e, 'V2', ['P']), vote(s, e, 'V3', ['Q']), vote(s, e, 'V4', ['Q'])]);

  const closes = await Promise.all([
    call('closeElection', { sessionId: s, electionId: e }),
    call('closeElection', { sessionId: s, electionId: e }),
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
  await call('openElection', { sessionId: s, electionId: a });
  await Promise.all([vote(s, a, 'V1', ['P']), vote(s, a, 'V2', ['P']), vote(s, a, 'V3', ['Q']), vote(s, a, 'V4', ['Q'])]);
  await call('closeElection', { sessionId: s, electionId: a });

  // Antes de resolver el desempate se vota B y sale Q.
  await call('openElection', { sessionId: s, electionId: b });
  await Promise.all([vote(s, b, 'V1', ['Q']), vote(s, b, 'V2', ['Q']), vote(s, b, 'V3', ['R'])]);
  await call('closeElection', { sessionId: s, electionId: b });

  const tbId = `${a}_tb1`;
  const opened = await call('openElection', { sessionId: s, electionId: tbId });
  assert.deepEqual(opened.data.eligibleNames, ['P']);
  assert.equal((await vote(s, tbId, 'V1', ['Q'])).reason, 'CANDIDATE_NOT_ELIGIBLE');
  // Q (elegido) sigue pudiendo votar.
  assert.equal((await vote(s, tbId, 'Q', ['P'])).ok, true);
});
