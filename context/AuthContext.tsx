import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Session, User } from '@supabase/supabase-js';
import { supabase } from '@/services/supabase';
import { limpiarColaUsuario, purgarColaHeredada } from '@/services/offlineQueue';
import { getEstadoSuscripcion } from '@/services/suscripcionesService';
import { Empresa, EstadoSuscripcion, RegistroOwnerParams } from '@/types/database.types';

export type MembershipStatus = 'loading' | 'active' | 'missing' | 'error';

type AuthContextType = {
  user: User | null;
  session: Session | null;
  empresaId: string | null;
  nombreEmpresa: string | null;
  empresa: Empresa | null;
  rol: 'admin' | 'operador' | null;
  suscripcion: EstadoSuscripcion | null;
  loading: boolean;
  membershipStatus: MembershipStatus;
  authError: string | null;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  signUp: (params: RegistroOwnerParams) => Promise<{ error: Error | null; successMessage?: string }>;
  signOut: () => Promise<void>;
  refrescarEmpresa: () => Promise<void>;
  refrescarSuscripcion: () => Promise<void>;
};

const AuthContext = createContext<AuthContextType>({} as AuthContextType);

function isAuthSessionError(error: { code?: string; status?: number; message?: string } | null): boolean {
  if (!error) return false;
  if (error.status === 401) return true;
  if (error.code === 'PGRST301' || error.code === 'PGRST303') return true;
  const msg = (error.message || '').toLowerCase();
  return msg.includes('jwt') || msg.includes('invalid refresh token') || msg.includes('session_not_found');
}

