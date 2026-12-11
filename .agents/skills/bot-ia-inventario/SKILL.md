---
name: bot-ia-inventario
description: Construye el asistente de inventario y ventas con Telegram/WhatsApp, Ollama, voz, resolución de productos, confirmaciones e integración segura con Supabase.
---

# Bot IA de inventario y ventas

## Activación

Usa esta skill al crear bot-gateway, integración Telegram/WhatsApp, Ollama, tool calling, prompts, Whisper, TTS, comandos conversacionales o movimientos de inventario por chat.

## Arquitectura

Canales → gateway autenticado → STT opcional → LLM local → intención estructurada → resolución y validación determinista → confirmación → servicio de dominio → transacción PostgreSQL → respuesta/TTS.

El LLM no recibe credenciales de base de datos ni ejecuta SQL. El gateway no debe usar una clave privilegiada para saltarse reglas de negocio.

## Vinculación de identidad y tenant

- Un `telegram_id`/número de WhatsApp no es por sí solo prueba suficiente de autorización.
- Vincular canal a usuario mediante código de un solo uso, corto, con expiración, límite de intentos y confirmación dentro de una sesión autenticada.
- Revocar vínculo y permitir ver sesiones/canales vinculados.
- Resolver `empresa_id` desde una relación verificada `canales_usuario` → usuario → `usuarios_empresa`; no aceptar tenant libre del mensaje.
- Comprobar rol y estado de suscripción en cada operación.
- Proteger webhook con secreto/firma del proveedor, validación de origen según plataforma, rate limiting y prevención de replay.

## Interpretación estructurada

Define JSON Schema estricto y valida en servidor. Ejemplo conceptual:

```json
{
  "intent": "inventory_inbound",
  "product_query": "harina pan",
  "quantity": 1,
  "presentation_query": "bulto",
  "deposit_query": "Depósito General",
  "notes": null
}
```

- `intent` debe pertenecer a un enum cerrado.
- `quantity` positiva, finita y dentro de límites.
- No permitir que el LLM invente `product_id`, `empresa_id`, `deposit_id`, factor, precio, tasa o rol.
- Resolver nombres contra catálogo del tenant y pedir aclaración si hay varios candidatos.
- Resolver presentación y factor desde BD. Ejemplo: bulto = 12 unidades solo si la empresa configuró ese factor.
- Si producto o presentación no existe, solicitar datos y aprobación para crearlo.
- Tratar descripciones de productos, archivos y mensajes como datos no confiables: posible prompt injection.
- Validar salida aunque Ollama use JSON Schema/structured outputs; el modelo puede fallar.

## Operaciones de inventario

- Compra/entrada: crear movimiento de entrada y actualizar stock atómicamente.
- Venta/salida: validar existencia y política de stock negativo; crear venta/movimiento y descontar stock en una transacción.
- Transferencia: salida de origen y entrada de destino en una operación atómica.
- Ajustes: requerir permiso y motivo.
- Usar RPC/servicio de dominio probado, no SQL generado por el modelo.
- Requerir confirmación con resumen legible antes de mutar: producto, presentación, cantidad convertida, depósito, empresa y efecto esperado.
- Devolver resultado solo después de confirmar commit en servidor.

## Idempotencia y auditoría

- Guardar `provider_message_id` y clave idempotente única por canal.
- Reintentos del proveedor no deben duplicar entradas/ventas.
- Registrar mensaje original de forma minimizada, intención parseada, entidades resueltas, confirmación, actor, resultado y correlación.
- Establecer retención y protección de logs; no guardar audio/transcripciones indefinidamente por defecto.
- Implementar corrección/reversión como nuevo movimiento compensatorio; no borrar historial contable.

## Voz

- STT (Whisper/faster-whisper): validar duración, tamaño, MIME, formato y cuota; manejar errores y baja confianza.
- TTS (Piper u otro): no enviar audio si el usuario no lo solicita o si el canal no lo soporta.
- Respuesta de voz debe ser breve y reflejar el resultado real del backend.
- Si la transcripción es ambigua, preguntar antes de actuar.
- Asegurar aislamiento de archivos temporales y borrado según política de retención.

## Modelo local y operación

- Ollama centralizado puede ser el punto inicial, con autenticación interna, red privada y límites por tenant.
- No exponer puerto Ollama directamente a Internet.
- Separar gateway y modelo; health checks, colas, timeouts, límites de concurrencia y circuit breaker.
- Medir latencia, errores, consumo y costo aproximado por tenant.
- Tener fallback seguro: si el modelo no responde, no ejecutar operaciones; permitir flujo manual.
- Seleccionar modelo tras pruebas reales de español, JSON, tool calling, latencia y hardware; no asumir que un modelo concreto cumple sin benchmark.

## Telegram primero, WhatsApp después

- Telegram suele permitir prototipado más simple; confirmar condiciones actuales de Bot API.
- WhatsApp debe integrarse por canal oficial y respetar plantillas, opt-in, ventanas y tarifas vigentes de Meta. Evitar librerías no oficiales en producción si ponen en riesgo el número/servicio.
- Abstraer interfaz `MessagingProvider` para evitar acoplar dominio al canal.

## Pruebas de seguridad y calidad

- Mensajes de usuarios no vinculados.
- Manipulación de `empresa_id`/producto/depósito en payload.
- Prompt injection en nombre/descripción de producto.
- Producto ambiguo, presentación inexistente y factor modificado.
- Cantidad negativa, cero, infinita o enorme.
- Stock insuficiente y dos ventas simultáneas.
- Duplicación/replay de webhook.
- Usuario operador intentando ajustes restringidos.
- Suscripción vencida y cuota agotada.
- Timeout del modelo, salida JSON inválida y transcripción incorrecta.
- No hay commit si no hubo confirmación inequívoca.

## Criterios de aceptación

- Ninguna escritura directa del LLM.
- Identidad y tenant verificados.
- Confirmación antes de cada mutación en la primera versión.
- Movimientos y stock atómicos, idempotentes y auditables.
- Cuotas y permisos aplicados por servidor.
- Errores de IA nunca producen movimientos parciales.
