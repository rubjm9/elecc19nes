import { describe, expect, it } from 'vitest';
import {
  buildMemberResolver,
  buildNameResolver,
  electionNeedsMigration,
  normalizeElection,
  normalizeSelections,
  normalizeVotesMap,
  planElectionMigration,
  planVoteDedup,
  planVoteMigration,
} from './memberIdentity';
import { planElectionClose, planElectionOpen, validateBallot } from './electionAuthority';
import type { SessionView } from './electionAuthority';
import type { ElectionForExclusion, MemberForElectionTally } from './sessionElectedExclusions';
import type { LegacyElectionResultSnapshot } from './electionResults';

const member = (id: string, name: string, extra: Partial<MemberForElectionTally> = {}): MemberForElectionTally => ({
  id,
  key: `key-${id}`,
  name,
  status: 'Presente',
  isEligible: true,
  ...extra,
});

describe('identidad por memberId', () => {
  // Dos personas distintas con el mismo nombre: por nombre se fusionarían.
  const members = [
    member('m1', 'María García'),
    member('m2', 'María García'),
    member('m3', 'Luis'),
    member('v1', 'Votante 1', { isEligible: false }),
    member('v2', 'Votante 2', { isEligible: false }),
    member('v3', 'Votante 3', { isEligible: false }),
    member('v4', 'Votante 4', { isEligible: false }),
  ];
  const election = (extra: Partial<ElectionForExclusion> = {}): ElectionForExclusion => ({
    id: 'A',
    name: 'Presidencia',
    status: 'Abierta',
    positionsToElect: 1,
    eligibleIds: ['m1', 'm2', 'm3'],
    ...extra,
  });
  const session = (e: ElectionForExclusion): SessionView => ({ members, elections: { A: e }, electionOrder: null });

  it('dos personas con el mismo nombre se cuentan por separado y se pueden votar por id', () => {
    const s = session(election());
    expect(validateBallot(s, 'A', {}, ['m1'])).toBeNull();
    expect(validateBallot(s, 'A', {}, ['m2'])).toBeNull();
    const votes = { a: { A: ['m1'] }, b: { A: ['m1'] }, c: { A: ['m2'] } };
    const s2 = { ...s, members: members.map((m) => ({ ...m, key: m.id === 'v1' ? 'a' : m.id === 'v2' ? 'b' : m.id === 'v3' ? 'c' : m.key })) };
    const plan = planElectionClose(s2, 'A', votes, 'S')!;
    expect(plan.result.electedIds).toEqual(['m1']);
    expect(plan.result.tally.find((t) => t.id === 'm2')?.votes).toBe(1);
  });

  it('el desempate entre homónimos incluye a ambos y su descripción los distingue por id', () => {
    const s = session(election());
    const s2 = { ...s, members: members.map((m) => ({ ...m, key: { v1: 'a', v2: 'b', v3: 'c', v4: 'd' }[m.id] ?? m.key })) };
    const votes = { a: { A: ['m1'] }, b: { A: ['m1'] }, c: { A: ['m2'] }, d: { A: ['m2'] } };
    const plan = planElectionClose(s2, 'A', votes, 'S')!;
    expect(plan.tiebreaker?.data.candidates.sort()).toEqual(['m1', 'm2']);
    expect(plan.tiebreaker?.data.description).toContain('María García, María García');
  });

  it('abrir un desempate fija ids y los nombres para los votantes', () => {
    const tb = election({ id: 'TB', eligibleIds: undefined, candidates: ['m1', 'm3'], status: 'Prevista', positionsToElect: 1 });
    const plan = planElectionOpen({ members, elections: { TB: tb }, electionOrder: null }, 'TB', {});
    expect(plan).toEqual({
      kind: 'open',
      eligibleIds: ['m1', 'm3'],
      candidateNames: { m1: 'María García', m3: 'Luis' },
    });
  });

  it('renombrar a alguien no afecta a una elección ya fijada: el nombre sale del censo guardado', () => {
    const e = election({ candidateNames: { m3: 'Luis' } });
    const renamed = [member('m3', 'Luis Alberto')];
    expect(buildNameResolver(renamed, e)('m3')).toBe('Luis');
    expect(buildNameResolver(renamed)('m3')).toBe('Luis Alberto');
    expect(buildNameResolver([])('desconocido')).toBe('desconocido');
  });
});

