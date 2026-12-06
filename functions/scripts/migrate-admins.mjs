#!/usr/bin/env node
/**
 * Migra los administradores de la colección Firestore `admins` (login antiguo en el navegador)
 * a Firebase Auth, conservando su contraseña (hash bcrypt) y su rol.
 *
 * Uso (desde functions/):
 *   node scripts/migrate-admins.mjs --project <id> --email-domain ejemplo.org [--dry-run] [--include-defaults]
 *
 * - Cada admin queda como <username>@<email-domain> con claim { role, username }.
 *   role 'manager' -> 'admin'; 'superadmin' -> 'superadmin'.
 * - Por defecto NO migra los usuarios por defecto 'admin' y 'superadmin' (contraseñas 1234/super
 *   conocidas): créalos de nuevo con create-admin.mjs y una contraseña nueva.
 * - No borra la colección `admins` (las reglas ya la bloquean); bórrala a mano cuando verifiques el acceso.
 */
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    project: { type: 'string' },
    'email-domain': { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    'include-defaults': { type: 'boolean', default: false },
  },
});

if (!values.project || !values['email-domain']) {
  console.error('Uso: node scripts/migrate-admins.mjs --project <id> --email-domain <dominio> [--dry-run] [--include-defaults]');
  process.exit(1);
}

initializeApp({ projectId: values.project });
const auth = getAuth();
const db = getFirestore();
const DEFAULT_USERNAMES = new Set(['admin', 'superadmin']);

const snap = await db.collection('admins').get();
const users = [];
for (const doc of snap.docs) {
  const a = doc.data();
  if (!a.username || !a.pass) {
    console.warn(`- Omitido ${doc.id}: sin username o sin contraseña`);
    continue;
  }
  if (DEFAULT_USERNAMES.has(a.username) && !values['include-defaults']) {
    console.warn(`- Omitido '${a.username}' (usuario por defecto; usa --include-defaults si de verdad quieres migrarlo)`);
    continue;
  }
  if (!String(a.pass).startsWith('$2')) {
    console.warn(`- Omitido '${a.username}': la contraseña no es un hash bcrypt`);
    continue;
  }
  const email = `${a.username}@${values['email-domain']}`.toLowerCase();
  users.push({
    uid: `legacy-${doc.id}`,
    email,
    displayName: a.name || a.username,
    passwordHash: Buffer.from(a.pass),
    customClaims: { role: a.role === 'superadmin' ? 'superadmin' : 'admin', username: a.username },
  });
  console.log(`+ ${a.username} -> ${email} (${a.role === 'superadmin' ? 'superadmin' : 'admin'})`);
}

if (values['dry-run'] || users.length === 0) {
  console.log(values['dry-run'] ? '\nSimulación: no se ha importado nada.' : '\nNada que importar.');
  process.exit(0);
}

const result = await auth.importUsers(users, { hash: { algorithm: 'BCRYPT' } });
result.errors.forEach((e) => console.error(`! ${users[e.index].email}: ${e.error.message}`));
console.log(`\nImportados: ${result.successCount}, errores: ${result.failureCount}`);
