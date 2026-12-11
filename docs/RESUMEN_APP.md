# FullVentasVenezuela — resumen funcional y técnico

**Estado:** MVP temprano. **Documento base:** 11 de diciembre de 2026.  
Este documento refleja el contexto suministrado por el propietario; los elementos marcados como objetivo o pendiente no deben tratarse como funcionalidades ya terminadas.

## 1. Visión del producto

FullVentasVenezuela es una aplicación móvil y web multiplataforma para que empresas venezolanas administren inventario, compras/entradas, ventas, facturación y depósitos. Debe soportar:

- Multi-empresa (multi-tenant) con aislamiento estricto de datos.
- Múltiples depósitos y transferencias.
- Multi-moneda y tasas de cambio.
- Operación offline-first con sincronización controlada.
- Planes comerciales y prueba inicial de 15 días.
- Asistente conversacional de IA local mediante Ollama, inicialmente por Telegram y posteriormente WhatsApp, con texto y voz.

## 2. Stack conocido

- Frontend: Expo SDK 54, React Native 0.81.5, React 19, TypeScript, Expo Router; `typedRoutes` y `reactCompiler` mencionados como habilitados.
- Backend/BD: Supabase Auth y PostgreSQL mediante `@supabase/supabase-js`.
- Offline: `@react-native-community/netinfo` y `@react-native-async-storage/async-storage`.
- IA objetivo: servicio Node.js/Express (`bot-gateway`), Ollama, Whisper/faster-whisper para voz a texto y Piper u otro TTS para voz de salida.

Antes de implementar, inspeccionar versiones y configuración reales. No actualizar dependencias automáticamente.

## 3. Modelo de dominio conocido

Tablas mencionadas en el contexto: `empresa`, `usuarios_empresa` (roles `admin` y `operador`), `ubicacion_depositos`, `depositos`, `monedas`, `tasas_cambio_globales`, `tasas_cambio_empresa`, `categorias`, `productos`, `inventario_stock`, `movimientos_inventario`.

Tipos de movimiento: `ENTRADA`, `SALIDA`, `TRANSFERENCIA`, `AJUSTE_POSITIVO`, `AJUSTE_NEGATIVO`.

Entidades futuras propuestas (no asumir que existen): `presentaciones`, `planes`, `suscripciones`, `uso_mensual`, `canales_usuario`, `mensajes_bot`, además de ventas, facturas y documentos relacionados.

### Presentaciones y unidades

El stock debe almacenarse en una unidad base definida por producto. Las presentaciones convierten unidades comerciales a unidades base. Ejemplo: 1 bulto de harina PAN puede equivaler a 12 unidades, pero ese factor debe ser configurado y persistido por la empresa; no debe inferirlo el LLM. Deben soportarse conversiones decimales solo si el dominio y precisión del producto lo permiten.

## 4. Estado conocido

### Implementado (verificado en repositorio)