describe('compatibilidad lectora con datos antiguos (nombres)', () => {
  const members = [member('m1', 'Ana'), member('m2', 'Beto'), member('m3', 'Dup'), member('m4', 'Dup')];

  it('resolver: id tal cual, nombre único a id, nombre ambiguo o desconocido sin tocar', () => {
    const resolve = buildMemberResolver(members);
    expect(resolve('m1')).toBe('m1');
    expect(resolve('Ana')).toBe('m1');
    expect(resolve(' Beto ')).toBe('m2');
    expect(resolve('Dup')).toBe('Dup');
    expect(resolve('Nadie')).toBe('Nadie');
  });

  it('normalizeElection convierte censo, candidatos y resultado antiguos y es idempotente', () => {
    const result: LegacyElectionResultSnapshot = {
      electedNames: ['Ana'],
      tiedNames: ['Beto'],
      tiebreakerPositions: 1,
      tiedVoteCount: 2,
      tally: [{ name: 'Ana', votes: 3 }, { name: 'Beto', votes: 2 }],
      ballotCount: 5,
      presentCount: 6,
    };
    const legacy = { id: 'A', eligibleNames: ['Ana', 'Beto'], candidates: ['Ana', 'Beto'], result };
    const once = normalizeElection(legacy, members);
    expect(once.eligibleIds).toEqual(['m1', 'm2']);
    expect(once.candidateNames).toEqual({ m1: 'Ana', m2: 'Beto' });
    expect(once.candidates).toEqual(['m1', 'm2']);
    expect(once.result?.electedIds).toEqual(['m1']);
    expect(once.result?.tally).toEqual([{ id: 'm1', votes: 3 }, { id: 'm2', votes: 2 }]);
    expect('eligibleNames' in once).toBe(false);
    expect(normalizeElection(once, members)).toEqual(once);
  });

  it('sin miembros (vista del votante) los valores antiguos se conservan como texto', () => {
    const once = normalizeElection({ eligibleNames: ['Ana'] }, []);
    expect(once.eligibleIds).toEqual(['Ana']);
    expect(buildNameResolver([], once)('Ana')).toBe('Ana');
  });

  it('normaliza selecciones y mapas de votos', () => {
    expect(normalizeSelections(['Ana', 'm2', 'Dup'], members)).toEqual(['m1', 'm2', 'Dup']);
    expect(normalizeVotesMap({ k: { A: ['Beto'] } }, members)).toEqual({ k: { A: ['m2'] } });
  });
});

describe('migración de datos guardados', () => {
  const members = [member('m1', 'Ana'), member('m2', 'Beto')];

  it('no hace nada con elecciones ya migradas', () => {
    const migrated = { eligibleIds: ['m1'], candidateNames: { m1: 'Ana' } };
    expect(electionNeedsMigration(migrated)).toBe(false);
    expect(planElectionMigration(migrated, members)).toBeNull();
  });

  it('planifica escritura de ids y borrado del campo antiguo', () => {
    const plan = planElectionMigration({ eligibleNames: ['Ana', 'Beto'] }, members)!;
    expect(plan.set.eligibleIds).toEqual(['m1', 'm2']);
    expect(plan.set.candidateNames).toEqual({ m1: 'Ana', m2: 'Beto' });
    expect(plan.deleteFields).toEqual(['eligibleNames']);
  });

  it('reescribe candidatos de un desempate antiguo solo si cambian', () => {
    expect(planElectionMigration({ candidates: ['Ana'] }, members)?.set.candidates).toEqual(['m1']);
    expect(planElectionMigration({ candidates: ['m1'] }, members)).toBeNull();
  });

  it('planVoteMigration devuelve null si ya son ids', () => {
    expect(planVoteMigration(['m1', 'm2'], members)).toBeNull();
    expect(planVoteMigration(['Ana', 'm2'], members)).toEqual(['m1', 'm2']);
  });
});

describe('deduplicación de votos antiguos', () => {
  it('conserva el más reciente y lo deja en el id determinista', () => {
    const plan = planVoteDedup([
      { id: 'rand1', voterKey: 'K', electionId: 'E', createdAtMs: 100 },
      { id: 'rand2', voterKey: 'K', electionId: 'E', createdAtMs: 300 },
      { id: 'rand3', voterKey: 'K', electionId: 'E', createdAtMs: 200 },
    ]);
    expect(plan.remove.sort()).toEqual(['rand1', 'rand3']);
    expect(plan.rename).toEqual([{ from: 'rand2', to: 'E_K' }]);
  });

  it('no toca votos ya deterministas ni de otros votantes o elecciones', () => {
    const plan = planVoteDedup([
      { id: 'E_K', voterKey: 'K', electionId: 'E', createdAtMs: 1 },
      { id: 'E_J', voterKey: 'J', electionId: 'E', createdAtMs: 1 },
      { id: 'F_K', voterKey: 'K', electionId: 'F', createdAtMs: 1 },
    ]);
    expect(plan).toEqual({ remove: [], rename: [] });
  });

  it('si gana un voto con id aleatorio, el determinista antiguo se sobrescribe al renombrar', () => {
    const plan = planVoteDedup([
      { id: 'E_K', voterKey: 'K', electionId: 'E', createdAtMs: 100 },
      { id: 'rand', voterKey: 'K', electionId: 'E', createdAtMs: 500 },
    ]);
    expect(plan.remove).toEqual([]);
    expect(plan.rename).toEqual([{ from: 'rand', to: 'E_K' }]);
  });
});
