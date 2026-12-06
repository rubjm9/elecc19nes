#!/usr/bin/env node
/**
 * Alta (o actualización) de un administrador en Firebase Auth con su claim de rol.
 *
 * Uso (desde functions/):
 *   node scripts/create-admin.mjs --project <id> --email ana@ejemplo.org --name "Ana" \
 *        --role superadmin [--password '...'] [--username admin]
 *
 * - Credenciales: `gcloud auth application-default login` o GOOGLE_APPLICATION_CREDENTIALS
 *   con una cuenta de servicio del proyecto. Con FIREBASE_AUTH_EMULATOR_HOST usa el emulador.
 * - Sin --password se pide por teclado (no queda en el historial de la shell).
 * - --username conserva el nombre de usuario antiguo para seguir viendo las sesiones que creó
 *   (se compara con el campo createdBy de las sesiones).
 */
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    project: { type: 'string' },
    email: { type: 'string' },
    name: { type: 'string' },
    role: { type: 'string', default: 'admin' },
    password: { type: 'string' },
    username: { type: 'string' },
  },
});

function fail(msg) {
  console.error(`Error: ${msg}`);
  process.exit(1);
}

if (!values.project) fail('falta --project <id del proyecto Firebase>');
if (!values.email) fail('falta --email');
if (!['admin', 'superadmin'].includes(values.role)) fail("--role debe ser 'admin' o 'superadmin'");

async function askHidden(question) {
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const write = rl._writeToOutput.bind(rl);
  rl._writeToOutput = (s) => (s.startsWith(question) ? write(s) : write(''));
  const answer = await new Promise((resolve) => rl.question(question, resolve));
  rl.close();
  process.stdout.write('\n');
  return answer;
}

initializeApp({ projectId: values.project });
const auth = getAuth();
const email = values.email.trim().toLowerCase();
const claims = { role: values.role, username: values.username || email };

let user = await auth.getUserByEmail(email).catch(() => null);
if (user) {
  const update = {};
  if (values.name) update.displayName = values.name;
  if (values.password) update.password = values.password;
  if (Object.keys(update).length) await auth.updateUser(user.uid, update);
  console.log(`Usuario existente: ${email} (${user.uid})`);
} else {
  const password = values.password || (await askHidden('Contraseña (mín. 6 caracteres): '));
  if (!password || password.length < 8) fail('la contraseña debe tener al menos 8 caracteres');
  user = await auth.createUser({ email, password, displayName: values.name || email });
  console.log(`Usuario creado: ${email} (${user.uid})`);
}
await auth.setCustomUserClaims(user.uid, claims);
console.log(`Claims asignados: ${JSON.stringify(claims)}`);
console.log('Si la persona ya tenía sesión iniciada, debe cerrar sesión y volver a entrar.');
