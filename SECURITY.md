# 🔒 Guía de Seguridad - Configuración de Firebase

## ⚠️ IMPORTANTE: Claves de API Expuestas

**GitHub ha detectado que las claves de Firebase están expuestas públicamente. Esto es un riesgo de seguridad.**

## 🚨 Acciones Inmediatas Requeridas

### 1. **Revocar la Clave API Actual**
- Ve a [Google Cloud Console](https://console.cloud.google.com/)
- Navega a "APIs & Services" > "Credentials"
- Encuentra la clave `AIzaSyAJvvgffjS_U3B1iBgohQQz75TbunlH0YM`
- **REVÓCALA INMEDIATAMENTE**

### 2. **Crear Nueva Clave API**
- En la misma sección, crea una nueva clave API
- **NO la subas a GitHub**
- Configura restricciones de dominio si es posible

### 3. **Configurar Variables de Entorno**

#### Opción A: Archivo .env (Recomendado para desarrollo)
```bash
# Crea un archivo .env en la raíz del proyecto
VITE_FIREBASE_API_KEY=tu_nueva_clave_aqui
VITE_FIREBASE_AUTH_DOMAIN=tu_proyecto.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=tu_proyecto_id
VITE_FIREBASE_STORAGE_BUCKET=tu_proyecto.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=tu_sender_id
VITE_FIREBASE_APP_ID=tu_app_id
```

#### Opción B: Variables de Entorno del Sistema
```bash
export VITE_FIREBASE_API_KEY="tu_nueva_clave_aqui"
export VITE_FIREBASE_AUTH_DOMAIN="tu_proyecto.firebaseapp.com"
# ... etc
```

#### Opción C: Variables de Entorno en Vercel
- Ve a tu proyecto en Vercel
- Settings > Environment Variables
- Agrega cada variable con su valor correspondiente

## 🔐 Configuración de Seguridad

### Reglas de Firestore
Las reglas vigentes están en [`firestore.rules`](firestore.rules) (con tests en `tests/rules`). Resumen:
- Todo acceso exige Firebase Auth: administradores (email/contraseña, claims `role` y `username`) o votantes anónimos con claims de sesión.
- Un administrador solo lee y gestiona **sus** sesiones (`createdBy == username`) y su censo, elecciones y votos; el superadministrador, todas.
- Los votos, la apertura/cierre, los resultados, el orden de las elecciones y los borrados los hace únicamente el servidor (Cloud Functions).
- No uses reglas del tipo `allow read, write: if true` ni `request.origin` (no existe en las reglas de Firestore).

### App Check (opcional, recomendado en producción)
Reduce el abuso desde clientes que no son tu web. Ver [`MIGRATION.md`](MIGRATION.md#app-check) para activarlo sin romper el desarrollo local.

### Restricciones de API Key
- Limita la clave a solo tu dominio
- Restringe a solo los servicios de Firebase que uses
- Configura cuotas de uso

## 📋 Checklist de Seguridad

- [ ] Clave API anterior revocada
- [ ] Nueva clave API creada
- [ ] Variables de entorno configuradas
- [ ] Archivo .env agregado a .gitignore
- [ ] Reglas de Firestore actualizadas
- [ ] Restricciones de API configuradas
- [ ] Alerta de GitHub cerrada

## 📱 Equipos compartidos (un votante usa el móvil de otro)

Cuando alguien cierra sesión y otra persona entra con su clave en el mismo navegador:

- Cada login de votante hace `signOut` y crea un usuario anónimo **nuevo** (otro uid, sin claims); tras canjear la clave se renueva el token (`getIdTokenResult(true)`) y se comprueba que trae exactamente los claims de esa persona.
- Los listeners de Firestore se cancelan al desmontar la pantalla y la caché local es la **de memoria** (por defecto): no se activa la persistencia en IndexedDB (lo vigila `src/firebase/noPersistence.test.ts`).
- Auth se comparte entre pestañas: si otra pestaña cierra sesión o entra con otra clave, la pantalla anterior vuelve a la portada y no puede emitir votos con la identidad de la otra persona.

## 🆘 En Caso de Compromiso

1. **Revoca TODAS las claves API inmediatamente**
2. **Revisa logs de Firebase** para actividad sospechosa
3. **Cambia configuraciones** de seguridad
4. **Notifica a tu equipo** sobre el incidente
5. **Considera rotar** otras credenciales relacionadas

## 📞 Recursos de Ayuda

- [Firebase Security](https://firebase.google.com/docs/projects/api-keys)
- [Google Cloud Security](https://cloud.google.com/security)
- [GitHub Security](https://docs.github.com/en/code-security)

---

**Recuerda: Nunca subas claves de API a repositorios públicos.**
