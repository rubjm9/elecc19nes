
/** Alfabeto sin 0, O ni Q para evitar confusiones al dictar o leer credenciales (solo ASCII; no incluye ñ). */
const VOTER_KEY_ALPHABET = '123456789ABCDEFGHIJKLMNPRSTUVWXYZ';

// Generar clave única de 5 caracteres
export const generateKey = (): string => {
  let out = '';
  for (let i = 0; i < 5; i++) {
    out += VOTER_KEY_ALPHABET[Math.floor(Math.random() * VOTER_KEY_ALPHABET.length)];
  }
  return out;
};

// Generar ID único para elementos
export const generateId = (prefix: string = 'id'): string => {
  return `${prefix}${Date.now()}`;
};

// Formatear texto para mostrar
export const formatDisplayText = (text: string): string => {
  return text.charAt(0).toUpperCase() + text.slice(1).toLowerCase();
};

// Validar formato de email
export const isValidEmail = (email: string): boolean => {
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  return emailRegex.test(email);
};

// Limpiar y validar lista de miembros
export const parseMembersList = (membersList: string): { memberData: Array<{ name: string; email: string | null }>; duplicates: string[] } => {
  const names = new Set<string>();
  let duplicates: string[] = [];
  
  const memberData = membersList
    .split('\n')
    .filter((line: string) => line.trim() !== '')
    .map((line: string) => {
      const parts = line.split(',').map((p: string) => p.trim());
      const name = parts[0];
      
      if (names.has(name.toLowerCase())) {
        duplicates.push(name);
        return null;
      }
      
      names.add(name.toLowerCase());
      return { 
        name, 
        email: parts.length > 1 ? parts[1] : null
      };
    })
    .filter(Boolean) as Array<{ name: string; email: string | null }>;
  
  return { memberData, duplicates };
};

// Calcular progreso de votación
export const calculateVoteProgress = (votesCount: number, totalVoters: number): number => {
  if (totalVoters === 0) return 0;
  return Math.round((votesCount / totalVoters) * 100);
};

export { getVoteText } from './voteText';

// Obtener color de estado
export const getStatusColor = (status: string): string => {
  switch (status) {
    case 'Abierta':
      return 'bg-green-100 text-green-800';
    case 'Cerrada':
      return 'bg-red-100 text-red-800';
    case 'Prevista':
      return 'bg-yellow-100 text-yellow-800';
    default:
      return 'bg-slate-100 text-slate-800';
  }
};

export { getElectionsOrdered } from './electionOrdering';

// Validar selecciones de voto
export const validateVoteSelections = (selections: string[]): { isValid: boolean; error?: string } => {
  if (selections.some((s: string) => s === '')) {
    return { 
      isValid: false, 
      error: 'Debes seleccionar un candidato para cada puesto.' 
    };
  }
  
  const uniqueSelections = new Set(selections.filter((s: string) => s !== ''));
  if (uniqueSelections.size !== selections.filter((s: string) => s !== '').length) {
    return { 
      isValid: false, 
      error: 'No puedes votar por la misma persona más de una vez.' 
    };
  }
  
  return { isValid: true };
};

export {
  getCandidateNamesForElectionTally,
  getBallotBaseMembers,
  getElectionVoteArrays,
  getElectedNamesForClosedElection,
  getExcludedNamesForElection,
  findParentElection,
  findTiebreakerElection,
  findRootElection,
  buildElectionResultSnapshot,
  getElectionOutcome,
  voteSelectionsConflictWithExcluded,
  voteSelectionsConflictWithPriorSessionElected,
} from './sessionElectedExclusions';
export type { MemberForElectionTally, ElectionForExclusion, SessionVotesMap, ElectionOutcome } from './sessionElectedExclusions';
