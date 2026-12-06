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

// `ana` administra S1 y `otro` administra S2 (createdBy == claim username).
const ana = () => env.authenticatedContext('admin-uid', { role: 'admin', username: 'ana' }).firestore();
const otro = () => env.authenticatedContext('admin2-uid', { role: 'admin', username: 'otro' }).firestore();
// Un admin sin claim `username` se identifica por su email.
const byEmail = () => env.authenticatedContext('admin3-uid', { role: 'admin', email: 'ana' }).firestore();
const superadmin = () => env.authenticatedContext('super-uid', { role: 'superadmin', username: 'root' }).firestore();
const voter = () => env.authenticatedContext('voter-uid', VOTER).firestore();
const anonymousNoClaims = () => env.authenticatedContext('anon-uid', {}).firestore();
const nobody = () => env.unauthenticatedContext().firestore();

const ownVotesQuery = (db: ReturnType<typeof ana>, sessionId: string) =>
  getDocs(query(collection(db, 'votes'), where('sessionId', '==', sessionId)));
const membersQuery = (db: ReturnType<typeof ana>, sessionId: string) =>
  getDocs(query(collection(db, 'members'), where('sessionId', '==', sessionId)));
const electionsQuery = (db: ReturnType<typeof ana>, sessionId: string) =>
  getDocs(query(collection(db, 'elections'), where('sessionId', '==', sessionId)));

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
    await setDoc(doc(db, 'members', 'm3'), { name: 'Ajena', key: 'CCCCC', status: 'Presente', isEligible: true, sessionId: S2 });
    await setDoc(doc(db, 'elections', 'e1'), {
      name: 'Presidencia', description: '', positionsToElect: 1, status: 'Abierta', sessionId: S1,
      eligibleIds: ['m1', 'm2'], candidateNames: { m1: 'Votante', m2: 'Otra' },
    });
    await setDoc(doc(db, 'elections', 'e2'), { name: 'Otra sesión', description: '', positionsToElect: 1, status: 'Prevista', sessionId: S2 });
    await setDoc(doc(db, 'elections', 'e3'), { name: 'Pendiente', description: '', positionsToElect: 1, status: 'Prevista', sessionId: S1 });
    await setDoc(doc(db, 'votes', 'e1_AAAAA'), { voterKey: 'AAAAA', electionId: 'e1', sessionId: S1, selections: ['m2'] });
    await setDoc(doc(db, 'votes', 'e2_CCCCC'), { voterKey: 'CCCCC', electionId: 'e2', sessionId: S2, selections: ['m3'] });
    await setDoc(doc(db, 'admins', 'legacy'), { username: 'admin', pass: '$2a$10$hash', role: 'manager', name: 'Admin' });
  });
});

describe('admins (colección antigua)', () => {
  test('nadie la lee ni la escribe desde el cliente, ni siquiera un superadmin', async () => {
    await assertFails(getDoc(doc(nobody(), 'admins', 'legacy')));
    await assertFails(getDocs(collection(ana(), 'admins')));
    await assertFails(getDoc(doc(superadmin(), 'admins', 'legacy')));
    await assertFails(setDoc(doc(superadmin(), 'admins', 'nuevo'), { username: 'x', pass: 'y' }));
  });
});

describe('votes', () => {
  test('ningún cliente puede escribir votos (solo la Cloud Function castVote)', async () => {
    const data = { voterKey: 'AAAAA', electionId: 'e1', sessionId: S1, selections: ['m2'] };
    await assertFails(setDoc(doc(voter(), 'votes', 'e1_AAAAA'), data));
    await assertFails(addDoc(collection(voter(), 'votes'), data));
    await assertFails(setDoc(doc(ana(), 'votes', 'e1_AAAAA'), data));
    await assertFails(deleteDoc(doc(superadmin(), 'votes', 'e1_AAAAA')));
    await assertFails(setDoc(doc(nobody(), 'votes', 'x'), data));
  });

  test('un administrador solo lee los votos de sus sesiones; el superadmin, todos', async () => {
    await assertSucceeds(ownVotesQuery(ana(), S1));
    await assertSucceeds(getDoc(doc(ana(), 'votes', 'e1_AAAAA')));
    await assertFails(ownVotesQuery(ana(), S2));
    await assertFails(getDoc(doc(ana(), 'votes', 'e2_CCCCC')));
    await assertFails(getDocs(collection(ana(), 'votes')));
    await assertSucceeds(ownVotesQuery(otro(), S2));
    await assertSucceeds(ownVotesQuery(superadmin(), S1));
    await assertSucceeds(ownVotesQuery(superadmin(), S2));
  });

  test('un votante no puede leer votos, ni siquiera el suyo', async () => {
    await assertFails(getDoc(doc(voter(), 'votes', 'e1_AAAAA')));
    await assertFails(ownVotesQuery(voter(), S1));
    await assertFails(getDoc(doc(nobody(), 'votes', 'e1_AAAAA')));
  });
});

