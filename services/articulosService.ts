import NetInfo from '@react-native-community/netinfo';
import { supabase } from './supabase';
import { encolarMovimientoOffline, generarMutationId } from './offlineQueue';
import { formatearErrorSuscripcion } from './suscripcionesService';
import {
  MovimientoInventarioPayload,
  Producto,
  ProductoConDetalles,
} from '@/types/database.types';

/**
 * Obtener productos activos (no eliminados lógicamente) de la empresa autorizada.
 */
export async function getProductos(empresaId: string): Promise<Producto[]> {
  if (!empresaId) {
    throw new Error('Se requiere una empresa activa para consultar productos.');
  }

  const { data, error } = await supabase
    .from('productos')
    .select('*')
    .eq('empresa_id', empresaId)
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  if (error) {
    throw error;
  }
  return (data || []) as Producto[];
}

/**
 * Obtener productos junto con su categoría y el stock total agregado entre depósitos.
 */
export async function getProductosConStock(
  empresaId: string,
  opts?: { soloActivos?: boolean }
): Promise<ProductoConDetalles[]> {
  if (!empresaId) {
    throw new Error('Se requiere una empresa activa para consultar productos.');
  }

  let query = supabase
    .from('productos')
    .select('*, categoria:categorias(id, nombre, activa), inventario_stock(cantidad)')
    .eq('empresa_id', empresaId)
    .is('deleted_at', null)
    .order('created_at', { ascending: false });

  if (opts?.soloActivos) {
    query = query.eq('activo', true);
  }

  const { data, error } = await query;
  if (error) throw error;

  return (data || []).map((row: Record<string, unknown>) => {
    const rawCat = row.categoria;
    const categoria = Array.isArray(rawCat) ? rawCat[0] ?? null : rawCat ?? null;
    const stocks = Array.isArray(row.inventario_stock)
      ? (row.inventario_stock as { cantidad?: number | string | null }[])
      : [];
    const stock_total = stocks.reduce((acc, item) => acc + Number(item.cantidad ?? 0), 0);

    const { inventario_stock: _ignored, ...rest } = row;
    return {
      ...(rest as Producto),
      precio_base: Number(rest.precio_base ?? 0),
      costo_base: Number(rest.costo_base ?? 0),
      categoria,
      stock_total,
    } as ProductoConDetalles;
  });
}

function validarDatosProducto(input: {
  nombre?: string;
  unidad_medida?: string;
  precio_base?: number;
  costo_base?: number;
}) {
  if (input.nombre !== undefined && input.nombre.trim().length < 2) {
    throw new Error('El nombre del producto debe tener al menos 2 caracteres.');
  }
  if (input.unidad_medida !== undefined && input.unidad_medida.trim().length === 0) {
    throw new Error('La unidad de medida es obligatoria (ej. UND, KG, LT).');
  }
  if (
    input.precio_base !== undefined &&
    (!Number.isFinite(input.precio_base) || input.precio_base < 0)
  ) {
    throw new Error('El precio base debe ser un número mayor o igual a 0.');
  }
  if (
    input.costo_base !== undefined &&
    (!Number.isFinite(input.costo_base) || input.costo_base < 0)
  ) {
    throw new Error('El costo base debe ser un número mayor o igual a 0.');
  }
}

/**
 * Crear un producto nuevo (requiere rol admin y suscripción/cuota válida en servidor).
 * El enforcement transaccional de cuotas (`max_productos`) lo realiza PostgreSQL
 * con bloqueo `FOR UPDATE` en `enforce_suscripcion_productos`.
 */
export async function crearProducto(
  producto: Omit<Producto, 'id' | 'created_at' | 'updated_at'>
): Promise<Producto> {
  if (!producto.empresa_id) {
    throw new Error('Se requiere una empresa válida para crear el producto.');
  }

  validarDatosProducto({
    nombre: producto.nombre,
    unidad_medida: producto.unidad_medida,
    precio_base: producto.precio_base,
    costo_base: producto.costo_base,
  });

  const { data, error } = await supabase
    .from('productos')
    .insert([
      {
        empresa_id: producto.empresa_id,
        categoria_id: producto.categoria_id || null,
        sku: producto.sku?.trim().toUpperCase() || null,
        nombre: producto.nombre.trim(),
        descripcion: producto.descripcion?.trim() || null,
        unidad_medida: producto.unidad_medida.trim().toUpperCase(),
        precio_base: producto.precio_base,
        costo_base: producto.costo_base,
        activo: producto.activo ?? true,
      },
    ])
    .select()
    .single();

  if (error) {
    throw new Error(formatearErrorSuscripcion(error, 'No se pudo crear el producto.'));
  }
  return data as Producto;
}

