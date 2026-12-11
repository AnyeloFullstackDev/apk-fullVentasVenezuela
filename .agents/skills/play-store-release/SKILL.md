---
name: play-store-release
description: Prepara, audita y publica FullVentasVenezuela para Android mediante Expo/EAS, AAB firmado, requisitos técnicos, privacidad, seguridad y Google Play Console.
---

# Release Android y Google Play

## Activación

Usa esta skill para configurar Android, EAS Build, generar APK/AAB, firmar, preparar Play Console, Data safety, pruebas, versionado o publicar una actualización.

## Regla fundamental

No prometas que una app "cumple todos los requisitos" ni que Google la aprobará. La elegibilidad depende del binario, SDK/dependencias, contenido, declaraciones, cuenta, país, políticas vigentes y revisión de Google. Mantén una lista de evidencia y riesgos.

## Verificación de políticas actuales

Antes de cada release consulta fuentes oficiales:
- Target API: https://support.google.com/googleplay/android-developer/answer/11926878
- Política de pagos: https://support.google.com/googleplay/android-developer/answer/9858738
- Data safety: https://support.google.com/googleplay/android-developer/answer/10787469
- App content y políticas: https://support.google.com/googleplay/android-developer/
- Android 16 KB page size: https://developer.android.com/guide/practices/page-sizes

A fecha de la documentación consultada para este paquete (11-dic-2026), Google indica que desde el 31-ago-2026 nuevas apps y actualizaciones deben apuntar a Android 16/API 36 o superior. Revalidar justo antes de enviar, porque las fechas y excepciones pueden cambiar.

Las apps nuevas y actualizaciones que apunten a Android 15+ deben soportar páginas de memoria de 16 KB conforme al requisito vigente desde 1-nov-2025. Verificar bibliotecas nativas, Expo SDK, React Native y dependencias transitivas.

## APK vs AAB

- Para publicar una app nueva en Google Play, prepara normalmente un Android App Bundle (`.aab`) firmado y configura Play App Signing.
- Un `.apk` sirve para instalación/pruebas directas y ciertos flujos de testing, pero no sustituye el formato de publicación requerido para nuevas apps en Play.
- El usuario puede querer un APK de prueba además del AAB de producción; generar ambos solo si la configuración EAS lo permite y se solicita.
- No guardar keystores, credenciales EAS ni secretos en el repositorio.

## Inspección Expo/EAS

1. Leer `package.json`, `app.json`/`app.config.*`, `eas.json`, lockfile y plugins.
2. Confirmar identificador Android estable (`android.package`), nombre, iconos, splash, orientación y permisos.
3. Confirmar `version`, `android.versionCode` y estrategia de incremento.
4. Confirmar target SDK real del binario; no basta con escribir un número en una nota.
5. Revisar permisos Android solicitados y justificar cada uno.
6. Inspeccionar dependencias nativas y compatibilidad con 16 KB.
7. Revisar deep links, intent filters, backup, cleartext traffic y network security config.
8. Ejecutar `npx expo-doctor` y validar configuración Expo.
9. Probar build limpio en EAS; no asumir que un build local equivale a Play.

## Build y firma

- Configurar perfiles EAS separados: development, preview/internal y production.
- Usar AAB para producción.
- Activar Play App Signing y proteger la upload key.
- Guardar credenciales en EAS/gestor seguro; rotación y acceso mínimo.
- Mantener versionCode monotónico.
- Descargar artefacto y verificar firma, package ID, target SDK y metadatos.
- No publicar automáticamente sin aprobación expresa del propietario.

## Revisión de privacidad y políticas

- Publicar política de privacidad accesible y coherente con comportamiento real.
- Completar Data safety con datos realmente recogidos/compartidos, SDK de terceros, finalidades, retención y seguridad.
- Declarar permisos y uso de datos correctamente.
- Implementar eliminación de cuenta dentro y fuera de la app cuando aplique a cuentas creadas en la app; documentar qué datos se eliminan y qué se conserva por obligación legítima.
- Proveer contacto de soporte, clasificación de contenido, audiencia objetivo y demás formularios requeridos.
- Si hay login, proporcionar credenciales/instrucciones de revisión a Google cuando corresponda.
- No usar datos de prueba reales ni información personal de clientes en capturas o videos.
- Evaluar las obligaciones para servicios financieros/pagos si la funcionalidad llega a ese ámbito.

## Pagos y suscripciones

La app contempla planes que desbloquean funciones digitales. Antes de implementar compra desde Android, verificar la política vigente de Google Play Billing, programas regionales, excepciones y requisitos de divulgación. No asumir que un enlace a pago externo o transferencia es válido para todos los usuarios/regiones. Diseñar la política web y Android por separado si hace falta.

## Pruebas previas

- Instalar en dispositivos/emuladores representativos.
- Login, registro, recuperación, logout, deep links y expiración.
- RLS multi-tenant y roles.
- Offline, reconexión y cola pendiente.
- Suscripción activa/vencida y paywall.
- Compra/restauración si aplica.
- Accesibilidad, tamaños de pantalla, teclado, orientación y localización.
- Rendimiento, crash-free, consumo de batería y red.
- Notificaciones/permisos solo si existen y están justificados.
- Revisar logs para asegurarse de que no exponen tokens/datos personales.

## Pruebas de Play Console

- Internal testing antes de closed testing.
- Si la cuenta personal está sujeta al requisito de prueba cerrada, consultar el requisito actual directamente en Play Console/Help Center; no reutilizar cifras antiguas de testers/días sin verificación.
- Completar app access, Data safety, content rating, target audience, ads declaration y store listing.
- Probar el AAB en una pista de testing antes de producción.
- Revisar pre-launch report, crashes, ANR y warnings.

## Criterios de aceptación

- AAB firmado y subido a pista de prueba.
- Target API y 16 KB verificados con herramientas actuales.
- Privacidad/Data safety coherentes con SDK y tráfico reales.
- Eliminación de cuenta y soporte implementados cuando apliquen.
- Sin permisos injustificados ni secretos en el binario.
- Pruebas documentadas y revisión humana antes del rollout.
- Aprobación de Google no se da por garantizada.