describe('members', () => {
  test('el votante solo lee su propio documento; no puede listar el censo ni buscar claves', async () => {
    await assertSucceeds(getDoc(doc(voter(), 'members', 'm1')));
    await assertFails(getDoc(doc(voter(), 'members', 'm2')));
    await assertFails(membersQuery(voter(), S1));
    await assertFails(getDocs(query(collection(anonymousNoClaims(), 'members'), where('key', '==', 'BBBBB'))));
    await assertFails(getDoc(doc(nobody(), 'members', 'm1')));
  });

  test('el votante no puede acreditarse ni modificar su documento', async () => {
    await assertFails(updateDoc(doc(voter(), 'members', 'm1'), { status: 'Presente' }));
    await assertFails(updateDoc(doc(voter(), 'members', 'm1'), { isEligible: false }));
  });

  test('el administrador gestiona el censo de sus sesiones', async () => {
    await assertSucceeds(membersQuery(ana(), S1));
    await assertSucceeds(updateDoc(doc(ana(), 'members', 'm2'), { status: 'Invitado' }));
    await assertSucceeds(updateDoc(doc(ana(), 'members', 'm2'), { isEligible: false }));
    await assertSucceeds(addDoc(collection(ana(), 'members'), { name: 'N', email: null, key: 'DDDDD', status: 'Invitado', isEligible: true, sessionId: S1, createdAt: new Date() }));
    await assertSucceeds(addDoc(collection(ana(), 'members'), { name: 'N2', email: 'n@x.es', key: 'EEEEE', status: 'Invitado', isEligible: true, sessionId: S1 }));
    await assertFails(updateDoc(doc(ana(), 'members', 'm2'), { sessionId: S2 }));
    await assertFails(updateDoc(doc(ana(), 'members', 'm2'), { status: 'Elegido' }));
  });

  test('un administrador no toca el censo de sesiones ajenas', async () => {
    await assertFails(membersQuery(ana(), S2));
    await assertFails(getDoc(doc(ana(), 'members', 'm3')));
    await assertFails(updateDoc(doc(ana(), 'members', 'm3'), { status: 'Invitado' }));
    await assertFails(addDoc(collection(ana(), 'members'), { name: 'N', email: null, key: 'DDDDD', status: 'Invitado', isEligible: true, sessionId: S2 }));
    await assertFails(addDoc(collection(ana(), 'members'), { name: 'N', email: null, key: 'DDDDD', status: 'Invitado', isEligible: true, sessionId: 'no-existe' }));
    // El superadmin sí.
    await assertSucceeds(membersQuery(superadmin(), S2));
    await assertSucceeds(updateDoc(doc(superadmin(), 'members', 'm3'), { status: 'Invitado' }));
  });

  test('el censo no admite campos ajenos ni claves de otro tipo', async () => {
    const base = { name: 'N', email: null, key: 'DDDDD', status: 'Invitado', isEligible: true, sessionId: S1 };
    await assertFails(addDoc(collection(ana(), 'members'), { ...base, extra: 1 }));
    await assertFails(addDoc(collection(ana(), 'members'), { ...base, key: 123 }));
    await assertFails(addDoc(collection(ana(), 'members'), { ...base, isEligible: 'si' }));
    await assertFails(updateDoc(doc(ana(), 'members', 'm2'), { extra: 1 }));
  });

  test('borrar un miembro solo se puede con el callable deleteMember (que borra también sus votos)', async () => {
    await assertFails(deleteDoc(doc(ana(), 'members', 'm2')));
    await assertFails(deleteDoc(doc(superadmin(), 'members', 'm2')));
  });
});

