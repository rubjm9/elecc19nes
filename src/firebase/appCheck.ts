/**
 * App Check (reCAPTCHA v3) para Firestore, Auth y las callables.
 *
 * Es opcional y no rompe el desarrollo: solo se activa si existe VITE_APPCHECK_SITE_KEY.
 * - Sin clave (desarrollo local y emulador): no se inicializa y todo funciona como antes.
 * - Con clave: se envía el token de App Check en cada llamada. Las callables solo lo exigen si
 *   se despliegan con ENFORCE_APP_CHECK=true (functions/.env), ver functions/.env.example.
 * - En localhost con clave definida se usa un token de depuración (VITE_APPCHECK_DEBUG_TOKEN, o
 *   uno generado que el SDK imprime en la consola para registrarlo en Firebase).
 */
import { initializeAppCheck, ReCaptchaV3Provider } from 'firebase/app-check';
import type { AppCheck } from 'firebase/app-check';
import app from './config';

declare global {
  var FIREBASE_APPCHECK_DEBUG_TOKEN: boolean | string | undefined;
}

function init(): AppCheck | null {
  const siteKey = import.meta.env.VITE_APPCHECK_SITE_KEY as string | undefined;
  if (!siteKey) return null;
  if (import.meta.env.DEV) {
    globalThis.FIREBASE_APPCHECK_DEBUG_TOKEN = (import.meta.env.VITE_APPCHECK_DEBUG_TOKEN as string | undefined) || true;
  }
  return initializeAppCheck(app, {
    provider: new ReCaptchaV3Provider(siteKey),
    isTokenAutoRefreshEnabled: true,
  });
}

export const appCheck = init();
