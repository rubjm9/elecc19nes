import { useCallback, useEffect, useRef, useState } from 'react';
import { FirestoreService } from '../firebase/firestoreService';

/**
 * Nº de miembros por sesión con consultas de agregación (no descarga los documentos). Solo se
 * consulta una vez por sesión; `refresh(id)` la vuelve a consultar (p. ej. al terminar de crearla).
 */
export function useMemberCounts(sessionIds: string[]) {
  const [counts, setCounts] = useState<{ [sessionId: string]: number }>({});
  const requested = useRef(new Set<string>());

  const load = useCallback((id: string) => {
    FirestoreService.countMembers(id)
      .then((n) => setCounts((prev) => (prev[id] === n ? prev : { ...prev, [id]: n })))
      .catch((error) => console.error('Error counting members:', error));
  }, []);

  const key = sessionIds.join('|');
  useEffect(() => {
    for (const id of key ? key.split('|') : []) {
      if (!requested.current.has(id)) {
        requested.current.add(id);
        load(id);
      }
    }
  }, [key, load]);

  return { counts, refresh: load };
}
