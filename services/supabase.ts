import 'react-native-url-polyfill/auto';
import { createClient } from '@supabase/supabase-js';
import { AppState, Platform } from 'react-native';
import { SecureSessionStorage } from './secureStorage';

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL?.trim();
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY?.trim();

function decodeBase64UrlPayload(token: string): Record<string, unknown> | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    if (typeof atob !== 'function') return null;
    const decoded = atob(padded);
    return JSON.parse(decoded) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function assertSafeClientConfig(url: string | undefined, anonKey: string | undefined): {
  url: string;
  anonKey: string;
} {
  if (!url || !anonKey) {
    throw new Error(
      'Configuración de Supabase incompleta: define EXPO_PUBLIC_SUPABASE_URL y EXPO_PUBLIC_SUPABASE_ANON_KEY.'
    );
  }

  // Defensa en profundidad: bloquear claves privilegiadas (sb_secret_* o JWT service_role)
  if (anonKey.startsWith('sb_secret_')) {
    throw new Error(
      'Configuración insegura: EXPO_PUBLIC_SUPABASE_ANON_KEY no puede contener una Secret key (sb_secret_).'
    );
  }

  const payload = decodeBase64UrlPayload(anonKey);
  if (payload?.role === 'service_role') {
    throw new Error(
      'Configuración insegura: EXPO_PUBLIC_SUPABASE_ANON_KEY no puede contener una clave service_role.'
    );
  }

  return { url, anonKey };
}

const config = assertSafeClientConfig(supabaseUrl, supabaseAnonKey);

export const supabase = createClient(config.url, config.anonKey, {
  auth: {
    storage: SecureSessionStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Mantener el ciclo de auto-refresh sincronizado con el estado de la app en móvil
if (Platform.OS !== 'web') {
  AppState.addEventListener('change', (state) => {
    if (state === 'active') {
      supabase.auth.startAutoRefresh();
    } else {
      supabase.auth.stopAutoRefresh();
    }
  });
}