describe('sessions', () => {
  test('el votante lee solo su sesión; no lista ni escribe sesiones', async () => {
    await assertSucceeds(getDoc(doc(voter(), 'sessions', S1)));
    await assertFails(getDoc(doc(voter(), 'sessions', S2)));
    await assertFails(getDocs(collection(voter(), 'sessions')));
    await assertFails(updateDoc(doc(voter(), 'sessions', S1), { name: 'X' }));
    await assertFails(getDoc(doc(anonymousNoClaims(), 'sessions', S1)));
  });

  test('un administrador solo ve sus sesiones y la consulta debe filtrar por createdBy', async () => {
    await assertSucceeds(getDoc(doc(ana(), 'sessions', S1)));
    await assertFails(getDoc(doc(ana(), 'sessions', S2)));
    await assertSucceeds(getDocs(query(collection(ana(), 'sessions'), where('createdBy', '==', 'ana'))));
    await assertFails(getDocs(query(collection(ana(), 'sessions'), where('createdBy', '==', 'otro'))));
    await assertFails(getDocs(collection(ana(), 'sessions')));
    // Sin claim username se usa el email.
    await assertSucceeds(getDocs(query(collection(byEmail(), 'sessions'), where('createdBy', '==', 'ana'))));
  });

  test('el superadmin lista y lee todas', async () => {
    await assertSucceeds(getDocs(collection(superadmin(), 'sessions')));
    await assertSucceeds(getDoc(doc(superadmin(), 'sessions', S2)));
  });

  test('un administrador solo crea sesiones a su nombre y con campos válidos', async () => {
    await assertSucceeds(addDoc(collection(ana(), 'sessions'), { name: 'Nueva', createdBy: 'ana' }));
    await assertFails(addDoc(collection(ana(), 'sessions'), { name: 'Nueva', createdBy: 'otro' }));
    await assertFails(addDoc(collection(ana(), 'sessions'), { name: 'Nueva', createdBy: 'ana', electionOrder: ['x'] }));
    await assertFails(addDoc(collection(voter(), 'sessions'), { name: 'Nueva', createdBy: 'ana' }));
    await assertSucceeds(addDoc(collection(superadmin(), 'sessions'), { name: 'Nueva', createdBy: 'root' }));
  });

  test('desde el cliente solo se puede renombrar la sesión propia; el orden va por reorderElections', async () => {
    await assertSucceeds(updateDoc(doc(ana(), 'sessions', S1), { name: 'Renombrada' }));
    await assertFails(updateDoc(doc(ana(), 'sessions', S1), { electionOrder: ['e1', 'x'] }));
    await assertFails(updateDoc(doc(ana(), 'sessions', S1), { createdBy: 'otro' }));
    await assertFails(updateDoc(doc(otro(), 'sessions', S1), { name: 'Robada' }));
    await assertFails(updateDoc(doc(superadmin(), 'sessions', S1), { electionOrder: [] }));
  });

  test('el borrado va por Cloud Function', async () => {
    await assertFails(deleteDoc(doc(ana(), 'sessions', S1)));
    await assertFails(deleteDoc(doc(superadmin(), 'sessions', S1)));
  });
});

