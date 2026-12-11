# Planes, Suscripciones, Prueba de 15 días y Enforcement en Servidor

Documento técnico del módulo de suscripciones implementado conforme a `.agents/skills/suscripciones-planes/SKILL.md`.

## 1. Modelo de dominio (PostgreSQL)

Migración: `supabase/migrations/20261211_003_suscripciones_planes.sql`.

- **`public.planes`**: catálogo versionado en base de datos (`trial`, `premium_basico`, `premium_pro`, `premium_ultra`) con precios en `numeric(12,2)` (nunca `float`), límites (`max_productos`, `max_depositos`, `max_usuarios`, `cuota_ia_mensual`) y banderas funcionales. El plan Ultra aplica topes técnicos anti-abuso (`50000` artículos, `100` depósitos, `100` usuarios) marcados con `es_ilimitado_comercial = true`.
- **`public.suscripciones`**: una suscripción vigente por empresa (`UNIQUE (empresa_id)`), estados controlados (`trialing`, `active`, `past_due`, `expired`, `canceled`, `suspended`), timestamps UTC de servidor (`inicio_at`, `trial_ends_at`, `period_ends_at`), `trial_consumido`, `identificacion_fiscal_norm` y referencias desacopladas de proveedor de pago.
- **`public.uso_mensual`**: contadores por `(empresa_id, periodo YYYY-MM, metrica)` preparados para cuotas mensuales (ej. IA texto/voz).
- **`public.eventos_suscripcion`**: trazabilidad auditable de cambios de plan/estado con unicidad `(origen, event_id_externo)` para idempotencia de futuros webhooks de pago.

## 2. Seguridad, RLS y reloj autoritativo

- **RLS en las 4 tablas:** los clientes `authenticated` únicamente tienen `SELECT` (planes activos, su propia suscripción/uso y auditoría para `admin`). **No existen políticas `INSERT`/`UPDATE`/`DELETE` desde cliente**: ningún usuario puede cambiar `plan_codigo`, `estado`, `trial_ends_at` ni `period_ends_at`.
- **Reloj de servidor (UTC):** toda evaluación de vigencia usa `timezone('utc', now())` dentro de `public.verificar_entitlement_empresa` y `public.obtener_estado_suscripcion`. Manipular la fecha/hora del teléfono no reactiva ni extiende la prueba.
- **Trial único:** `registrar_empresa_owner` asigna 15 días de prueba en UTC. Si otra empresa ya consumió un trial con la misma `identificacion_fiscal` normalizada, la nueva empresa inicia en `expired` (sin segundo trial gratis) y registra `TRIAL_OMITIDO_RIF_DUPLICADO`.

## 3. Enforcement transaccional y protección contra carreras

- `public.verificar_entitlement_empresa(empresa_id, recurso)` bloquea la fila de `public.suscripciones` con `FOR UPDATE`, serializando solicitudes concurrentes de la misma empresa (evita carreras en artículo 100 vs 101).
- Triggers `BEFORE INSERT OR UPDATE` en `productos`, `categorias`, `ubicacion_depositos`, `depositos` y `usuarios_empresa` aplican la validación en la misma transacción que cada escritura.
- `public.registrar_movimiento_inventario` valida `verificar_entitlement_empresa(p_empresa_id, 'movimientos')`, garantizando que **la sincronización offline posterior al vencimiento** sea rechazada por el servidor con `P0002` (quedando visible como conflicto en la cola local).
- **Límite antes del vencimiento vs vencimiento:**
  - Durante los 15 días de trial, al llegar a 100 artículos se bloquea el artículo 101 (`P0003`), pero el usuario puede seguir editando y registrando movimientos.
  - Al vencer el trial (`P0002`), se bloquean las escrituras en servidor y aparece `PaywallModal` en la app. **Nunca se borran datos** de la empresa.
  - En downgrade con datos por encima del nuevo límite, se conservan todos los registros y solo se impiden nuevas altas excedentes.

## 4. Desacoplamiento de pagos y políticas de tiendas

El motor de suscripciones está desacoplado de cualquier pasarela de pago:
- **No se activan planes desde el cliente** ni mediante texto libre o captura de pantalla.
- **Android (Google Play):** antes de habilitar compras dentro de la app Android, revisar las políticas vigentes de **Google Play Billing** (compras digitales in-app) y validar en backend las notificaciones RTA/webhooks con firma e idempotencia (`event_id_externo`).
- **Web / otros canales:** toda activación o renovación debe procesarse vía backend/Edge Function verificando firma de webhook, idempotencia, reembolsos y conciliación antes de actualizar `public.suscripciones` y registrar en `public.eventos_suscripcion`.

## 5. Pruebas y rollback

### Pruebas SQL
1. Aplicar `supabase/migrations/20261211_003_suscripciones_planes.sql` en Supabase SQL Editor.
2. Ejecutar `supabase/tests/suscripciones_planes_test.sql` (corre en `BEGIN ... ROLLBACK` y verifica los casos 1-8).
3. Re-ejecutar `supabase/tests/rls_sesion_segura_test.sql` para confirmar que no hubo regresiones.

### Estrategia de rollback
1. Eliminar los 5 triggers `enforce_suscripcion_*`.
2. Restaurar `registrar_empresa_owner` y `registrar_movimiento_inventario` a la versión de `001`/`002`.
3. Eliminar funciones `obtener_estado_suscripcion`, `verificar_entitlement_empresa`, `trg_enforce_suscripcion_escritura`, `normalizar_identificacion_fiscal`.
4. Conservar o respaldar `suscripciones` y `eventos_suscripcion` antes de hacer `DROP TABLE` en entornos con datos reales.
