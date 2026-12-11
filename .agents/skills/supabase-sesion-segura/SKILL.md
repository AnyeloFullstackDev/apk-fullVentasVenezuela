---
name: supabase-sesion-segura
description: Implementa y revisa autenticación Supabase, persistencia de sesión, autorización por roles, RLS y aislamiento multi-tenant en Expo React Native y web.
---

# Sesión segura con Supabase

## Activación

Usa esta skill para login, registro, refresh, logout, AuthContext, almacenamiento de sesión, políticas RLS, roles, permisos, acceso a datos o cambios en Supabase.

## Regla principal

El proyecto ya utiliza Supabase Auth. Conserva esa fuente de identidad y el flujo existente tras inspeccionarlo. No introduzcas JWT propio ni una sesión paralela sin una decisión arquitectónica explícita.

## Inspección inicial

- Localiza cliente Supabase, `AuthContext`, providers, hooks y rutas protegidas.
- Revisa `app.json`, dependencias, versión de `supabase-js` y configuración web/nativa.
- Inspecciona SQL, funciones, grants y RLS reales.
- Identifica si Expo Web comparte cliente con SSR o si es una SPA.
- No asumas que `AsyncStorage` es almacenamiento cifrado.

## Persistencia de sesión

- En móvil, utiliza un adaptador de almacenamiento seguro compatible con Expo y el ciclo de refresh de Supabase; evalúa `expo-secure-store` para secretos/tokens y límites de tamaño/plataforma. No guardes tokens en AsyncStorage sin análisis de riesgo documentado.
- En web, protege tokens frente a XSS: preferir arquitectura de servidor/BFF con cookies `HttpOnly`, `Secure`, `SameSite` cuando la arquitectura lo permita. Si la app SPA usa almacenamiento del SDK, documenta el riesgo XSS y refuerza CSP, sanitización y dependencias.
- No guardes tokens en logs, analytics, URL, deep links ni estado persistente de Zustand.
- Nunca incluyas `service_role` en `EXPO_PUBLIC_*`.
- Maneja expiración, refresh, errores de red, revocación y logout.
- Al cerrar sesión, limpia estado sensible y datos locales asociados al usuario; no borres datos de negocio compartidos sin autorización.

## Multi-tenant y RLS

- La pertenencia a empresa debe verificarse desde tablas/relaciones protegidas, no desde un `empresa_id` que el cliente pueda manipular.
- Habilita RLS en todas las tablas expuestas por la API.
- Crea políticas separadas y explícitas para `SELECT`, `INSERT`, `UPDATE` y `DELETE`.
- Comprueba `WITH CHECK` en inserciones/actualizaciones para impedir mover filas a otro tenant.
- Evalúa funciones SQL `SECURITY DEFINER`: `search_path` fijo, permisos mínimos, validación interna de identidad y revocación de ejecución pública cuando corresponda.
- No concedas acceso general por tener sesión válida.
- Aplica autorización de rol (`admin`, `operador`) también en operaciones RPC y Edge Functions.
- No uses `service_role` para saltarse RLS en operaciones normales de usuario.

## Pruebas obligatorias

Matriz mínima:
1. Usuario A de empresa A accede a sus datos.
2. Usuario A intenta leer/modificar datos de empresa B: debe fallar.
3. Usuario B de empresa B no ve datos de A.
4. Operador intenta una acción exclusiva de admin: debe fallar.
5. Usuario sin sesión intenta mutar: debe fallar.
6. Cambiar manualmente IDs en payload no amplía permisos.
7. Token expirado/revocado y refresh fallido se manejan correctamente.
8. Logout en dispositivo compartido no deja sesión ni cola privada accesible.

## Offline

- AsyncStorage/SQLite local no es una fuente autoritativa.
- Cada operación en cola incluye identificador idempotente, actor/tenant esperado, fecha cliente informativa y payload validable.
- Al sincronizar, backend vuelve a comprobar usuario, membresía, rol, suscripción, stock y reglas actuales.
- No confiar en timestamps del dispositivo para vencimientos.
- Si una operación es rechazada, conservar un estado visible de conflicto; no marcarla como sincronizada.
- Aislar colas por usuario/empresa y limpiar o bloquear al cambiar de cuenta.

## Criterios de aceptación

- No hay secretos privilegiados en bundle ni repositorio.
- RLS habilitada y probada en cada tabla expuesta.
- Pruebas multi-tenant y de roles pasan.
- Persistencia de sesión apropiada por plataforma.
- Refresh, expiración, logout y cambio de cuenta probados.
- Cola offline no evade políticas de servidor.

## Referencias

- Supabase Auth: https://supabase.com/docs/guides/auth
- Supabase Row Level Security: https://supabase.com/docs/guides/database/postgres/row-level-security
- Supabase API keys: https://supabase.com/docs/guides/api/api-keys
- OWASP MASVS: https://mas.owasp.org/MASVS/
