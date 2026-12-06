/**
 * Identidad por memberId.
 *
 * Desde la Fase 4 las selecciones de voto, los candidatos de desempate, el censo elegible y el
 * resultado fijado usan el id del miembro (documento de `members`), no su nombre: dos personas
 * con el mismo nombre ya no se fusionan y renombrar a alguien no rompe elecciones pasadas.
 *
 * Compatibilidad lectora: los datos anteriores guardan nombres. `normalizeElection`,
 * `normalizeSelections` y `normalizeVotesMap` los convierten a ids al leer (si el nombre es único
 * en la sesión). Lo que no se puede resolver se deja tal cual: así sigue mostrándose como texto.
 * El mismo código lo usa el script de migración (functions/scripts/migrate-to-member-ids.mjs).
 */
import type { ElectionResultSnapshot, LegacyElectionResultSnapshot } from './electionResults';

export interface IdentifiableMember {
  id: string;
  name: string;
}

/** Campos de una elección tal como pueden estar guardados (formato nuevo o antiguo). */
export interface RawElectionIdentity {
  candidates?: string[];
  eligibleIds?: string[];
  /** Antiguo: censo por nombres. */
  eligibleNames?: string[];
  candidateNames?: { [memberId: string]: string };
  result?: ElectionResultSnapshot | LegacyElectionResultSnapshot;
}

/** Campos de identidad ya normalizados (solo ids). */
export interface NormalizedElectionIdentity {
  candidates?: string[];
  eligibleIds?: string[];
  candidateNames?: { [memberId: string]: string };
  result?: ElectionResultSnapshot;
}

export type NormalizedElection<E extends RawElectionIdentity> = Omit<
  E,
  'candidates' | 'eligibleIds' | 'eligibleNames' | 'candidateNames' | 'result'
> &
  NormalizedElectionIdentity;

export function isLegacyResult(
  result: ElectionResultSnapshot | LegacyElectionResultSnapshot | undefined
): result is LegacyElectionResultSnapshot {
  return Boolean(result) && 'electedNames' in (result as object);
}

/** Convierte un valor guardado (id o nombre antiguo) en id de miembro cuando es posible. */
export function buildMemberResolver(members: readonly IdentifiableMember[]): (value: string) => string {
  const ids = new Set(members.map((m) => m.id));
  const byName = new Map<string, string[]>();
  for (const m of members) {
    const key = m.name.trim();
    byName.set(key, [...(byName.get(key) ?? []), m.id]);
  }
  return (value: string) => {
    if (ids.has(value)) return value;
    const matches = byName.get(value.trim());
    return matches && matches.length === 1 ? matches[0] : value;
  };
}

/** Nombre para mostrar: censo fijado de la elección, luego miembros actuales, y por último el propio valor. */
export function buildNameResolver(
  members: readonly IdentifiableMember[],
  election?: { candidateNames?: { [memberId: string]: string } }
): (id: string) => string {
  const byId = new Map(members.map((m) => [m.id, m.name]));
  return (id: string) => election?.candidateNames?.[id] ?? byId.get(id) ?? id;
}

/** Normaliza los campos de identidad de una elección a ids (idempotente). */
export function normalizeElection<E extends RawElectionIdentity>(
  election: E,
  members: readonly IdentifiableMember[]
): NormalizedElection<E> {
  const resolve = buildMemberResolver(members);
  const nameOf = new Map(members.map((m) => [m.id, m.name]));
  const { candidates, eligibleIds, eligibleNames, candidateNames, result, ...rest } = election;

  const ids = Array.isArray(eligibleIds)
    ? eligibleIds
    : Array.isArray(eligibleNames)
      ? eligibleNames.map(resolve)
      : undefined;

  let names = candidateNames;
  if (!names && ids) {
    const derived: { [id: string]: string } = {};
    for (const id of ids) {
      const n = nameOf.get(id);
      if (n) derived[id] = n;
    }
    names = derived;
  }

  const out: NormalizedElectionIdentity = {};
  if (Array.isArray(candidates)) out.candidates = candidates.map(resolve);
  if (ids) out.eligibleIds = ids;
  if (names) out.candidateNames = names;
  if (result) out.result = isLegacyResult(result) ? normalizeLegacyResult(result, resolve) : result;
  return { ...rest, ...out } as unknown as NormalizedElection<E>;
}

export function normalizeLegacyResult(
  result: LegacyElectionResultSnapshot,
  resolve: (value: string) => string
): ElectionResultSnapshot {
  const { electedNames, tiedNames, tally, ...rest } = result;
  return {
    ...rest,
    electedIds: electedNames.map(resolve),
    tiedIds: tiedNames.map(resolve),
    tally: tally.map((t) => ({ id: resolve(t.name), votes: t.votes })),
  };
}