describe('elections', () => {
  test('el votante lee las elecciones de su sesión filtrando por sessionId, no las de otras', async () => {
    await assertSucceeds(getDoc(doc(voter(), 'elections', 'e1')));
    await assertSucceeds(electionsQuery(voter(), S1));
    await assertFails(getDoc(doc(voter(), 'elections', 'e2')));
    await assertFails(getDocs(collection(voter(), 'elections')));
    await assertFails(updateDoc(doc(voter(), 'elections', 'e1'), { name: 'X' }));
  });

  test('un administrador solo lee las elecciones de sus sesiones', async () => {
    await assertSucceeds(electionsQuery(ana(), S1));
    await assertFails(electionsQuery(ana(), S2));
    await assertFails(getDoc(doc(ana(), 'elections', 'e2')));
    await assertSucceeds(electionsQuery(superadmin(), S2));
  });

  test('crear elecciones: solo en sesiones propias, en Prevista y sin campos autoritativos', async () => {
    const base = { name: 'Secretaría', description: '', positionsToElect: 1, sessionId: S1 };
    await assertSucceeds(addDoc(collection(ana(), 'elections'), { ...base, status: 'Prevista' }));
    await assertSucceeds(addDoc(collection(ana(), 'elections'), { ...base, status: 'Prevista', candidates: ['m1', 'm2'], parentElectionId: 'e1' }));
    await assertFails(addDoc(collection(ana(), 'elections'), { ...base, status: 'Abierta' }));
    await assertFails(addDoc(collection(ana(), 'elections'), { ...base, status: 'Prevista', eligibleIds: ['m1'] }));
    await assertFails(addDoc(collection(ana(), 'elections'), { ...base, status: 'Prevista', candidateNames: { m1: 'Votante' } }));
    await assertFails(addDoc(collection(ana(), 'elections'), { ...base, status: 'Prevista', eligibleNames: ['Votante'] }));
    await assertFails(addDoc(collection(ana(), 'elections'), { ...base, status: 'Prevista', result: { electedIds: ['m1'] } }));
    await assertFails(addDoc(collection(ana(), 'elections'), { ...base, status: 'Prevista', positionsToElect: 0 }));
    await assertFails(addDoc(collection(ana(), 'elections'), { ...base, status: 'Prevista', sessionId: 'no-existe' }));
    await assertFails(addDoc(collection(ana(), 'elections'), { ...base, status: 'Prevista', sessionId: S2 }));
    await assertSucceeds(addDoc(collection(superadmin(), 'elections'), { ...base, status: 'Prevista', sessionId: S2 }));
  });

  test('ni siquiera un administrador cambia estado, censo, resultado o vínculos desde el cliente', async () => {
    await assertSucceeds(updateDoc(doc(ana(), 'elections', 'e1'), { name: 'Presidencia (renombrada)', description: 'x' }));
    await assertFails(updateDoc(doc(ana(), 'elections', 'e1'), { status: 'Cerrada' }));
    await assertFails(updateDoc(doc(ana(), 'elections', 'e3'), { status: 'Abierta' }));
    await assertFails(updateDoc(doc(ana(), 'elections', 'e1'), { result: { electedIds: ['m2'] } }));
    await assertFails(updateDoc(doc(ana(), 'elections', 'e1'), { eligibleIds: ['m2'] }));
    await assertFails(updateDoc(doc(ana(), 'elections', 'e1'), { candidateNames: { m2: 'Otra' } }));
    await assertFails(updateDoc(doc(ana(), 'elections', 'e1'), { eligibleNames: ['Otra'] }));
    await assertFails(updateDoc(doc(ana(), 'elections', 'e1'), { candidates: ['m2'] }));
    await assertFails(updateDoc(doc(ana(), 'elections', 'e1'), { parentElectionId: 'e2', round: 2 }));
    await assertFails(updateDoc(doc(ana(), 'elections', 'e1'), { sessionId: S2 }));
  });

  test('el nº de puestos solo cambia mientras la elección está Prevista', async () => {
    await assertSucceeds(updateDoc(doc(ana(), 'elections', 'e3'), { positionsToElect: 2 }));
    await assertFails(updateDoc(doc(ana(), 'elections', 'e1'), { positionsToElect: 2 }));
  });

  test('un administrador no edita elecciones de otra sesión y el borrado va por Cloud Function', async () => {
    await assertFails(updateDoc(doc(ana(), 'elections', 'e2'), { name: 'X' }));
    await assertFails(deleteDoc(doc(ana(), 'elections', 'e1')));
    await assertFails(deleteDoc(doc(superadmin(), 'elections', 'e1')));
  });
});

describe('otras colecciones', () => {
  test('rateLimits y colecciones desconocidas están cerradas', async () => {
    await assertFails(getDoc(doc(superadmin(), 'rateLimits', 'uid_x')));
    await assertFails(setDoc(doc(ana(), 'rateLimits', 'uid_x'), { count: 0 }));
    await assertFails(setDoc(doc(ana(), 'loquesea', 'x'), { a: 1 }));
  });
});
