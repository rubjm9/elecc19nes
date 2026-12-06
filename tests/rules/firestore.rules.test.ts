/**
 * Tests de firestore.rules contra el emulador de Firestore.
 * Ejecutar con:  npm run test:rules   (firebase emulators:exec; requiere Java).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, test } from 'vitest';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';

let env: RulesTestEnvironment;

const S1 = 'session1';
const S2 = 'session2';
const VOTER = { role: 'voter', sessionId: S1, memberId: 'm1', voterKey: 'AAAAA' };

const admin = () => env.authenticatedContext('admin-uid', { role: 'admin', username: 'ana' }).firestore();
const superadmin = () => env.authenticatedContext('super-uid', { role: 'superadmin' }).firestore();
const voter = () => env.authenticatedContext('voter-uid', VOTER).firestore();
const anonymousNoClaims = () => env.authenticatedContext('anon-uid', {}).firestore();
const nobody = () => env.unauthenticatedContext().firestore();

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-elecc19nes-rules',
    firestore: { rules: readFileSync(resolve(__dirname, '../../firestore.rules'), 'utf8'), host, port: Number(port) },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, 'sessions', S1), { name: 'Sesión 1', createdBy: 'ana', electionOrder: ['e1'] });
    await setDoc(doc(db, 'sessions', S2), { name: 'Sesión 2', createdBy: 'otro', electionOrder: [] });
    await setDoc(doc(db, 'members', 'm1'), { name: 'Votante', key: 'AAAAA', status: 'Presente', isEligible: true, sessionId: S1 });
    await setDoc(doc(db, 'members', 'm2'), { name: 'Otra', key: 'BBBBB', status: 'Presente', isEligible: true, sessionId: S1 });
    await setDoc(doc(db, 'elections', 'e1'), { name: 'Presidencia', description: '', positionsToElect: 1, status: 'Abierta', sessionId: S1, eligibleNames: ['Votante', 'Otra'] });
    await setDoc(doc(db, 'elections', 'e2'), { name: 'Otra sesión', description: '', positionsToElect: 1, status: 'Prevista', sessionId: S2 });
    await setDoc(doc(db, 'votes', 'e1_AAAAA'), { voterKey: 'AAAAA', electionId: 'e1', sessionId: S1, selections: ['Otra'] });
    await setDoc(doc(db, 'admins', 'legacy'), { username: 'admin', pass: '$2a$10$hash', role: 'manager', name: 'Admin' });
  });
});

describe('admins (colección antigua)', () => {
  test('nadie la lee ni la escribe desde el cliente, ni siquiera un superadmin', async () => {
    await assertFails(getDoc(doc(nobody(), 'admins', 'legacy')));
    await assertFails(getDocs(collection(admin(), 'admins')));
    await assertFails(getDoc(doc(superadmin(), 'admins', 'legacy')));
    await assertFails(setDoc(doc(superadmin(), 'admins', 'nuevo'), { username: 'x', pass: 'y' }));
  });
});

describe('votes', () => {
  test('ningún cliente puede escribir votos (solo la Cloud Function castVote)', async () => {
    const data = { voterKey: 'AAAAA', electionId: 'e1', sessionId: S1, selections: ['Otra'] };
    await assertFails(setDoc(doc(voter(), 'votes', 'e1_AAAAA'), data));
    await assertFails(addDoc(collection(voter(), 'votes'), data));
    await assertFails(setDoc(doc(admin(), 'votes', 'e1_AAAAA'), data));
    await assertFails(deleteDoc(doc(superadmin(), 'votes', 'e1_AAAAA')));
    await assertFails(setDoc(doc(nobody(), 'votes', 'x'), data));
  });

  test('solo los administradores leen votos; un votante no puede leer ni el suyo', async () => {
    await assertSucceeds(getDocs(query(collection(admin(), 'votes'), where('sessionId', '==', S1))));
    await assertFails(getDoc(doc(voter(), 'votes', 'e1_AAAAA')));
    await assertFails(getDocs(query(collection(voter(), 'votes'), where('sessionId', '==', S1))));
    await assertFails(getDoc(doc(nobody(), 'votes', 'e1_AAAAA')));
  });
});

describe('members', () => {
  test('el votante solo lee su propio documento; no puede listar el censo ni buscar claves', async () => {
    await assertSucceeds(getDoc(doc(voter(), 'members', 'm1')));
    await assertFails(getDoc(doc(voter(), 'members', 'm2')));
    await assertFails(getDocs(query(collection(voter(), 'members'), where('sessionId', '==', S1))));
    await assertFails(getDocs(query(collection(anonymousNoClaims(), 'members'), where('key', '==', 'BBBBB'))));
    await assertFails(getDoc(doc(nobody(), 'members', 'm1')));
  });

  test('el votante no puede acreditarse ni modificar su documento', async () => {
    await assertFails(updateDoc(doc(voter(), 'members', 'm1'), { status: 'Presente' }));
    await assertFails(updateDoc(doc(voter(), 'members', 'm1'), { isEligible: false }));
  });

  test('los administradores gestionan el censo; borrar solo el superadmin', async () => {
    await assertSucceeds(getDocs(query(collection(admin(), 'members'), where('sessionId', '==', S1))));
    await assertSucceeds(updateDoc(doc(admin(), 'members', 'm2'), { status: 'Invitado' }));
    await assertSucceeds(addDoc(collection(admin(), 'members'), { name: 'N', email: null, key: 'CCCCC', status: 'Invitado', isEligible: true, sessionId: S1 }));
    await assertFails(updateDoc(doc(admin(), 'members', 'm2'), { sessionId: S2 }));
    await assertFails(updateDoc(doc(admin(), 'members', 'm2'), { status: 'Elegido' }));
    await assertFails(deleteDoc(doc(admin(), 'members', 'm2')));
    await assertSucceeds(deleteDoc(doc(superadmin(), 'members', 'm2')));
  });
});

describe('sessions', () => {
  test('el votante lee solo su sesión; no lista ni escribe sesiones', async () => {
    await assertSucceeds(getDoc(doc(voter(), 'sessions', S1)));
    await assertFails(getDoc(doc(voter(), 'sessions', S2)));
    await assertFails(getDocs(collection(voter(), 'sessions')));
    await assertFails(updateDoc(doc(voter(), 'sessions', S1), { electionOrder: [] }));
    await assertFails(getDoc(doc(anonymousNoClaims(), 'sessions', S1)));
  });

  test('los administradores crean, listan y reordenan; el borrado va por Cloud Function', async () => {
    await assertSucceeds(getDocs(collection(admin(), 'sessions')));
    await assertSucceeds(addDoc(collection(admin(), 'sessions'), { name: 'Nueva', createdBy: 'ana' }));
    await assertSucceeds(updateDoc(doc(admin(), 'sessions', S1), { electionOrder: ['e1', 'x'] }));
    await assertFails(updateDoc(doc(admin(), 'sessions', S1), { createdBy: 'otro' }));
    await assertFails(deleteDoc(doc(superadmin(), 'sessions', S1)));
  });
});

describe('elections', () => {
  test('el votante lee las elecciones de su sesión filtrando por sessionId, no las de otras', async () => {
    await assertSucceeds(getDoc(doc(voter(), 'elections', 'e1')));
    await assertSucceeds(getDocs(query(collection(voter(), 'elections'), where('sessionId', '==', S1))));
    await assertFails(getDoc(doc(voter(), 'elections', 'e2')));
    await assertFails(getDocs(collection(voter(), 'elections')));
    await assertFails(updateDoc(doc(voter(), 'elections', 'e1'), { name: 'X' }));
  });

  test('los administradores crean elecciones solo en Prevista y sin campos autoritativos', async () => {
    const base = { name: 'Secretaría', description: '', positionsToElect: 1, sessionId: S1 };
    await assertSucceeds(addDoc(collection(admin(), 'elections'), { ...base, status: 'Prevista' }));
    await assertSucceeds(addDoc(collection(admin(), 'elections'), { ...base, status: 'Prevista', candidates: ['Votante', 'Otra'], parentElectionId: 'e1' }));
    await assertFails(addDoc(collection(admin(), 'elections'), { ...base, status: 'Abierta' }));
    await assertFails(addDoc(collection(admin(), 'elections'), { ...base, status: 'Prevista', eligibleNames: ['Votante'] }));
    await assertFails(addDoc(collection(admin(), 'elections'), { ...base, status: 'Prevista', result: { electedNames: ['Votante'] } }));
    await assertFails(addDoc(collection(admin(), 'elections'), { ...base, status: 'Prevista', sessionId: 'no-existe' }));
  });

  test('ni siquiera un administrador cambia estado, censo, resultado o vínculos desde el cliente', async () => {
    await assertSucceeds(updateDoc(doc(admin(), 'elections', 'e1'), { name: 'Presidencia (renombrada)', description: 'x' }));
    await assertFails(updateDoc(doc(admin(), 'elections', 'e1'), { status: 'Cerrada' }));
    await assertFails(updateDoc(doc(admin(), 'elections', 'e2'), { status: 'Abierta' }));
    await assertFails(updateDoc(doc(admin(), 'elections', 'e1'), { result: { electedNames: ['Otra'] } }));
    await assertFails(updateDoc(doc(admin(), 'elections', 'e1'), { eligibleNames: ['Otra'] }));
    await assertFails(updateDoc(doc(admin(), 'elections', 'e1'), { candidates: ['Otra'] }));
    await assertFails(updateDoc(doc(admin(), 'elections', 'e1'), { parentElectionId: 'e2', round: 2 }));
    await assertFails(updateDoc(doc(admin(), 'elections', 'e1'), { sessionId: S2 }));
    await assertFails(deleteDoc(doc(superadmin(), 'elections', 'e1')));
  });
});

describe('otras colecciones', () => {
  test('rateLimits y colecciones desconocidas están cerradas', async () => {
    await assertFails(getDoc(doc(superadmin(), 'rateLimits', 'uid_x')));
    await assertFails(setDoc(doc(admin(), 'rateLimits', 'uid_x'), { count: 0 }));
    await assertFails(setDoc(doc(admin(), 'loquesea', 'x'), { a: 1 }));
  });
});
