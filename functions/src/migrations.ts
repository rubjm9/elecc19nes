/**
 * Lógica pura de migración (compartida con el cliente) empaquetada para functions/scripts/*.mjs.
 * Se compila a lib/migrations.js con `npm run build`.
 */
export {
  electionNeedsMigration,
  planElectionMigration,
  planVoteDedup,
  planVoteMigration,
  unresolvedValues,
} from '../../src/utils/memberIdentity';
export type { VoteDocLike } from '../../src/utils/memberIdentity';