export async function actualizarProducto(
  empresaId: string,
  productoId: string,
  cambios: {
    categoria_id?: string | null;
    sku?: string | null;
    nombre?: string;
    descripcion?: string | null;
    unidad_medida?: string;
    precio_base?: number;
    costo_base?: number;
    activo?: boolean;
  }
): Promise<Producto> {
  if (!empresaId || !productoId) {
    throw new Error('Datos insuficientes para actualizar el producto.');
  }

  validarDatosProducto({
    nombre: cambios.nombre,
    unidad_medida: cambios.unidad_medida,
    precio_base: cambios.precio_base,
    costo_base: cambios.costo_base,
  });

  const payload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (cambios.categoria_id !== undefined) payload.categoria_id = cambios.categoria_id || null;
  if (cambios.sku !== undefined) payload.sku = cambios.sku?.trim().toUpperCase() || null;
  if (cambios.nombre !== undefined) payload.nombre = cambios.nombre.trim();
  if (cambios.descripcion !== undefined) {
    payload.descripcion = cambios.descripcion?.trim() || null;
  }
  if (cambios.unidad_medida !== undefined) {
    payload.unidad_medida = cambios.unidad_medida.trim().toUpperCase();
  }
  if (cambios.precio_base !== undefined) payload.precio_base = cambios.precio_base;
  if (cambios.costo_base !== undefined) payload.costo_base = cambios.costo_base;
  if (cambios.activo !== undefined) payload.activo = cambios.activo;

  const { data, error } = await supabase
    .from('productos')
    .update(payload)
    .eq('id', productoId)
    .eq('empresa_id', empresaId)
    .is('deleted_at', null)
    .select()
    .single();

  if (error) throw error;
  return data as Producto;
}

export async function cambiarEstadoProducto(
  empresaId: string,
  productoId: string,
  activo: boolean
): Promise<Producto> {
  return actualizarProducto(empresaId, productoId, { activo });
}

/**
 * Eliminación lógica para preservar integridad referencial con movimientos históricos.
 */
export async function eliminarProductoLogico(
  empresaId: string,
  productoId: string
): Promise<void> {
  if (!empresaId || !productoId) {
    throw new Error('Datos insuficientes para eliminar el producto.');
  }

  const now = new Date().toISOString();
  const { error } = await supabase
    .from('productos')
    .update({
      activo: false,
      deleted_at: now,
      updated_at: now,
    })
    .eq('id', productoId)
    .eq('empresa_id', empresaId)
    .is('deleted_at', null);

  if (error) throw error;
}

function isNetworkFailure(error: { code?: string; message?: string } | null): boolean {
  if (!error) return false;
  if (error.code && /^[0-9A-Z]{5}$/.test(error.code)) {
    return false;
  }
  const msg = (error.message || '').toLowerCase();
  return msg.includes('network') || msg.includes('failed to fetch') || msg.includes('timeout');
}

/**
 * Registra un movimiento de inventario usando el RPC transaccional e idempotente
 * `registrar_movimiento_inventario`, con soporte offline aislado por usuario/empresa.
 */
export async function registrarMovimientoInventario(params: {
  userId: string;
  empresaId: string;
  payload: MovimientoInventarioPayload;
}): Promise<{ offline: boolean; success: boolean; clientMutationId: string }> {
  const { userId, empresaId, payload } = params;

  if (!userId || !empresaId) {
    throw new Error('Debes tener una sesión y empresa activas para registrar movimientos.');
  }

  if (payload.empresa_id !== empresaId) {
    throw new Error('La empresa del movimiento no coincide con tu empresa activa.');
  }

  const clientMutationId = generarMutationId();
  const netState = await NetInfo.fetch();
  const isOffline = !netState.isConnected || netState.isInternetReachable === false;

  if (isOffline) {
    await encolarMovimientoOffline({
      userId,
      empresaId,
      payload,
      clientMutationId,
    });
    return { offline: true, success: true, clientMutationId };
  }

  const { error } = await supabase.rpc('registrar_movimiento_inventario', {
    p_empresa_id: payload.empresa_id,
    p_producto_id: payload.producto_id,
    p_tipo_movimiento: payload.tipo_movimiento,
    p_cantidad: payload.cantidad,
    p_deposito_origen_id: payload.deposito_origen_id ?? null,
    p_deposito_destino_id: payload.deposito_destino_id ?? null,
    p_costo_unitario: payload.costo_unitario ?? 0,
    p_tasa_cambio_usada: payload.tasa_cambio_usada ?? 1,
    p_referencia: payload.referencia ?? null,
    p_observaciones: payload.observaciones ?? null,
    p_client_mutation_id: clientMutationId,
  });

  if (error) {
    // Si la falla es estrictamente de conectividad, encolar con el mismo clientMutationId
    if (isNetworkFailure(error)) {
      await encolarMovimientoOffline({
        userId,
        empresaId,
        payload,
        clientMutationId,
      });
      return { offline: true, success: true, clientMutationId };
    }
    throw error;
  }

  return { offline: false, success: true, clientMutationId };
}
