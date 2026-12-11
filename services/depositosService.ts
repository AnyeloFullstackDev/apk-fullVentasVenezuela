import { supabase } from './supabase';
import { formatearErrorSuscripcion } from './suscripcionesService';
import { Deposito, DepositoConUbicacion, UbicacionDeposito } from '@/types/database.types';

export async function getUbicaciones(
  empresaId: string,
  opts?: { soloActivas?: boolean }
): Promise<UbicacionDeposito[]> {
  if (!empresaId) {
    throw new Error('Se requiere una empresa activa para consultar sedes/ubicaciones.');
  }

  let query = supabase
    .from('ubicacion_depositos')
    .select('*')
    .eq('empresa_id', empresaId)
    .order('nombre', { ascending: true });

  if (opts?.soloActivas) {
    query = query.eq('activa', true);
  }

  const { data, error } = await query;
  if (error) throw error;
  return (data || []) as UbicacionDeposito[];
}

export async function crearUbicacion(params: {
  empresaId: string;
  nombre: string;
  direccion?: string | null;
  ciudad?: string | null;
  estado_provincia?: string | null;
  codigo_postal?: string | null;
}): Promise<UbicacionDeposito> {
  const nombreLimpio = params.nombre.trim();
  if (!params.empresaId) {
    throw new Error('Se requiere una empresa activa.');
  }
  if (nombreLimpio.length < 2) {
    throw new Error('El nombre de la sede debe tener al menos 2 caracteres.');
  }

  const { data, error } = await supabase
    .from('ubicacion_depositos')
    .insert([
      {
        empresa_id: params.empresaId,
        nombre: nombreLimpio,
        direccion: params.direccion?.trim() || null,
        ciudad: params.ciudad?.trim() || null,
        estado_provincia: params.estado_provincia?.trim() || null,
        codigo_postal: params.codigo_postal?.trim() || null,
        activa: true,
      },
    ])
    .select()
    .single();

  if (error) throw error;
  return data as UbicacionDeposito;
}

export async function actualizarUbicacion(
  empresaId: string,
  ubicacionId: string,
  cambios: {
    nombre?: string;
    direccion?: string | null;
    ciudad?: string | null;
    estado_provincia?: string | null;
    codigo_postal?: string | null;
    activa?: boolean;
  }
): Promise<UbicacionDeposito> {
  if (!empresaId || !ubicacionId) {
    throw new Error('Datos insuficientes para actualizar la sede.');
  }

  const payload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (cambios.nombre !== undefined) {
    const nombreLimpio = cambios.nombre.trim();
    if (nombreLimpio.length < 2) {
      throw new Error('El nombre de la sede debe tener al menos 2 caracteres.');
    }
    payload.nombre = nombreLimpio;
  }
  if (cambios.direccion !== undefined) payload.direccion = cambios.direccion?.trim() || null;
  if (cambios.ciudad !== undefined) payload.ciudad = cambios.ciudad?.trim() || null;
  if (cambios.estado_provincia !== undefined) {
    payload.estado_provincia = cambios.estado_provincia?.trim() || null;
  }
  if (cambios.codigo_postal !== undefined) {
    payload.codigo_postal = cambios.codigo_postal?.trim() || null;
  }
  if (cambios.activa !== undefined) payload.activa = cambios.activa;

  const { data, error } = await supabase
    .from('ubicacion_depositos')
    .update(payload)
    .eq('id', ubicacionId)
    .eq('empresa_id', empresaId)
    .select()
    .single();

  if (error) throw error;
  return data as UbicacionDeposito;
}

export async function getDepositos(
  empresaId: string,
  opts?: { soloActivos?: boolean }
): Promise<DepositoConUbicacion[]> {
  if (!empresaId) {
    throw new Error('Se requiere una empresa activa para consultar depósitos.');
  }

  let query = supabase
    .from('depositos')
    .select('*, ubicacion:ubicacion_depositos(id, nombre, ciudad, activa)')
    .eq('empresa_id', empresaId)
    .order('nombre', { ascending: true });

  if (opts?.soloActivos) {
    query = query.eq('activo', true);
  }

  const { data, error } = await query;
  if (error) throw error;

  return (data || []).map((row: Record<string, unknown>) => {
    const rawUbicacion = row.ubicacion;
    const ubicacion = Array.isArray(rawUbicacion) ? rawUbicacion[0] ?? null : rawUbicacion ?? null;
    return {
      ...(row as Deposito),
      ubicacion,
    } as DepositoConUbicacion;
  });
}

export async function crearDeposito(params: {
  empresaId: string;
  ubicacion_id: string;
  nombre: string;
  codigo?: string | null;
  descripcion?: string | null;
}): Promise<Deposito> {
  const nombreLimpio = params.nombre.trim();
  if (!params.empresaId) {
    throw new Error('Se requiere una empresa activa.');
  }
  if (!params.ubicacion_id) {
    throw new Error('Debes seleccionar una sede/ubicación para el depósito.');
  }
  if (nombreLimpio.length < 2) {
    throw new Error('El nombre del depósito debe tener al menos 2 caracteres.');
  }

  const { data, error } = await supabase
    .from('depositos')
    .insert([
      {
        empresa_id: params.empresaId,
        ubicacion_id: params.ubicacion_id,
        nombre: nombreLimpio,
        codigo: params.codigo?.trim().toUpperCase() || null,
        descripcion: params.descripcion?.trim() || null,
        activo: true,
      },
    ])
    .select()
    .single();

  if (error) {
    throw new Error(formatearErrorSuscripcion(error, 'No se pudo crear el depósito.'));
  }
  return data as Deposito;
}

export async function actualizarDeposito(
  empresaId: string,
  depositoId: string,
  cambios: {
    ubicacion_id?: string;
    nombre?: string;
    codigo?: string | null;
    descripcion?: string | null;
    activo?: boolean;
  }
): Promise<Deposito> {
  if (!empresaId || !depositoId) {
    throw new Error('Datos insuficientes para actualizar el depósito.');
  }

  const payload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (cambios.ubicacion_id !== undefined) {
    if (!cambios.ubicacion_id) {
      throw new Error('Debes seleccionar una sede válida.');
    }
    payload.ubicacion_id = cambios.ubicacion_id;
  }
  if (cambios.nombre !== undefined) {
    const nombreLimpio = cambios.nombre.trim();
    if (nombreLimpio.length < 2) {
      throw new Error('El nombre del depósito debe tener al menos 2 caracteres.');
    }
    payload.nombre = nombreLimpio;
  }
  if (cambios.codigo !== undefined) {
    payload.codigo = cambios.codigo?.trim().toUpperCase() || null;
  }
  if (cambios.descripcion !== undefined) {
    payload.descripcion = cambios.descripcion?.trim() || null;
  }
  if (cambios.activo !== undefined) {
    payload.activo = cambios.activo;
  }

  const { data, error } = await supabase
    .from('depositos')
    .update(payload)
    .eq('id', depositoId)
    .eq('empresa_id', empresaId)
    .select()
    .single();

  if (error) {
    throw new Error(formatearErrorSuscripcion(error, 'No se pudo crear el depósito.'));
  }
  return data as Deposito;
}

export async function cambiarEstadoDeposito(
  empresaId: string,
  depositoId: string,
  activo: boolean
): Promise<Deposito> {
  return actualizarDeposito(empresaId, depositoId, { activo });
}