/** Convierte las selecciones de una papeleta (ids o nombres antiguos) a ids. */
export function normalizeSelections(selections: readonly string[], members: readonly IdentifiableMember[]): string[] {
  const resolve = buildMemberResolver(members);
  return selections.map(resolve);
}

/** Normaliza un mapa { voterKey: { electionId: selections } } a ids. */
export function normalizeVotesMap(
  votes: { [voterKey: string]: { [electionId: string]: string[] } },
  members: readonly IdentifiableMember[]
): { [voterKey: string]: { [electionId: string]: string[] } } {
  const resolve = buildMemberResolver(members);
  const out: { [voterKey: string]: { [electionId: string]: string[] } } = {};
  for (const [voterKey, byElection] of Object.entries(votes)) {
    out[voterKey] = {};
    for (const [electionId, selections] of Object.entries(byElection)) {
      out[voterKey][electionId] = Array.isArray(selections) ? selections.map(resolve) : selections;
    }
  }
  return out;
}

// --- Migración (datos guardados) -------------------------------------------------

/** true si la elección guardada aún usa nombres. */
export function electionNeedsMigration(election: RawElectionIdentity): boolean {
  return Array.isArray(election.eligibleNames) || isLegacyResult(election.result);
}

/**
 * Campos a escribir (y a borrar) para migrar una elección guardada a ids; null si ya está migrada.
 * `candidates` solo se reescribe si cambia algún valor.
 */
export function planElectionMigration(
  election: RawElectionIdentity,
  members: readonly IdentifiableMember[]
): { set: Partial<NormalizedElectionIdentity>; deleteFields: string[] } | null {
  const resolve = buildMemberResolver(members);
  const set: Partial<NormalizedElectionIdentity> = {};
  const deleteFields: string[] = [];
  const normalized = normalizeElection(election, members);

  if (Array.isArray(election.eligibleNames)) {
    set.eligibleIds = normalized.eligibleIds;
    set.candidateNames = normalized.candidateNames;
    deleteFields.push('eligibleNames');
  }
  if (isLegacyResult(election.result)) set.result = normalized.result;
  if (Array.isArray(election.candidates) && election.candidates.some((c) => resolve(c) !== c)) {
    set.candidates = normalized.candidates;
  }
  if (Object.keys(set).length === 0 && deleteFields.length === 0) return null;
  return { set, deleteFields };
}

/** Selecciones migradas de un voto guardado; null si ya son ids. */
export function planVoteMigration(selections: readonly string[], members: readonly IdentifiableMember[]): string[] | null {
  const migrated = normalizeSelections(selections, members);
  return migrated.some((s, i) => s !== selections[i]) ? migrated : null;
}

/** Elecciones o votos cuyo valor sigue sin poder resolverse a un miembro (para el informe del script). */
export function unresolvedValues(values: readonly string[], members: readonly IdentifiableMember[]): string[] {
  const ids = new Set(members.map((m) => m.id));
  return values.filter((v) => !ids.has(v));
}

// --- Deduplicación de votos antiguos ---------------------------------------------

export interface VoteDocLike {
  id: string;
  voterKey: string;
  electionId: string;
  /** milisegundos de createdAt (0 si falta) */
  createdAtMs: number;
}

export interface VoteDedupPlan {
  /** documentos a borrar (duplicados antiguos) */
  remove: string[];
  /** documentos que hay que copiar a su id determinista `${electionId}_${voterKey}` y borrar */
  rename: { from: string; to: string }[];
}

/**
 * Un único documento por (elección, votante): gana el más reciente. El ganador debe vivir en el
 * id determinista; si está en otro id (votos anteriores a la Fase 0) se renombra.
 */
export function planVoteDedup(votes: readonly VoteDocLike[]): VoteDedupPlan {
  const groups = new Map<string, VoteDocLike[]>();
  for (const v of votes) {
    const k = `${v.electionId}\u0000${v.voterKey}`;
    groups.set(k, [...(groups.get(k) ?? []), v]);
  }
  const plan: VoteDedupPlan = { remove: [], rename: [] };
  for (const group of groups.values()) {
    const sorted = [...group].sort((a, b) => a.createdAtMs - b.createdAtMs || a.id.localeCompare(b.id));
    const winner = sorted[sorted.length - 1];
    const target = `${winner.electionId}_${winner.voterKey}`;
    for (const v of sorted) {
      if (v === winner) continue;
      // El documento con id determinista que pierde se sobrescribe al renombrar el ganador.
      if (v.id !== target) plan.remove.push(v.id);
    }
    if (winner.id !== target) plan.rename.push({ from: winner.id, to: target });
  }
  return plan;
}
