import type { Member } from '../types';

/**
 * Descarga el censo como .xlsx. La librería (write-excel-file, dependencia local) se carga solo
 * al pulsar el botón, en lugar de un script externo sin SRI.
 */
export async function downloadMemberList(sessionName: string, members: Member[]): Promise<void> {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const header = ['Nombre', 'Clave', 'Email'].map((value) => ({ value, fontWeight: 'bold' as const }));
  const rows = members.map((m) => [m.name, m.key, m.email ?? '']);
  await writeXlsxFile([header, ...rows], {
    columns: [{ width: 32 }, { width: 10 }, { width: 32 }],
    sheet: 'Miembros',
  }).toFile(`miembros_${sessionName.replace(/ /g, '_')}.xlsx`);
}
