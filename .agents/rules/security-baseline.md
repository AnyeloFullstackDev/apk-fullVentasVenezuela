---
trigger: always_on
---

# Línea base de seguridad FullVentas

- Considera todo input externo como no confiable: app, web, Telegram, WhatsApp, archivos, OCR, voz y salida de LLM.
- Aplica mínimo privilegio, defensa en profundidad, autorización por recurso y aislamiento multi-tenant.
- Nunca confíes en IDs de empresa, rol, precio, factor de presentación, stock o estado de suscripción enviados por el cliente.
- No expongas `service_role`, secretos de bot, claves privadas ni credenciales de infraestructura.
- No registres tokens, contraseñas, encabezados `Authorization`, datos completos de pago o transcripciones sensibles sin necesidad y retención definida.
- Toda mutación de inventario debe ser transaccional, idempotente y auditable.
- Revisa las skills de seguridad y sesión antes de cambios de auth, RLS, API, CORS o despliegue.
- No afirmes cumplimiento OWASP, Play Store o fiscal sin pruebas y evidencia verificable.
