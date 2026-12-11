# Seguridad de Sesión, RLS y Multi-Tenant en Supabase

Documento técnico de las medidas aplicadas según `.agents/skills/supabase-sesion-segura/SKILL.md`.

## 1. Persistencia de sesión por plataforma

Implementada en `services/secureStorage.ts` y `services/supabase.ts`:

- **Móvil (iOS / Android):**
  - Usa `expo-secure-store` (Keychain / Keystore) con `keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY`.
  - Fragmenta automáticamente valores en chunks de hasta 1800 bytes UTF-8 para evitar el límite nativo de ~2048 bytes por clave en Keychain/Keystore.
  - Migra de forma transparente sesiones previas guardadas en `AsyncStorage` y elimina la copia en texto plano.
  - No degrada silenciosamente a `AsyncStorage` si falla el almacenamiento seguro.
  - Sincroniza `supabase.auth.startAutoRefresh()` / `stopAutoRefresh()` con `AppState`.
- **Web (Expo `output: "static"`, SPA estática):**
  - En entorno SSR/Node (`typeof window === 'undefined'`) es no-op.
  - En navegador usa `window.localStorage` del cliente.
  - **Riesgo documentado:** al no existir todavía un BFF/servidor web con cookies `HttpOnly`, `Secure` y `SameSite`, los tokens en `localStorage` son vulnerables ante un ataque XSS. Antes de publicar la versión web en producción, es obligatorio aplicar cabeceras CSP estrictas, sanitización de entradas, auditoría de dependencias y evaluar migración a BFF con cookies `HttpOnly`.
- **Variables de entorno y secretos:**
  - `services/supabase.ts` exige `EXPO_PUBLIC_SUPABASE_URL` y `EXPO_PUBLIC_SUPABASE_ANON_KEY` y rechaza explícitamente en arranque cualquier JWT con `role: "service_role"`.
  - `.env` se añadió a `.gitignore` y se creó `.env.example`. Si `.env` ya estaba en el índice de Git, ejecutar `git rm --cached .env` sin borrar el archivo local.

## 2. Autenticación, onboarding y guardas de rutas

- `context/AuthContext.tsx` conserva Supabase Auth como única fuente de identidad.
- `signUp` ya no ejecuta 4 `INSERT` directos desde el cliente ni guarda `rol: 'admin'` en `user_metadata`; delega el alta atómica de `empresa`, `usuarios_empresa`, `ubicacion_depositos` y `depositos` al RPC `public.registrar_empresa_owner(...)`.
- Si Supabase tiene confirmación de correo habilitada (`session === null`), la UI informa al usuario sin dejar registros huérfanos.
- `app/_layout.tsx` bloquea el acceso a `(tabs)` siempre que no exista una membresía activa validada (`membershipStatus === 'active'`), y maneja expiración/revocación cerrando sesión de forma segura.
- Al cerrar sesión (`signOut`), se limpia la cola offline privada del usuario en el dispositivo y se purga cualquier clave heredada global (`@offline_inventory_queue`).

## 3. Migraciones SQL: RLS, trigger de stock y RPCs transaccionales

Archivos (aplicar en orden):
1. `supabase/migrations/20261211_001_rls_sesion_segura.sql`
2. `supabase/migrations/20261211_002_fix_stock_trigger_and_rpc.sql` (endurece el trigger existente `procesar_movimiento_inventario` con `FOR UPDATE`, manejo de `NULL`, `search_path` seguro y filtro `empresa_id`, evitando doble actualización de stock con el RPC).

### Qué aplica
1. Habilita RLS en las 11 tablas expuestas (`empresa`, `usuarios_empresa`, `ubicacion_depositos`, `depositos`, `monedas`, `tasas_cambio_globales`, `tasas_cambio_empresa`, `categorias`, `productos`, `inventario_stock`, `movimientos_inventario`).
2. Crea funciones helper `SECURITY DEFINER` con `SET search_path = public, pg_catalog`:
   - `public.es_miembro_activo(uuid)`
   - `public.es_admin_activo(uuid)`
3. Define políticas separadas por operación (`SELECT`, `INSERT`, `UPDATE`, `DELETE`) con `USING` y `WITH CHECK`, diferenciando `admin` vs `operador`.
4. Añade `client_mutation_id uuid` e índice único `(empresa_id, client_mutation_id)` en `movimientos_inventario`.
5. Crea RPCs `SECURITY DEFINER` con `REVOKE ALL FROM PUBLIC` y `GRANT EXECUTE TO authenticated`:
   - `public.registrar_empresa_owner(...)`
   - `public.registrar_movimiento_inventario(...)` (revalida usuario, membresía, rol, pertenencia de producto/depósito al tenant, stock con `FOR UPDATE` e idempotencia).

### Estrategia de rollback
Si se requiere revertir la migración en un entorno de desarrollo/staging:
1. Eliminar políticas creadas con `DROP POLICY IF EXISTS ...` sobre cada tabla afectada.
2. Eliminar funciones RPC/helper con `DROP FUNCTION IF EXISTS public.registrar_movimiento_inventario(...); DROP FUNCTION IF EXISTS public.registrar_empresa_owner(...); DROP FUNCTION IF EXISTS public.es_admin_activo(uuid); DROP FUNCTION IF EXISTS public.es_miembro_activo(uuid);`.
3. Opcionalmente eliminar índices nuevos y la columna `client_mutation_id` si no hay movimientos en producción que dependan de ella.
4. **No deshabilitar RLS en producción** sin cerrar primero el acceso API público.

## 4. Cola Offline aislada e idempotente

Implementada en `services/offlineQueue.ts`, `services/articulosService.ts` y `components/ui/OfflineBanner.tsx`:

- Almacenada bajo `@fv_offline_queue:<user_id>:<empresa_id>` (aislada por cuenta y empresa).
- Cada registro contiene `client_mutation_id` (UUID v4), `expected_user_id`, `expected_empresa_id`, `client_created_at`, `status` (`pending` | `conflict`), `attempts` y `last_error`.
- Al sincronizar, valida que la sesión activa coincida con `expected_user_id` y envía la operación al RPC `registrar_movimiento_inventario`.
- Los rechazos de servidor (permisos, stock insuficiente, validación) se conservan con `status: 'conflict'` y mensaje visible; nunca se marcan como sincronizados.

## 5. Verificación y matriz obligatoria de pruebas

1. Aplicar `supabase/migrations/20261211_001_rls_sesion_segura.sql` en el proyecto Supabase (desarrollo/staging).
2. Ejecutar `supabase/tests/rls_sesion_segura_test.sql` en el SQL Editor de Supabase o vía `psql` (corre en `BEGIN ... ROLLBACK` y valida los casos 1 a 6 + idempotencia).
3. Validar manualmente en app móvil/web los casos 7 y 8:
   - **Caso 7 (token expirado/revocado):** revocar sesión en Supabase Dashboard -> verificar cierre limpio y redirección a `/(auth)/login`.
   - **Caso 8 (dispositivo compartido):** encolar movimiento offline con Usuario A -> cerrar sesión -> iniciar con Usuario B -> verificar que Usuario B no ve ni sincroniza la cola de Usuario A.
