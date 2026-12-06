#!/usr/bin/env node
/**
 * Migración de la Fase 4: deduplica votos antiguos y pasa elecciones y votos de NOMBRES a memberId.
 *
 * Uso (desde functions/, tras `npm run build`):
 *   node scripts/migrate-to-member-ids.mjs --project <id> [--dry-run] [--skip-dedupe]
 *
 * Qué hace, por este orden:
 *  1. Deduplicación: deja un único documento de voto por (elección, votante), el más reciente, y lo
 *     coloca en el id determinista `${electionId}_${voterKey}` (votos anteriores a la Fase 0 tienen
 *     id aleatorio y pueden estar duplicados).
 *  2. Elecciones: `eligibleNames` -> `eligibleIds` + `candidateNames`; `result` con nombres ->
 *     `result` con ids; `candidates` de desempates antiguos -> ids.
 *  3. Votos: `selections` con nombres -> ids.
 *
 * Es idempotente y segura de repetir. Los nombres que no se pueden resolver (persona borrada, o dos
 * personas con el mismo nombre en la sesión) se dejan como están y se listan al final: la app los
 * sigue mostrando como texto y el servidor los trata como no elegibles.
 *
 * Credenciales: `gcloud auth application-default login` o GOOGLE_APPLICATION_CREDENTIALS.
 * Con FIRESTORE_EMULATOR_HOST usa el emulador. Haz una copia de seguridad antes (ver MIGRATION.md).
 */
import { createRequire } from 'node:module';
import { parseArgs } from 'node:util';
import { initializeApp } from 'firebase-admin/app';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';

const require = createRequire(import.meta.url);
const { planElectionMigration, planVoteDedup, planVoteMigration, unresolvedValues } = require('../lib/migrations.js');

const { values } = parseArgs({
  options: {
    project: { type: 'string' },
    'dry-run': { type: 'boolean', default: false },
    'skip-dedupe': { type: 'boolean', default: false },
  },
});
if (!values.project) {
  console.error('Falta --project <id>');
  process.exit(1);
}
const dryRun = values['dry-run'];
initializeApp({ projectId: values.project });
const db = getFirestore();

const millis = (v) => (v instanceof Timestamp ? v.toMillis() : 0);
const log = (msg) => console.log(`${dryRun ? '[dry-run] ' : ''}${msg}`);

async function commit(operations) {
  if (dryRun || operations.length === 0) return;
  const writer = db.bulkWriter();
  operations.forEach((op) => op(writer));
  await writer.close();
}

// 1. Deduplicación de votos -----------------------------------------------------------
if (!values['skip-dedupe']) {
  const snap = await db.collection('votes').get();
  const plan = planVoteDedup(
    snap.docs.map((d) => ({ id: d.id, voterKey: d.get('voterKey'), electionId: d.get('electionId'), createdAtMs: millis(d.get('createdAt')) }))
  );
  log(`Votos: ${snap.size} documentos; ${plan.remove.length} duplicados a borrar; ${plan.rename.length} a mover al id determinista`);
  const byId = new Map(snap.docs.map((d) => [d.id, d]));
  const ops = [];
  for (const id of plan.remove) ops.push((w) => w.delete(byId.get(id).ref));
  for (const { from, to } of plan.rename) {
    ops.push((w) => w.set(db.collection('votes').doc(to), byId.get(from).data()));
    ops.push((w) => w.delete(byId.get(from).ref));
  }
  await commit(ops);
}

// 2 y 3. Elecciones y votos por sesión ------------------------------------------------
const sessions = await db.collection('sessions').get();
let electionsMigrated = 0;
let votesMigrated = 0;
const unresolved = new Map();

for (const session of sessions.docs) {
  const sessionId = session.id;
  const [membersSnap, electionsSnap, votesSnap] = await Promise.all([
    db.collection('members').where('sessionId', '==', sessionId).get(),
    db.collection('elections').where('sessionId', '==', sessionId).get(),
    db.collection('votes').where('sessionId', '==', sessionId).get(),
  ]);
  const members = membersSnap.docs.map((d) => ({ id: d.id, name: String(d.get('name') ?? '') }));
  const ops = [];

  for (const e of electionsSnap.docs) {
    const plan = planElectionMigration(e.data(), members);
    if (!plan) continue;
    electionsMigrated++;
    const update = { ...plan.set };
    plan.deleteFields.forEach((f) => (update[f] = FieldValue.delete()));
    ops.push((w) => w.update(e.ref, update));
    const stillNames = unresolvedValues([...(plan.set.eligibleIds ?? []), ...(plan.set.candidates ?? [])], members);
    stillNames.forEach((n) => unresolved.set(`${session.get('name')} / ${e.get('name')}: ${n}`, true));
  }

  for (const v of votesSnap.docs) {
    const selections = v.get('selections');
    if (!Array.isArray(selections)) continue;
    const migrated = planVoteMigration(selections, members);
    if (!migrated) continue;
    votesMigrated++;
    ops.push((w) => w.update(v.ref, { selections: migrated }));
    unresolvedValues(migrated, members).forEach((n) => unresolved.set(`${session.get('name')} / voto ${v.id}: ${n}`, true));
  }
  await commit(ops);
}

log(`Elecciones migradas: ${electionsMigrated}`);
log(`Votos migrados: ${votesMigrated}`);
if (unresolved.size > 0) {
  console.warn(`\nValores que no se pudieron resolver a un miembro (${unresolved.size}); se dejaron como texto:`);
  [...unresolved.keys()].slice(0, 50).forEach((k) => console.warn(`  - ${k}`));
  if (unresolved.size > 50) console.warn(`  … y ${unresolved.size - 50} más`);
} else {
  log('Todos los valores se resolvieron a memberId.');
}
