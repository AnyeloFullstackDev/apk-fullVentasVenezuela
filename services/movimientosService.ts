import { supabase } from './supabase';
import {
  MovimientoConDetalles,
  StockPorDeposito,
  TipoMovimiento,
} from '@/types/database.types';

function unwrapSingle<T>(value: unknown): T | null {
  if (!value) return null;
  if (Array.isArray(value)) return (value[0] as T) ?? null;
  return value as T;
}

/**
 * Consulta el historial de movimientos de inventario de la empresa activa
 * desambiguando las dos relaciones FK hacia `depositos`.
 */
export async function getMovimientos(
  empresaId: string,
  opts?: { tipo?: TipoMovimiento | 'ALL'; limite?: number }
): Promise<MovimientoConDetalles[]> {
  if (!empresaId) {
    throw new Error('Se requiere una empresa activa para consultar movimientos.');
  }

  let query = supabase
    .from('movimientos_inventario')
    .select(
      `
      *,
      producto:productos(id, nombre, sku, unidad_medida),
      deposito_origen:depositos!movimientos_inventario_deposito_origen_id_fkey(id, nombre, codigo),
      deposito_destino:depositos!movimientos_inventario_deposito_destino_id_fkey(id, nombre, codigo)
    `
    )
    .eq('empresa_id', empresaId)
    .order('created_at', { ascending: false })
    .limit(opts?.limite ?? 100);

  if (opts?.tipo && opts.tipo !== 'ALL') {
    query = query.eq('tipo_movimiento', opts.tipo);
  }

  const { data, error } = await query;
  if (error) throw error;

  return (data || []).map((row: Record<string, unknown>) => ({
    ...(row as MovimientoConDetalles),
    cantidad: Number(row.cantidad ?? 0),
    costo_unitario: Number(row.costo_unitario ?? 0),
    tasa_cambio_usada: Number(row.tasa_cambio_usada ?? 1),
    producto: unwrapSingle(row.producto),
    deposito_origen: unwrapSingle(row.deposito_origen),
    deposito_destino: unwrapSingle(row.deposito_destino),
  }));
}

/**
 * Consulta el stock actual desglosado por depósito y producto.
 */
export async function getStockPorDeposito(
  empresaId: string,
  opts?: { depositoId?: string }
): Promise<StockPorDeposito[]> {
  if (!empresaId) {
    throw new Error('Se requiere una empresa activa para consultar stock.');
  }

  let query = supabase
    .from('inventario_stock')
    .select(
      `
      *,
      producto:productos(id, nombre, sku, unidad_medida, activo),
      deposito:depositos(id, nombre, codigo, activo)
    `
    )
    .eq('empresa_id', empresaId)
    .order('updated_at', { ascending: false });

  if (opts?.depositoId) {
    query = query.eq('deposito_id', opts.depositoId);
  }

  const { data, error } = await query;
  if (error) throw error;

  return (data || []).map((row: Record<string, unknown>) => ({
    ...(row as StockPorDeposito),
    cantidad: Number(row.cantidad ?? 0),
    stock_minimo: Number(row.stock_minimo ?? 0),
    stock_maximo: Number(row.stock_maximo ?? 0),
    producto: unwrapSingle(row.producto),
    deposito: unwrapSingle(row.deposito),
  }));
}
