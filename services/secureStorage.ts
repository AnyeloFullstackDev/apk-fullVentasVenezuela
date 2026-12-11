import { Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as SecureStore from 'expo-secure-store';

/**
 * Límite conservador por chunk en bytes UTF-8 para expo-secure-store.
 * En iOS Keychain / Android Keystore el límite práctico por entrada ronda los 2048 bytes.
 */
const MAX_CHUNK_BYTES = 1800;

const SECURE_STORE_OPTIONS: SecureStore.SecureStoreOptions = {
  keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
};

function sanitizeKey(key: string): string {
  // expo-secure-store solo permite [a-zA-Z0-9._-]
  return key.replace(/[^a-zA-Z0-9._-]/g, '_');
}

function metaKey(safeKey: string): string {
  return `${safeKey}.__chunks`;
}

function chunkKey(safeKey: string, index: number): string {
  return `${safeKey}.__c${index}`;
}

function utf8ByteLength(str: string): number {
  let bytes = 0;
  for (let i = 0; i < str.length; i++) {
    const code = str.charCodeAt(i);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      // Par sustituto UTF-16 -> 4 bytes UTF-8
      bytes += 4;
      i++;
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function splitIntoUtf8Chunks(value: string, maxBytes: number): string[] {
  if (utf8ByteLength(value) <= maxBytes) {
    return [value];
  }

  const chunks: string[] = [];
  let current = '';
  let currentBytes = 0;

  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    let char = value[i];
    let charBytes = 1;

    if (code < 0x80) {
      charBytes = 1;
    } else if (code < 0x800) {
      charBytes = 2;
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < value.length) {
      char = value.slice(i, i + 2);
      charBytes = 4;
      i++;
    } else {
      charBytes = 3;
    }

    if (currentBytes + charBytes > maxBytes && current.length > 0) {
      chunks.push(current);
      current = char;
      currentBytes = charBytes;
    } else {
      current += char;
      currentBytes += charBytes;
    }
  }

  if (current.length > 0) {
    chunks.push(current);
  }

  return chunks;
}

async function deleteSecureChunks(safeKey: string): Promise<void> {
  const countRaw = await SecureStore.getItemAsync(metaKey(safeKey), SECURE_STORE_OPTIONS);
  const count = countRaw ? Number.parseInt(countRaw, 10) : 0;

  if (Number.isFinite(count) && count > 0) {
    for (let i = 0; i < count; i++) {
      await SecureStore.deleteItemAsync(chunkKey(safeKey, i), SECURE_STORE_OPTIONS);
    }
  }

  await SecureStore.deleteItemAsync(metaKey(safeKey), SECURE_STORE_OPTIONS);
  await SecureStore.deleteItemAsync(safeKey, SECURE_STORE_OPTIONS);
}

async function writeSecureValue(rawKey: string, value: string): Promise<void> {
  const safeKey = sanitizeKey(rawKey);
  const chunks = splitIntoUtf8Chunks(value, MAX_CHUNK_BYTES);

  // Obtener conteo previo para limpiar chunks sobrantes si el nuevo valor es más corto
  const prevCountRaw = await SecureStore.getItemAsync(metaKey(safeKey), SECURE_STORE_OPTIONS);
  const prevCount = prevCountRaw ? Number.parseInt(prevCountRaw, 10) : 0;

  for (let i = 0; i < chunks.length; i++) {
    await SecureStore.setItemAsync(chunkKey(safeKey, i), chunks[i], SECURE_STORE_OPTIONS);
  }
  await SecureStore.setItemAsync(metaKey(safeKey), String(chunks.length), SECURE_STORE_OPTIONS);

  if (Number.isFinite(prevCount) && prevCount > chunks.length) {
    for (let i = chunks.length; i < prevCount; i++) {
      await SecureStore.deleteItemAsync(chunkKey(safeKey, i), SECURE_STORE_OPTIONS);
    }
  }

  // Asegurar que no quede una copia heredada en AsyncStorage sin cifrar
  try {
    await AsyncStorage.removeItem(rawKey);
  } catch {
    // No bloquear escritura segura si la limpieza heredada falla
  }
}

async function readSecureValue(rawKey: string): Promise<string | null> {
  const safeKey = sanitizeKey(rawKey);
  const countRaw = await SecureStore.getItemAsync(metaKey(safeKey), SECURE_STORE_OPTIONS);

  if (countRaw) {
    const count = Number.parseInt(countRaw, 10);
    if (!Number.isFinite(count) || count <= 0) {
      return null;
    }

    const parts: string[] = [];
    for (let i = 0; i < count; i++) {
      const part = await SecureStore.getItemAsync(chunkKey(safeKey, i), SECURE_STORE_OPTIONS);
      if (part === null) {
        // Estado inconsistente: limpiar para forzar reautenticación segura
        await deleteSecureChunks(safeKey);
        return null;
      }
      parts.push(part);
    }
    return parts.join('');
  }

  // Compatibilidad si existía una entrada directa sin chunking
  const direct = await SecureStore.getItemAsync(safeKey, SECURE_STORE_OPTIONS);
  if (direct !== null) {
    return direct;
  }

  // Migración transparente única desde AsyncStorage heredado hacia SecureStore
  try {
    const legacyValue = await AsyncStorage.getItem(rawKey);
    if (legacyValue !== null) {
      await writeSecureValue(rawKey, legacyValue);
      return legacyValue;
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Adaptador de almacenamiento de sesión por plataforma para Supabase Auth:
 *
 * - Móvil (iOS / Android): usa `expo-secure-store` (Keychain / Keystore) con
 *   chunking automático <= 1800 bytes UTF-8 y `WHEN_UNLOCKED_THIS_DEVICE_ONLY`.
 *   Nunca persiste tokens nuevos en AsyncStorage (no cifrado).
 * - Web (Expo static SPA): en SSR (`typeof window === 'undefined'`) es no-op;
 *   en navegador usa `window.localStorage`.
 *   NOTA DE SEGURIDAD WEB: al ser una SPA estática sin BFF todavía, los tokens
 *   en `localStorage` son sensibles a XSS. Mitigar obligatoriamente con CSP
 *   estricto, sanitización, auditoría de dependencias y evaluar migración a BFF
 *   con cookies `HttpOnly`, `Secure` y `SameSite` en producción web.
 */
export const SecureSessionStorage = {
  getItem: async (key: string): Promise<string | null> => {
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined' || !window.localStorage) {
        return null;
      }
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    }

    try {
      return await readSecureValue(key);
    } catch {
      return null;
    }
  },

  setItem: async (key: string, value: string): Promise<void> => {
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined' || !window.localStorage) {
        return;
      }
      try {
        window.localStorage.setItem(key, value);
      } catch {
        // Ignorar errores de cuota/modo privado sin exponer el valor
      }
      return;
    }

    try {
      await writeSecureValue(key, value);
    } catch {
      // No degradar silenciosamente a AsyncStorage en texto plano
      throw new Error('No se pudo guardar la sesión de forma segura en el dispositivo.');
    }
  },

  removeItem: async (key: string): Promise<void> => {
    if (Platform.OS === 'web') {
      if (typeof window === 'undefined' || !window.localStorage) {
        return;
      }
      try {
        window.localStorage.removeItem(key);
      } catch {
        // Ignorar errores de limpieza en navegador
      }
      return;
    }

    try {
      await deleteSecureChunks(sanitizeKey(key));
    } catch {
      // Continuar con limpieza heredada
    }

    try {
      await AsyncStorage.removeItem(key);
    } catch {
      // Ignorar si no existía entrada heredada
    }
  },
};
