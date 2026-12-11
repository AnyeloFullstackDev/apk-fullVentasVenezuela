import { supabase } from './supabase';
import { Categoria } from '@/types/database.types';

export async function getCategorias(
  empresaId: string,
  opts?: { soloActivas?: boolean }
): Promise<Categoria[]> {
  if (!empresaId) {
    throw new Error('Se requiere una empresa activa para consultar categorías.');
  }

  let query = supabase
    .from('categorias')
    .select('*')
    .eq('empresa_id', empresaId)
    .order('nombre', { ascending: true });

  if (opts?.soloActivas) {
    query = query.eq('activa', true);
  }

  const { data, error } = await query;
  if (error) throw error;
  return (data || []) as Categoria[];
}

export async function crearCategoria(params: {
  empresaId: string;
  nombre: string;
  descripcion?: string | null;
}): Promise<Categoria> {
  const nombreLimpio = params.nombre.trim();
  if (!params.empresaId) {
    throw new Error('Se requiere una empresa activa.');
  }
  if (nombreLimpio.length < 2) {
    throw new Error('El nombre de la categoría debe tener al menos 2 caracteres.');
  }

  const { data, error } = await supabase
    .from('categorias')
    .insert([
      {
        empresa_id: params.empresaId,
        nombre: nombreLimpio,
        descripcion: params.descripcion?.trim() || null,
        activa: true,
      },
    ])
    .select()
    .single();

  if (error) throw error;
  return data as Categoria;
}

export async function actualizarCategoria(
  empresaId: string,
  categoriaId: string,
  cambios: {
    nombre?: string;
    descripcion?: string | null;
    activa?: boolean;
  }
): Promise<Categoria> {
  if (!empresaId || !categoriaId) {
    throw new Error('Datos insuficientes para actualizar la categoría.');
  }

  const payload: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (cambios.nombre !== undefined) {
    const nombreLimpio = cambios.nombre.trim();
    if (nombreLimpio.length < 2) {
      throw new Error('El nombre de la categoría debe tener al menos 2 caracteres.');
    }
    payload.nombre = nombreLimpio;
  }
  if (cambios.descripcion !== undefined) {
    payload.descripcion = cambios.descripcion?.trim() || null;
  }
  if (cambios.activa !== undefined) {
    payload.activa = cambios.activa;
  }

  const { data, error } = await supabase
    .from('categorias')
    .update(payload)
    .eq('id', categoriaId)
    .eq('empresa_id', empresaId)
    .select()
    .single();

  if (error) throw error;
  return data as Categoria;
}

export async function cambiarEstadoCategoria(
  empresaId: string,
  categoriaId: string,
  activa: boolean
): Promise<Categoria> {
  return actualizarCategoria(empresaId, categoriaId, { activa });
}