export const AuthProvider = ({ children }: { children: React.ReactNode }) => {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [empresaId, setEmpresaId] = useState<string | null>(null);
  const [nombreEmpresa, setNombreEmpresa] = useState<string | null>(null);
  const [empresa, setEmpresa] = useState<Empresa | null>(null);
  const [rol, setRol] = useState<'admin' | 'operador' | null>(null);
  const [suscripcion, setSuscripcion] = useState<EstadoSuscripcion | null>(null);
  const [loading, setLoading] = useState(true);
  const [membershipStatus, setMembershipStatus] = useState<MembershipStatus>('loading');
  const [authError, setAuthError] = useState<string | null>(null);

  // Evita condiciones de carrera entre getSession() y onAuthStateChange()
  const requestIdRef = useRef(0);
  const activeIdentityRef = useRef<{ userId: string | null; empresaId: string | null }>({
    userId: null,
    empresaId: null,
  });

  const limpiarEstadoTenant = useCallback(() => {
    setEmpresaId(null);
    setNombreEmpresa(null);
    setEmpresa(null);
    setRol(null);
    setSuscripcion(null);
    activeIdentityRef.current = { userId: null, empresaId: null };
  }, []);

  const cargarSuscripcion = useCallback(async (targetEmpresaId: string) => {
    try {
      const estado = await getEstadoSuscripcion(targetEmpresaId);
      setSuscripcion(estado);
    } catch {
      // Si la migración 003 aún no está aplicada o no hay red, no bloquear el arranque
      // (el servidor siempre aplicará el enforcement real en escritura).
      setSuscripcion(null);
    }
  }, []);

  const cargarDatosEmpresa = useCallback(
    async (userId: string) => {
      const reqId = ++requestIdRef.current;
      setMembershipStatus('loading');
      setAuthError(null);

      try {
        const { data: usuarioEmpresa, error: errRelacion } = await supabase
          .from('usuarios_empresa')
          .select('empresa_id, rol, activo')
          .eq('user_id', userId)
          .eq('activo', true)
          .maybeSingle();

        if (reqId !== requestIdRef.current) return;

        if (errRelacion) {
          if (isAuthSessionError(errRelacion)) {
            await supabase.auth.signOut({ scope: 'local' });
            setSession(null);
            setUser(null);
            limpiarEstadoTenant();
            setMembershipStatus('missing');
            setAuthError('Tu sesión expiró o fue revocada. Inicia sesión nuevamente.');
            return;
          }

          limpiarEstadoTenant();
          setMembershipStatus('error');
          setAuthError('No se pudo verificar tu membresía de empresa. Verifica tu conexión e intenta nuevamente.');
          return;
        }

        if (!usuarioEmpresa?.empresa_id) {
          limpiarEstadoTenant();
          setMembershipStatus('missing');
          setAuthError('Tu cuenta no tiene una empresa activa asignada.');
          return;
        }

        const { data: datosEmpresa, error: errEmpresa } = await supabase
          .from('empresa')
          .select('*')
          .eq('id', usuarioEmpresa.empresa_id)
          .eq('activa', true)
          .maybeSingle();

        if (reqId !== requestIdRef.current) return;

        if (errEmpresa) {
          if (isAuthSessionError(errEmpresa)) {
            await supabase.auth.signOut({ scope: 'local' });
            setSession(null);
            setUser(null);
            limpiarEstadoTenant();
            setMembershipStatus('missing');
            setAuthError('Tu sesión expiró o fue revocada. Inicia sesión nuevamente.');
            return;
          }

          limpiarEstadoTenant();
          setMembershipStatus('error');
          setAuthError('No se pudieron cargar los datos de tu empresa.');
          return;
        }

        if (!datosEmpresa) {
          limpiarEstadoTenant();
          setMembershipStatus('missing');
          setAuthError('La empresa asociada se encuentra inactiva o no disponible.');
          return;
        }

        const rolValidado = usuarioEmpresa.rol === 'admin' ? 'admin' : 'operador';
        setEmpresaId(datosEmpresa.id);
        setNombreEmpresa(datosEmpresa.nombre);
        setEmpresa(datosEmpresa);
        setRol(rolValidado);
        activeIdentityRef.current = { userId, empresaId: datosEmpresa.id };
        await cargarSuscripcion(datosEmpresa.id);
        if (reqId !== requestIdRef.current) return;
        setMembershipStatus('active');
      } catch {
        if (reqId !== requestIdRef.current) return;
        limpiarEstadoTenant();
        setMembershipStatus('error');
        setAuthError('Error de red al validar la sesión y empresa.');
      } finally {
        if (reqId === requestIdRef.current) {
          setLoading(false);
        }
      }
    },
    [cargarSuscripcion, limpiarEstadoTenant]
  );

  useEffect(() => {
    let mounted = true;

    // Eliminar cualquier cola offline heredada sin aislamiento por usuario/empresa
    purgarColaHeredada().catch(() => {});

    supabase.auth
      .getSession()
      .then(({ data: { session: initialSession }, error }) => {
        if (!mounted) return;

        if (error) {
          setSession(null);
          setUser(null);
          limpiarEstadoTenant();
          setMembershipStatus('missing');
          setAuthError('No se pudo restaurar la sesión. Inicia sesión nuevamente.');
          setLoading(false);
          return;
        }

        setSession(initialSession);
        setUser(initialSession?.user ?? null);
        if (initialSession?.user) {
          cargarDatosEmpresa(initialSession.user.id);
        } else {
          limpiarEstadoTenant();
          setMembershipStatus('missing');
          setLoading(false);
        }
      })
      .catch(() => {
        if (!mounted) return;
        setSession(null);
        setUser(null);
        limpiarEstadoTenant();
        setMembershipStatus('error');
        setLoading(false);
      });

    const { data: listener } = supabase.auth.onAuthStateChange((event, nextSession) => {
      if (!mounted) return;

      if (event === 'SIGNED_OUT' || !nextSession?.user) {
        requestIdRef.current++;
        const prev = activeIdentityRef.current;
        if (prev.userId && prev.empresaId) {
          limpiarColaUsuario(prev.userId, prev.empresaId).catch(() => {});
        }
        setSession(null);
        setUser(null);
        limpiarEstadoTenant();
        setMembershipStatus('missing');
        setLoading(false);
        return;
      }

      setSession(nextSession);
      setUser(nextSession.user);

      // Recargar membresía al iniciar sesión, refrescar token o cambiar de usuario
      if (
        event === 'SIGNED_IN' ||
        event === 'TOKEN_REFRESHED' ||
        event === 'USER_UPDATED' ||
        activeIdentityRef.current.userId !== nextSession.user.id
      ) {
        cargarDatosEmpresa(nextSession.user.id);
      }
    });

    return () => {
      mounted = false;
      listener.subscription.unsubscribe();
    };
  }, [cargarDatosEmpresa, limpiarEstadoTenant]);

  const refrescarEmpresa = useCallback(async () => {
    if (user?.id) {
      setLoading(true);
      await cargarDatosEmpresa(user.id);
    }
  }, [cargarDatosEmpresa, user?.id]);

  const refrescarSuscripcion = useCallback(async () => {
    if (empresaId) {
      await cargarSuscripcion(empresaId);
    }
  }, [cargarSuscripcion, empresaId]);

  const signIn = async (email: string, password: string) => {
    setLoading(true);
    setAuthError(null);

    const { error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
      password,
    });

    if (error) {
      setLoading(false);
    }
    return { error };
  };

  const signUp = async (params: RegistroOwnerParams) => {
    setLoading(true);
    setAuthError(null);

    const {
      email,
      password,
      nombreEmpresa,
      identificacionFiscal,
      telefono,
      emailEmpresa,
      direccion,
      monedaPrincipal = 'USD',
    } = params;

    // 1. Registrar usuario en Supabase Auth SIN colocar roles privilegiados en user_metadata
    const { data: authData, error: authErrorRes } = await supabase.auth.signUp({
      email: email.trim(),
      password,
    });

    if (authErrorRes) {
      setLoading(false);
      return { error: authErrorRes };
    }

    if (!authData.user) {
      setLoading(false);
      return { error: new Error('No se pudo crear el usuario.') };
    }

    // Si Supabase requiere verificación de correo, aún no hay sesión para ejecutar el RPC
    if (!authData.session) {
      setLoading(false);
      return {
        error: null,
        successMessage:
          'Cuenta creada. Confirma tu correo electrónico e inicia sesión para finalizar la creación de tu empresa.',
      };
    }

    try {
      // 2. Onboarding atómico en servidor vía RPC SECURITY DEFINER
      const { data: empresaCreada, error: rpcError } = await supabase.rpc('registrar_empresa_owner', {
        p_nombre_empresa: nombreEmpresa.trim(),
        p_identificacion_fiscal: identificacionFiscal?.trim() || null,
        p_telefono: telefono?.trim() || null,
        p_email_empresa: emailEmpresa?.trim() || email.trim(),
        p_direccion: direccion?.trim() || null,
        p_moneda_principal: monedaPrincipal.trim().toUpperCase(),
      });

      if (rpcError || !empresaCreada) {
        setLoading(false);
        return {
          error: new Error(rpcError?.message || 'No se pudo completar el registro de la empresa.'),
        };
      }

      const empresaRow = empresaCreada as Empresa;
      setSession(authData.session);
      setUser(authData.user);
      setEmpresaId(empresaRow.id);
      setNombreEmpresa(empresaRow.nombre);
      setEmpresa(empresaRow);
      setRol('admin');
      activeIdentityRef.current = { userId: authData.user.id, empresaId: empresaRow.id };
      await cargarSuscripcion(empresaRow.id);
      setMembershipStatus('active');
      setLoading(false);
      return { error: null };
    } catch (err: unknown) {
      setLoading(false);
      return {
        error: err instanceof Error ? err : new Error('Error durante la configuración inicial de la empresa.'),
      };
    }
  };

  const signOut = async () => {
    setLoading(true);
    const currentUserId = user?.id ?? activeIdentityRef.current.userId;
    const currentEmpresaId = empresaId ?? activeIdentityRef.current.empresaId;

    try {
      // Limpiar cola privada local del usuario en dispositivos compartidos
      if (currentUserId && currentEmpresaId) {
        await limpiarColaUsuario(currentUserId, currentEmpresaId);
      }
      await purgarColaHeredada();
      await supabase.auth.signOut({ scope: 'local' });
    } finally {
      requestIdRef.current++;
      setSession(null);
      setUser(null);
      limpiarEstadoTenant();
      setMembershipStatus('missing');
      setAuthError(null);
      setLoading(false);
    }
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        session,
        empresaId,
        nombreEmpresa,
        empresa,
        rol,
        suscripcion,
        loading,
        membershipStatus,
        authError,
        signIn,
        signUp,
        signOut,
        refrescarEmpresa,
        refrescarSuscripcion,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
