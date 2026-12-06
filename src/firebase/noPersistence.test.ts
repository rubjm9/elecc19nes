import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Firestore se usa con la caché en memoria por defecto: se vacía al recargar y, con la recolección
 * de basura ansiosa, al cancelar los listeners al cerrar sesión. Una caché persistente (IndexedDB)
 * dejaría los datos del votante anterior en el navegador compartido, así que no debe activarse.
 */
const FORBIDDEN = /persistentLocalCache|persistentMultipleTabManager|persistentSingleTabManager|enableIndexedDbPersistence|enableMultiTabIndexedDbPersistence/;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

describe('caché local de Firestore', () => {
  it('no se activa la persistencia en IndexedDB en ningún módulo de src', () => {
    const offenders = sourceFiles(join(process.cwd(), 'src')).filter((f) => FORBIDDEN.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});
