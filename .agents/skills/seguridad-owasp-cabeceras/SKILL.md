---
name: seguridad-owasp-cabeceras
description: Diseña, implementa y audita cabeceras HTTP, HTTPS, CORS, CSP y controles de seguridad web/API para FullVentasVenezuela siguiendo OWASP y pruebas verificables.
---

# Seguridad OWASP y cabeceras HTTP

## Activación

Usa esta skill al trabajar con hosting web, Expo Web, reverse proxy, Node/Express, endpoints HTTP, CORS, CSP, cookies, headers, TLS o auditorías de seguridad.

## Principios

- Distingue la app nativa de la superficie web/API. Las cabeceras HTTP protegen respuestas HTTP consumidas por navegadores; no sustituyen controles nativos ni autorización del backend.
- Aplica OWASP Secure Headers, OWASP ASVS y OWASP API Security Top 10 como guías, verificando versiones vigentes.
- No copies una política CSP genérica sin inspeccionar recursos, dominios, OAuth, Supabase y necesidades reales de Expo Web.
- Usa HTTPS en todos los entornos salvo loopback local de desarrollo.
- No confíes en CORS como autenticación: CORS no impide llamadas desde clientes no navegador.

## Cabeceras de referencia

Configura y valida según el contexto:

- `Strict-Transport-Security`: solo en HTTPS y después de confirmar subdominios; `includeSubDomains`/`preload` requieren decisión consciente.
- `Content-Security-Policy`: preferir nonces/hashes y listas explícitas; evitar `unsafe-eval` y `unsafe-inline` salvo necesidad demostrada y mitigada.
- `X-Content-Type-Options: nosniff`.
- `Referrer-Policy: strict-origin-when-cross-origin` o más restrictiva compatible.
- `X-Frame-Options: DENY` como defensa heredada, además de `frame-ancestors` en CSP.
- `Permissions-Policy`: deshabilitar capacidades no utilizadas y habilitar solo las necesarias.
- `Cache-Control`: evitar cachear respuestas privadas/autenticadas; definir caché pública solo para recursos públicos.
- `Cross-Origin-Opener-Policy`, `Cross-Origin-Resource-Policy` y `Cross-Origin-Embedder-Policy`: evaluar compatibilidad; no habilitarlas a ciegas porque pueden romper OAuth, imágenes o integraciones.
- `X-XSS-Protection`: no añadir como control moderno; está obsoleto.

## CORS

1. Define allowlist exacta de orígenes web por entorno.
2. No reflejes cualquier `Origin`.
3. No uses `Access-Control-Allow-Origin: *` junto con credenciales.
4. Limita métodos y headers; gestiona preflight `OPTIONS`.
5. Si se usan cookies, configura `credentials` de forma explícita, `SameSite`, `Secure` y protección CSRF apropiada.
6. CORS no sustituye autenticación, autorización, CSRF ni RLS.

## Express

Antes de editar, inspecciona versión y middleware actual. Puedes evaluar Helmet, pero configura sus directivas explícitamente y prueba la app real. Coloca middleware de seguridad antes de rutas. Evita duplicar o contradecir cabeceras del proxy/CDN.

## API y errores

- Validar esquema, tamaño, tipo y frecuencia de cada entrada.
- Rate limit por IP y por identidad/tenant cuando corresponda.
- Limitar body, uploads, timeout y concurrencia.
- Responder errores genéricos al cliente; detalles solo en logs protegidos y saneados.
- No exponer stack traces, versiones, rutas internas ni secretos.
- Validar autorización en cada endpoint/RPC, incluso si el frontend oculta botones.

## Procedimiento de auditoría

1. Inventariar superficies HTTP y quién termina TLS.
2. Identificar dominios, subdominios, OAuth, Supabase y recursos externos.
3. Definir matriz de cabeceras por tipo de respuesta.
4. Implementar en el punto correcto (CDN, proxy, servidor o hosting).
5. Inspeccionar respuestas reales con `curl -I`/herramientas equivalentes en staging.
6. Probar CSP en modo report-only antes de enforcement si hay riesgo de romper recursos.
7. Ejecutar pruebas de CORS, clickjacking, MIME sniffing, cacheo privado y cookies.
8. Documentar excepciones, responsable y fecha de revisión.

## Criterios de aceptación

- HTTPS y redirección segura configurados.
- Cabeceras verificadas en respuestas reales, no solo en código.
- CSP no contiene excepciones amplias injustificadas.
- CORS limitado a orígenes y métodos necesarios.
- Endpoints privados no se cachean públicamente.
- No se confunde cabecera HTTP con autorización de negocio.
- Se registran pruebas y excepciones pendientes.

## Referencias

- OWASP Secure Headers Project: https://owasp.org/projects/secure-headers-project
- OWASP Cheat Sheet Series: https://cheatsheetseries.owasp.org/
- MDN HTTP headers: https://developer.mozilla.org/docs/Web/HTTP/Headers
