import AsyncStorage from '@react-native-async-storage/async-storage';
import NetInfo from '@react-native-community/netinfo';
import { supabase } from './supabase';
import { MovimientoInventarioPayload, OfflineMutationItem } from '@/types/database.types';

const LEGACY_QUEUE_KEY = '@offline_inventory_queue';
const QUEUE_KEY_PREFIX = '@fv_offline_queue';

function buildQueueKey(userId: string, empresaId: string): string {
  return `${QUEUE_KEY_PREFIX}:${userId}:${empresaId}`;
}

/**
 * Genera un UUID v4 válido para idempotencia (`client_mutation_id` en PostgreSQL).
 */
export function generarMutationId(): string {
  const globalCrypto = typeof globalThis !== 'undefined' ? (globalThis as { crypto?: Crypto }).crypto : undefined;
  if (globalCrypto && typeof globalCrypto.randomUUID === 'function') {
    return globalCrypto.randomUUID();
  }

  // Fallback compatible con Hermes cuando crypto.randomUUID no está disponible
  const bytes = new Uint8Array(16);
  if (globalCrypto && typeof globalCrypto.getRandomValues === 'function') {
    globalCrypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < 16; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;

  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function isTransientNetworkError(error: { code?: string; message?: string; status?: number } | null): boolean {
  if (!error) return false;
  if (typeof error.status === 'number' && error.status >= 500) return true;
  // Si el servidor devolvió un SQLSTATE PostgreSQL (ej. 42501, 22023, P0001, 23503), es rechazo de servidor, no de red
  if (error.code && /^[0-9A-Z]{5}$/.test(error.code)) {
    return false;
  }
  const msg = (error.message || '').toLowerCase();
  return (
    msg.includes('network') ||
    msg.includes('failed to fetch') ||
    msg.includes('timeout') ||
    msg.includes('aborted') ||
    msg.includes('offline')
  );
}

/**
 * Elimina la clave global heredada sin aislamiento por usuario/empresa.
 */
export async function purgarColaHeredada(): Promise<void> {
  try {
    await AsyncStorage.removeItem(LEGACY_QUEUE_KEY);
  } catch {
    // No bloquear arranque ni logout
  }
}

/**
 * Limpia la cola local privada de un usuario/empresa al cerrar sesión en dispositivo compartido.
 */
export async function limpiarColaUsuario(userId: string, empresaId: string): Promise<void> {
  if (!userId || !empresaId) return;
  try {
    await AsyncStorage.removeItem(buildQueueKey(userId, empresaId));
  } catch {
    // No bloquear logout
  }
}

/**
 * Obtiene las operaciones pendientes o en conflicto para el usuario y empresa activos.
 */
export async function obtenerColaPendiente(
  userId: string,
  empresaId: string
): Promise<OfflineMutationItem[]> {
  if (!userId || !empresaId) return [];
  try {
    const raw = await AsyncStorage.getItem(buildQueueKey(userId, empresaId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as OfflineMutationItem[]) : [];
  } catch {
    return [];
  }
}

export async function obtenerResumenCola(
  userId: string,
  empresaId: string
): Promise<{ pendientes: number; conflictos: number }> {
  const cola = await obtenerColaPendiente(userId, empresaId);
  let pendientes = 0;
  let conflictos = 0;
  for (const item of cola) {
    if (item.status === 'conflict') {
      conflictos++;
    } else {
      pendientes++;
    }
  }
  return { pendientes, conflictos };
}

/**
 * Guarda un movimiento en la cola local aislada por usuario y empresa.
 * AsyncStorage no es fuente autoritativa: el servidor revalidará todo al sincronizar.
 */
export async function encolarMovimientoOffline(params: {
  userId: string;
  empresaId: string;
  payload: MovimientoInventarioPayload;
  clientMutationId?: string;
}): Promise<OfflineMutationItem> {
  const { userId, empresaId, payload, clientMutationId } = params;

  if (!userId || !empresaId) {
    throw new Error('Se requiere sesión y empresa activas para encolar movimientos offline.');
  }

  if (payload.empresa_id !== empresaId) {
    throw new Error('La operación no corresponde a la empresa activa.');
  }

  const colaActual = await obtenerColaPendiente(userId, empresaId);
  const nuevoItem: OfflineMutationItem = {
    client_mutation_id: clientMutationId || generarMutationId(),
    expected_user_id: userId,
    expected_empresa_id: empresaId,
    client_created_at: new Date().toISOString(),
    status: 'pending',
    last_error: null,
    attempts: 0,
    payload,
  };

  colaActual.push(nuevoItem);
  await AsyncStorage.setItem(buildQueueKey(userId, empresaId), JSON.stringify(colaActual));
  return nuevoItem;
}

export type SyncQueueResult = {
  sincronizados: number;
  conflictos: number;
  erroresRed: number;
  pendientesRestantes: number;
};

/**
 * Sincroniza la cola local del usuario y empresa activos contra el RPC transaccional
 * e idempotente `registrar_movimiento_inventario`.
 *
 * - Si no hay sesión válida o cambió la cuenta, aborta sin enviar operaciones.
 * - Si el servidor rechaza por permiso/stock/validación, marca el ítem como `conflict`
 *   y conserva el motivo visible (nunca lo marca como sincronizado).
 */
export async function sincronizarColaOffline(
  userId: string,
  empresaId: string
): Promise<SyncQueueResult> {
  if (!userId || !empresaId) {
    return { sincronizados: 0, conflictos: 0, erroresRed: 0, pendientesRestantes: 0 };
  }

  const cola = await obtenerColaPendiente(userId, empresaId);
  if (cola.length === 0) {
    return { sincronizados: 0, conflictos: 0, erroresRed: 0, pendientesRestantes: 0 };
  }

  // Verificar que la sesión activa coincide exactamente con el propietario de la cola
  const {
    data: { session },
  } = await supabase.auth.getSession();

  if (!session?.user || session.user.id !== userId) {
    return {
      sincronizados: 0,
      conflictos: 0,
      erroresRed: 0,
      pendientesRestantes: cola.length,
    };
  }

  const colaActualizada: OfflineMutationItem[] = [];
  let sincronizados = 0;
  let conflictos = 0;
  let erroresRed = 0;

  for (const item of cola) {
    // Mantener conflictos previos intactos hasta revisión del usuario
    if (item.status === 'conflict') {
      colaActualizada.push(item);
      conflictos++;
      continue;
    }

    // Bloquear discrepancias de actor o empresa
    if (
      item.expected_user_id !== userId ||
      item.expected_empresa_id !== empresaId ||
      item.payload.empresa_id !== empresaId
    ) {
      colaActualizada.push({
        ...item,
        status: 'conflict',
        attempts: item.attempts + 1,
        last_error: 'Conflicto de cuenta o empresa: operación bloqueada.',
      });
      conflictos++;
      continue;
    }

    try {
      const { error } = await supabase.rpc('registrar_movimiento_inventario', {
        p_empresa_id: item.payload.empresa_id,
        p_producto_id: item.payload.producto_id,
        p_tipo_movimiento: item.payload.tipo_movimiento,
        p_cantidad: item.payload.cantidad,
        p_deposito_origen_id: item.payload.deposito_origen_id ?? null,
        p_deposito_destino_id: item.payload.deposito_destino_id ?? null,
        p_costo_unitario: item.payload.costo_unitario ?? 0,
        p_tasa_cambio_usada: item.payload.tasa_cambio_usada ?? 1,
        p_referencia: item.payload.referencia ?? null,
        p_observaciones: item.payload.observaciones ?? null,
        p_client_mutation_id: item.client_mutation_id,
      });

      if (!error) {
        sincronizados++;
      } else if (isTransientNetworkError(error)) {
        colaActualizada.push({
          ...item,
          status: 'pending',
          attempts: item.attempts + 1,
          last_error: 'Error temporal de conexión; se reintentará automáticamente.',
        });
        erroresRed++;
      } else {
        // Rechazo definitivo de servidor (permiso, stock, RLS, validación) -> conflicto visible
        colaActualizada.push({
          ...item,
          status: 'conflict',
          attempts: item.attempts + 1,
          last_error: error.message || 'Operación rechazada por el servidor.',
        });
        conflictos++;
      }
    } catch {
      colaActualizada.push({
        ...item,
        status: 'pending',
        attempts: item.attempts + 1,
        last_error: 'Sin conexión durante la sincronización.',
      });
      erroresRed++;
    }
  }

  await AsyncStorage.setItem(buildQueueKey(userId, empresaId), JSON.stringify(colaActualizada));

  return {
    sincronizados,
    conflictos,
    erroresRed,
    pendientesRestantes: colaActualizada.length,
  };
}

/**
 * Permite descartar explícitamente una operación en conflicto tras revisión del usuario.
 */
export async function descartarConflictoOffline(
  userId: string,
  empresaId: string,
  clientMutationId: string
): Promise<void> {
  if (!userId || !empresaId) return;
  const cola = await obtenerColaPendiente(userId, empresaId);
  const filtrada = cola.filter((item) => item.client_mutation_id !== clientMutationId);
  await AsyncStorage.setItem(buildQueueKey(userId, empresaId), JSON.stringify(filtrada));
}

/**
 * Marca una operación en conflicto nuevamente como pendiente para reintentar su sincronización
 * (por ejemplo, tras reponer stock o reactivar un depósito).
 */
export async function reintentarConflictoOffline(
  userId: string,
  empresaId: string,
  clientMutationId: string
): Promise<SyncQueueResult> {
  if (!userId || !empresaId) {
    return { sincronizados: 0, conflictos: 0, erroresRed: 0, pendientesRestantes: 0 };
  }
  const cola = await obtenerColaPendiente(userId, empresaId);
  const actualizada = cola.map((item) =>
    item.client_mutation_id === clientMutationId
      ? { ...item, status: 'pending' as const, last_error: null }
      : item
  );
  await AsyncStorage.setItem(buildQueueKey(userId, empresaId), JSON.stringify(actualizada));
  return sincronizarColaOffline(userId, empresaId);
}

/**
 * Listener de conectividad acotado a un usuario y empresa activos.
 */
export function inicializarListenerOffline(
  userId: string,
  empresaId: string,
  onSync?: (result: SyncQueueResult) => void
) {
  return NetInfo.addEventListener((state) => {
    const isOnline = Boolean(state.isConnected) && state.isInternetReachable !== false;
    if (isOnline && userId && empresaId) {
      sincronizarColaOffline(userId, empresaId).then((res) => {
        if ((res.sincronizados > 0 || res.conflictos > 0) && onSync) {
          onSync(res);
        }
      });
    }
  });
}
