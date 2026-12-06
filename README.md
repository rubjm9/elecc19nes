# Elecciones Bahá'ís

Aplicación web para gestionar las elecciones de una convención: acreditación de electores, votaciones
con papeleta, recuento, desempates y resultados en tiempo real.

- **Cliente**: React 19 + TypeScript + Vite + Tailwind. `src/App.tsx` solo enruta; las pantallas están en `src/pages/`,
  los datos en vivo de cada sesión en `src/context/SessionDataProvider.tsx` y las acciones de administración en `src/hooks/`.
- **Backend**: Firebase Auth + Firestore + Cloud Functions v2 (`functions/`, región `europe-west1`). Toda operación
  autoritativa (votar, abrir/cerrar, resultados, desempates, orden, borrados, claves) va por callables; el cliente no
  escribe votos. La lógica de recuento está en `src/utils/` y la comparten cliente y servidor.
- **Identidad**: cada persona se identifica por su `memberId`, no por su nombre.
- **Seguridad**: `firestore.rules` (cada administrador solo ve sus sesiones) y App Check opcional.

## Desarrollo

```bash
npm install
cp .env.example .env.local        # y rellena la configuración de Firebase
npm run dev
```

| Comando | Qué hace |
| --- | --- |
| `npm run dev` | Servidor de desarrollo |
| `npm run build` | `tsc -b` + build de producción |
| `npm run lint` | ESLint |
| `npm test` | Tests unitarios (Vitest) |
| `npm run test:rules` | Tests de reglas de Firestore (emulador; requiere Java) |
| `cd functions && npm run build` | Compila las Cloud Functions |
| `cd functions && npm run test:emulator` | Tests de las callables (emulador; requiere Java) |

Con el emulador: `VITE_USE_AUTH_EMULATOR=true` y `VITE_USE_FUNCTIONS_EMULATOR=true` y `firebase emulators:start`.

Administradores: se crean con `functions/scripts/create-admin.mjs` (ver cabecera del script).

## Más documentación

- [`MIGRATION.md`](MIGRATION.md): migración a `memberId`, orden de despliegue, App Check y pruebas con emulador.
- [`FIREBASE_SETUP.md`](FIREBASE_SETUP.md) y [`SECURITY.md`](SECURITY.md): configuración inicial de Firebase y seguridad.
