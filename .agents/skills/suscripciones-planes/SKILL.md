---
name: suscripciones-planes
description: Diseña planes, trial de 15 días, cuotas, entitlement checks, paywall, pagos y enforcement seguro de suscripciones para FullVentasVenezuela.
---

# Planes, suscripciones y prueba de 15 días

## Activación

Usa esta skill para precios, límites de artículos/usuarios/depósitos, trial, vencimiento, paywall, renovación, downgrade, cobros o control de uso.

## Reglas comerciales conocidas

- La prueba gratis dura 15 días, una sola vez por empresa según la política antifraude que se defina.
- Durante la prueba se pueden registrar hasta 100 artículos.
- Al vencer, la app presenta un modal bloqueante que invita a contratar un plan y permite cerrar sesión.
- Los datos de la empresa se conservan; no eliminar información por vencimiento.
- Planes propuestos: Premium Básico ($9/mes, 500 artículos), Premium Pro ($25/mes, 5.000 artículos), Premium Ultra ($59/mes, artículos ilimitados). Son precios de hipótesis y no deben codificarse como constantes dispersas.
- Límites de depósitos, usuarios, IA y funcionalidades se mantienen en `docs/RESUMEN_APP.md` hasta que el propietario los apruebe.

## Diseño de dominio

Inspecciona el esquema antes de crear migraciones. Entidades conceptuales:

- `planes`: nombre, estado, precio, moneda, periodicidad, `features`/límites versionados.
- `suscripciones`: empresa, plan, estado, inicio, vencimiento, proveedor y referencias de pago.
- `uso_mensual`: empresa, periodo, métrica, cantidad; evitar contadores que puedan incrementarse dos veces.
- `eventos_suscripcion`/auditoría: cambios de estado y origen del evento.

No fijes un JSON definitivo sin revisar tipos y consultas existentes. Usa restricciones, claves foráneas e índices. Dinero con `numeric`/unidades menores enteras, nunca `float`.

## Estados y reloj

Define transiciones permitidas, por ejemplo `trialing`, `active`, `past_due`, `expired`, `canceled`, `suspended`, según el proveedor de pago y reglas aprobadas. No confundas cancelación al final del periodo con vencimiento inmediato.

- Calcular trial y vencimientos con reloj de servidor/base de datos.
- Usar UTC en almacenamiento; convertir a zona local solo en presentación.
- Trial no se reinicia al reinstalar app ni cambiar de dispositivo.
- Evitar dos trials mediante reglas verificables (empresa/RIF/teléfono u otros identificadores) y revisión de privacidad/legalidad.
- El cliente no puede enviar o modificar `plan_id`, `status`, `trial_ends_at` o `period_ends_at` para elevar privilegios.

## Enforcement

- Crear una única capa de autorización/entitlements reutilizable en RPC/servidor.
- Validar suscripción y límite en la misma transacción que la mutación para evitar carreras.
- RLS protege filas por tenant y rol; las cuotas y reglas complejas pueden requerir RPC transaccional. No asumir que una política RLS aislada resuelve todos los casos.
- `SECURITY DEFINER` solo si es imprescindible, con `search_path` fijo, permisos mínimos y validación de `auth.uid()`.
- Probar todas las rutas de escritura: cliente Supabase, RPC, Edge Functions, bot-gateway y sincronización offline.
- Al alcanzar 100 artículos durante trial, bloquear altas adicionales y mostrar el mensaje de límite; no asumir que debe bloquearse toda la app antes del día 15.
- Al vencer el trial, aplicar el alcance de bloqueo aprobado. El modal es UX, no seguridad.
- Downgrade: no borrar datos excedentes; impedir nuevas altas o acciones que excedan límites y explicar cómo volver a operar.

## Cuotas de IA

- Registrar uso en backend, por tenant y periodo.
- Distinguir mensajes recibidos, tokens/costo de inferencia, audio procesado y audio generado si tienen costos distintos.
- Aplicar idempotencia por evento de canal para no cobrar dos veces.
- Rechazar excedentes de forma predecible y comunicar cuota restante.
- No usar contadores enviados por el cliente.

## Pagos y tiendas

Antes de programar cualquier pago:
1. Identificar si se vende una funcionalidad/servicio digital consumido dentro de la app, un bien/servicio físico o un servicio empresarial externo.
2. Consultar la política actual de Google Play Billing y las excepciones/programas aplicables a país, región, tipo de app y usuario.
3. Diseñar el flujo por plataforma sin asumir que un medio de pago externo está permitido.
4. Verificar políticas de Apple si se distribuye en iOS.
5. Verificar webhooks, firmas, idempotencia, reembolsos, renovaciones y conciliación.

Nunca almacenar datos completos de tarjetas. No activar una suscripción por una captura de pantalla o texto libre: requiere verificación confiable del pago.

## UX del paywall

- Mostrar plan actual, fecha de vencimiento, límites usados y próximos pasos.
- Mensaje claro: "Tu período de prueba terminó. Elige un plan para continuar".
- Acciones: ver planes/contratar y cerrar sesión.
- Explicar que los datos permanecen guardados.
- Evitar bloquear exportación o acceso a datos sin decisión comercial/legal explícita.
- Modal no cerrable accidentalmente si así se aprueba, pero debe ser accesible y permitir cerrar sesión.

## Pruebas

- Trial día 0, justo antes del vencimiento y justo después.
- Límite 99, 100 y 101 artículos.
- Dos solicitudes concurrentes para crear el artículo 100/101.
- Manipulación del reloj del teléfono.
- Sincronización offline posterior al vencimiento.
- Cambio de plan, renovación, pago fallido, reembolso y webhook duplicado.
- Dos empresas y roles diferentes.
- Downgrade con datos por encima del límite.

## Criterios de aceptación

- Límites y estado validados en servidor/transacción.
- Trial no reiniciable desde cliente.
- Datos preservados al vencer.
- Eventos de pago idempotentes y auditables.
- UX muestra estado real sin ser la única barrera.
- Política de tienda revisada y documentada para cada canal de distribución.