- Esquema inicial de base de datos (`db.sql`) y tipos (`types/database.types.ts`).
- Migraciones SQL de RLS multi-tenant por rol, trigger de stock endurecido (`FOR UPDATE`), idempotencia y RPCs transaccionales ([20261211_001_rls_sesion_segura.sql](file:///home/anyelo111/proyectos/FullVentasVenezuela/supabase/migrations/20261211_001_rls_sesion_segura.sql), [20261211_002_fix_stock_trigger_and_rpc.sql](file:///home/anyelo111/proyectos/FullVentasVenezuela/supabase/migrations/20261211_002_fix_stock_trigger_and_rpc.sql)) — **aplicadas y verificadas en Supabase** con `supabase/tests/rls_sesion_segura_test.sql` (casos 1-6, idempotencia y control de stock).
- Supabase Auth y contexto de autenticación endurecido (`context/AuthContext.tsx`) con validación de membresía activa y limpieza en cierre de sesión.
- Persistencia de sesión cifrada en móvil con `expo-secure-store` y chunking seguro (`services/secureStorage.ts`, `services/supabase.ts`); web SPA documentada en `docs/SEGURIDAD_SUPABASE.md`.
- Onboarding atómico de propietario, empresa, sede principal y depósito `DEP-01` vía RPC `registrar_empresa_owner`.
- Protección/navegación entre autenticación, pantalla de bloqueo sin membresía y pestañas (`app/_layout.tsx`, `app/index.tsx`).
- Cola offline aislada por `(user_id, empresa_id)` con `client_mutation_id` idempotente, manejo visible de conflictos y banner de conectividad (`services/offlineQueue.ts`, `services/articulosService.ts`, `components/ui/OfflineBanner.tsx`).
- CRUD operativo multi-tenant y por rol (`admin` escribe, `operador` solo lectura) de **productos** (con búsqueda, filtro por categoría, stock agregado y borrado lógico), **categorías**, **depósitos** y **sedes/ubicaciones** (`services/articulosService.ts`, `services/categoriasService.ts`, `services/depositosService.ts`, `app/(tabs)/productos.tsx`, `app/(tabs)/depositos.tsx`) + panel de inicio con contadores reales (`app/(tabs)/index.tsx`).
- Registro y listado real de **movimientos de inventario** (`ENTRADA`, `SALIDA`, `TRANSFERENCIA`, `AJUSTE_POSITIVO`, `AJUSTE_NEGATIVO`), consulta de **stock por depósito** y vista operativa de **cola offline** con reintento y descarte de conflictos (`services/movimientosService.ts`, `app/(tabs)/movimientos.tsx`).
- Motor de **planes, trial de 15 días, cuotas en servidor y paywall** (`supabase/migrations/20261211_003_suscripciones_planes.sql`, `supabase/tests/suscripciones_planes_test.sql`, `services/suscripcionesService.ts`, `components/ui/TrialBanner.tsx`, `components/ui/PaywallModal.tsx`, `app/(tabs)/planes.tsx`) — **migración 003 y pruebas SQL aplicadas y verificadas en Supabase** (sin regresiones en `rls_sesion_segura_test.sql`); pasarela de pagos/Google Play Billing desacoplada para integración posterior.
- Tema oscuro y componentes UI base.

### Pendiente según el contexto

- Entidad y CRUD de presentaciones/factores de conversión por producto.
- Gestión de monedas y tasas.
- Ventas y facturación.
- Pasarela de pagos verificada / Google Play Billing para activación de planes.
- Bot de IA, canales y voz.
- Preparación y publicación Android.

### Limpieza mencionada

- Cambiar `name: "stickersmash"` en `package.json`.
- Sustituir README genérico de Expo.

Confirmar el estado actual en el repositorio antes de marcar tareas como pendientes o terminadas.

## 5. Arquitectura objetivo de IA

```text
Telegram / WhatsApp / App
        │ texto o nota de voz
        ▼
Bot Gateway (Node/Express)
        │ autenticación del canal + resolución de empresa/usuario
        ▼
Whisper (si hay audio) → Ollama (intención estructurada)
        │
        ▼
Validador determinista + resolución de producto/presentación
        │
        ▼
Resumen y confirmación explícita del usuario
        │
        ▼
Servicio de dominio autorizado
        │
        ▼
RPC/transacción PostgreSQL → movimiento + stock + auditoría
        │
        ▼
Respuesta textual y TTS opcional
```

**Principio:** el modelo nunca escribe directamente en la base de datos ni decide permisos, empresa, factor de conversión, precio final o stock. La IA produce una intención candidata; el backend resuelve entidades, valida y solicita confirmación antes de ejecutar.

## 6. Plan comercial propuesto

Precios y límites son hipótesis iniciales, pendientes de validar con costos reales de infraestructura, soporte, IA y comisiones de cobro.

| Característica | Prueba gratis | Premium Básico | Premium Pro | Premium Ultra |
|---|---:|---:|---:|---:|
| Precio mensual de referencia | $0 | $9 | $25 | $59 |
| Precio anual de referencia | — | $90 | $250 | $590 |
| Duración | 15 días, una vez | Mensual/anual | Mensual/anual | Mensual/anual |
| Artículos | 100 | 500 | 5.000 | Ilimitados |
| Depósitos | 1 | 2 | 5 | Ilimitados |
| Usuarios | 1 | 3 | 10 | Ilimitados |
| Monedas | 1 | Multi-moneda | Multi-moneda | Multi-moneda |
| Tasas | Manual | Manual | BCV automática | BCV + historial |
| Movimientos | Básicos | Entradas/salidas + transferencias | Todos | Todos |
| Offline | Sí | Sí | Sí | Sí |
| Ventas/facturación | No | Ventas básicas | Facturación | Completa + notas de crédito |
| IA | No | Texto, cuota mensual | Texto + voz, cuota mensual | Texto + voz, cuota superior/definida |
| Reportes | Stock | Diarios | Rangos, margen y productos destacados | Avanzados + exportación |
| Soporte | FAQ | Email | Prioritario | Onboarding prioritario |

No implementar "ilimitado" sin protección contra abuso y límites técnicos razonables. Los cupos de IA deben ser explícitos, medibles y visibles al cliente.

### Prueba y vencimiento

- Al crear la empresa: asignar una única prueba de 15 días con hora de inicio y vencimiento calculados en servidor.
- Durante la prueba: permitir hasta 100 artículos.
- Al llegar al límite: impedir crear más artículos y explicar el límite.
- En los días previos: avisos configurables (propuesta: días 10, 13 y 14).
- Al vencer: mostrar paywall bloqueante para las operaciones que el negocio defina; conservar datos.
- La regla comercial debe definir qué pasa con lectura, exportación, acceso a facturas y cierre de sesión. No eliminar datos por vencimiento.
- La UI no es una frontera de seguridad. Toda escritura debe validar suscripción en backend.
- Los elementos excedentes al bajar de plan no se borran: se bloquean nuevas altas/operaciones que excedan el plan y se ofrece regularización.

### Pagos

Separar el motor de suscripciones de los proveedores de pago. La distribución por Google Play puede imponer requisitos específicos de Google Play Billing para ventas digitales dentro de la app; no asumir que pago móvil, Zelle, Binance Pay o enlaces externos están permitidos en todos los países/casos. Revisar la política vigente y las excepciones regionales antes de habilitar flujos.

## 7. Seguridad y privacidad

- RLS para aislamiento por empresa; validar rol y membresía en cada operación.
- No usar `service_role` en Expo ni en clientes.
- Supabase Auth es la fuente de identidad; no crear un sistema paralelo de sesiones.
- Almacenamiento seguro de credenciales en móvil y manejo apropiado de cookies/sesión en web.
- HTTPS, cabeceras HTTP seguras en web/API, CORS restrictivo y rate limiting.
- OWASP MASVS para app móvil y OWASP ASVS/API Security para backend.
- Logs sin tokens, contraseñas, datos financieros innecesarios ni contenido sensible.
- Retención, exportación y eliminación de datos conforme a la política de privacidad y requisitos legales aplicables.

## 8. Roadmap sugerido

1. Inspección y estabilización del esquema/RLS y auth existentes.
2. CRUD de categorías, productos, presentaciones y depósitos.
3. Movimientos reales transaccionales e idempotentes.
4. Suscripciones, cuotas, prueba y paywall con enforcement en servidor.
5. Ventas, caja, facturación y reportes.
6. Gateway Telegram texto, vinculación segura, Ollama y confirmaciones.
7. Voz: Whisper y TTS.
8. Seguridad, pruebas, privacidad y observabilidad.
9. Build Android AAB, pruebas internas/cerradas y publicación.
10. WhatsApp y capacidades avanzadas.

## 9. Decisiones abiertas

- ¿Ollama centralizado o instalación por empresa? La primera versión puede centralizarlo, aislando datos y cuotas por tenant.
- ¿Qué reglas fiscales y formatos de facturación aplican al mercado objetivo? Requiere análisis legal/fiscal actualizado.
- ¿Qué pasarela y flujo de pago se usarán en web y Android?
- ¿Qué significa exactamente "facturación completa" en cada país/escenario?
- ¿Qué nivel de acceso de solo lectura tendrá una empresa cuando venza su suscripción?
- ¿Qué cuotas concretas de IA ofrecerá cada plan?
