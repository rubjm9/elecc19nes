import { ERROR_MESSAGES } from '../constants';
import { ELECTION_REJECTIONS } from './electionAuthority';
import { getRejectionReason } from '../firebase/functions';

/**
 * Motivo de un fallo: el `details.reason` de una callable o, si ya pasó por
 * `FirestoreService` (que lo reenvía como Error), su mensaje.
 */
export function rejectionReasonOf(error: unknown): string {
  return getRejectionReason(error) ?? (error instanceof Error ? error.message : '');
}

/** Mensaje para un administrador; `fallback` si el motivo no se reconoce. */
export function adminErrorMessage(error: unknown, fallback: string): string {
  switch (rejectionReasonOf(error)) {
    case ELECTION_REJECTIONS.ELECTION_INVALID_TRANSITION:
      return 'La elección ya no está en un estado que permita este cambio. Se ha actualizado la vista.';
    case ELECTION_REJECTIONS.ELECTION_NOT_FOUND:
      return 'La elección ya no existe.';
    case ELECTION_REJECTIONS.ORDER_LOCKED:
    case ELECTION_REJECTIONS.INVALID_ORDER:
      return ERROR_MESSAGES.ELECTION_ORDER_LOCKED;
    case ELECTION_REJECTIONS.SESSION_FORBIDDEN:
      return ERROR_MESSAGES.SESSION_FORBIDDEN;
    case 'NOT_SUPERADMIN':
      return ERROR_MESSAGES.NOT_SUPERADMIN;
    default:
      return fallback;
  }
}

/** Mensaje para un votante cuando el servidor rechaza su papeleta. */
export function voteErrorMessage(error: unknown, timeoutReason: string): string {
  const reason = rejectionReasonOf(error);
  switch (reason) {
    case timeoutReason:
      return 'No se ha podido confirmar con el servidor; comprueba la conexión e inténtalo de nuevo.';
    case ELECTION_REJECTIONS.ELECTION_NOT_OPEN:
    case ELECTION_REJECTIONS.ELECTION_NOT_FOUND:
      return ERROR_MESSAGES.VOTE_ELECTION_NOT_OPEN;
    case ELECTION_REJECTIONS.VOTER_NOT_PRESENT:
      return ERROR_MESSAGES.VOTE_VOTER_NOT_PRESENT;
    case ELECTION_REJECTIONS.VOTER_NOT_FOUND:
      return ERROR_MESSAGES.VOTE_VOTER_NOT_FOUND;
    case ELECTION_REJECTIONS.CANDIDATE_NOT_ELIGIBLE:
      return ERROR_MESSAGES.VOTE_CANDIDATE_NOT_ELIGIBLE;
    case ELECTION_REJECTIONS.INVALID_SELECTIONS:
      return ERROR_MESSAGES.VOTE_INVALID_SELECTIONS;
    case ELECTION_REJECTIONS.MISSING_SESSION:
    case 'NOT_VOTER':
    case 'UNAUTHENTICATED':
      return 'Tu sesión de votante ha caducado. Vuelve a iniciar sesión con tu clave.';
    default:
      return ERROR_MESSAGES.VOTE_ERROR;
  }
}
