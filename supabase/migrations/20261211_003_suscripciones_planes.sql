-- ============================================================================
-- Migración: 20261211_003_suscripciones_planes.sql
-- Propósito:
--   1. Crear tablas de dominio: `planes`, `suscripciones`, `uso_mensual` y
--      `eventos_suscripcion` con RLS estricto (sin escritura directa de cliente).
--   2. Sembrar los planes iniciales (hipótesis documentadas en docs/RESUMEN_APP.md)
--      con topes técnicos razonables anti-abuso.
--   3. Proveer una única capa de entitlements en servidor:
--      - `public.verificar_entitlement_empresa(empresa_id, recurso)` con lock
--        `FOR UPDATE` sobre la fila de suscripción para evitar carreras.
--      - `public.obtener_estado_suscripcion(empresa_id)` basado en reloj UTC de BD.
--   4. Aplicar enforcement transaccional en:
--      - Alta/edición de `productos`, `categorias`, `depositos`, `ubicacion_depositos`
--        y alta de `usuarios_empresa` (triggers BEFORE).
--      - RPC `registrar_movimiento_inventario` (bloquea también sync offline vencido).
--      - RPC `registrar_empresa_owner` (asigna trial único de 15 días con regla
--        antifraude básica por identificación fiscal normalizada).
--   5. Backfill idempotente para empresas ya creadas que aún no tengan suscripción.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Tablas de planes, suscripciones, uso mensual y auditoría de eventos
-- ----------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS public.planes (
  codigo character varying(40) NOT NULL,
  nombre character varying(80) NOT NULL,
  descripcion text,
  activo boolean NOT NULL DEFAULT true,
  es_trial boolean NOT NULL DEFAULT false,
  precio_mensual numeric(12, 2) NOT NULL DEFAULT 0 CHECK (precio_mensual >= 0),
  precio_anual numeric(12, 2) CHECK (precio_anual IS NULL OR precio_anual >= 0),
  moneda character varying(3) NOT NULL DEFAULT 'USD',
  duracion_dias integer NOT NULL DEFAULT 30 CHECK (duracion_dias > 0),
  max_productos integer NOT NULL CHECK (max_productos > 0),
  max_depositos integer NOT NULL CHECK (max_depositos > 0),
  max_usuarios integer NOT NULL CHECK (max_usuarios > 0),
  permite_multimoneda boolean NOT NULL DEFAULT false,
  permite_ventas boolean NOT NULL DEFAULT false,
  permite_ia_texto boolean NOT NULL DEFAULT false,
  permite_ia_voz boolean NOT NULL DEFAULT false,
  cuota_ia_mensual integer NOT NULL DEFAULT 0 CHECK (cuota_ia_mensual >= 0),
  es_ilimitado_comercial boolean NOT NULL DEFAULT false,
  orden integer NOT NULL DEFAULT 0,
  created_at timestamp with time zone NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at timestamp with time zone NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT planes_pkey PRIMARY KEY (codigo)
);

CREATE TABLE IF NOT EXISTS public.suscripciones (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  plan_codigo character varying(40) NOT NULL,
  estado character varying(20) NOT NULL
    CHECK (estado::text = ANY (ARRAY[
      'trialing'::text,
      'active'::text,
      'past_due'::text,
      'expired'::text,
      'canceled'::text,
      'suspended'::text
    ])),
  inicio_at timestamp with time zone NOT NULL DEFAULT timezone('utc'::text, now()),
  trial_ends_at timestamp with time zone,
  period_ends_at timestamp with time zone,
  cancel_at_period_end boolean NOT NULL DEFAULT false,
  trial_consumido boolean NOT NULL DEFAULT true,
  identificacion_fiscal_norm character varying(80),
  proveedor_pago character varying(40),
  referencia_externa character varying(160),
  created_at timestamp with time zone NOT NULL DEFAULT timezone('utc'::text, now()),
  updated_at timestamp with time zone NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT suscripciones_pkey PRIMARY KEY (id),
  CONSTRAINT suscripciones_empresa_id_key UNIQUE (empresa_id),
  CONSTRAINT suscripciones_empresa_id_fkey FOREIGN KEY (empresa_id) REFERENCES public.empresa(id),
  CONSTRAINT suscripciones_plan_codigo_fkey FOREIGN KEY (plan_codigo) REFERENCES public.planes(codigo)
);

CREATE INDEX IF NOT EXISTS suscripciones_estado_idx ON public.suscripciones (estado);
CREATE INDEX IF NOT EXISTS suscripciones_rif_norm_idx
  ON public.suscripciones (identificacion_fiscal_norm)
  WHERE identificacion_fiscal_norm IS NOT NULL;

CREATE TABLE IF NOT EXISTS public.uso_mensual (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  periodo character varying(7) NOT NULL CHECK (periodo ~ '^\d{4}-\d{2}$'),
  metrica character varying(60) NOT NULL,
  cantidad bigint NOT NULL DEFAULT 0 CHECK (cantidad >= 0),
  updated_at timestamp with time zone NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT uso_mensual_pkey PRIMARY KEY (id),
  CONSTRAINT uso_mensual_empresa_periodo_metrica_key UNIQUE (empresa_id, periodo, metrica),
  CONSTRAINT uso_mensual_empresa_id_fkey FOREIGN KEY (empresa_id) REFERENCES public.empresa(id)
);

CREATE TABLE IF NOT EXISTS public.eventos_suscripcion (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  empresa_id uuid NOT NULL,
  suscripcion_id uuid,
  tipo_evento character varying(60) NOT NULL,
  estado_anterior character varying(20),
  estado_nuevo character varying(20),
  plan_anterior character varying(40),
  plan_nuevo character varying(40),
  origen character varying(40) NOT NULL DEFAULT 'sistema',
  event_id_externo character varying(160),
  metadata jsonb NOT NULL DEFAULT '{}'::jsonb,
  actor_user_id uuid,
  created_at timestamp with time zone NOT NULL DEFAULT timezone('utc'::text, now()),
  CONSTRAINT eventos_suscripcion_pkey PRIMARY KEY (id),
  CONSTRAINT eventos_suscripcion_empresa_id_fkey FOREIGN KEY (empresa_id) REFERENCES public.empresa(id),
  CONSTRAINT eventos_suscripcion_suscripcion_id_fkey FOREIGN KEY (suscripcion_id) REFERENCES public.suscripciones(id)
);

CREATE UNIQUE INDEX IF NOT EXISTS eventos_suscripcion_origen_ext_uidx
  ON public.eventos_suscripcion (origen, event_id_externo)
  WHERE event_id_externo IS NOT NULL;

CREATE INDEX IF NOT EXISTS eventos_suscripcion_empresa_created_idx
  ON public.eventos_suscripcion (empresa_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 2. Seed de planes iniciales (editables en BD; nunca dispersos en cliente)
--    Nota: Ultra usa topes técnicos anti-abuso (50.000 artículos, 100 depósitos,
--    100 usuarios) con `es_ilimitado_comercial = true`.
-- ----------------------------------------------------------------------------

INSERT INTO public.planes (
  codigo, nombre, descripcion, activo, es_trial,
  precio_mensual, precio_anual, moneda, duracion_dias,
  max_productos, max_depositos, max_usuarios,
  permite_multimoneda, permite_ventas, permite_ia_texto, permite_ia_voz,
  cuota_ia_mensual, es_ilimitado_comercial, orden
)
VALUES
  (
    'trial',
    'Prueba Gratis (15 días)',
    'Prueba inicial de 15 días con hasta 100 artículos y 1 depósito.',
    true, true,
    0.00, NULL, 'USD', 15,
    100, 1, 1,
    false, false, false, false,
    0, false, 1
  ),
  (
    'premium_basico',
    'Premium Básico',
    'Ideal para comercios en crecimiento: hasta 500 artículos, 2 depósitos y 3 usuarios.',
    true, false,
    9.00, 90.00, 'USD', 30,
    500, 2, 3,
    true, true, true, false,
    300, false, 2
  ),
  (
    'premium_pro',
    'Premium Pro',
    'Para operaciones multi-depósito: hasta 5.000 artículos, 5 depósitos, 10 usuarios e IA con voz.',
    true, false,
    25.00, 250.00, 'USD', 30,
    5000, 5, 10,
    true, true, true, true,
    1500, false, 3
  ),
  (
    'premium_ultra',
    'Premium Ultra',
    'Capacidad ampliada para operación intensiva con protección técnica anti-abuso.',
    true, false,
    59.00, 590.00, 'USD', 30,
    50000, 100, 100,
    true, true, true, true,
    5000, true, 4
  )
ON CONFLICT (codigo) DO UPDATE SET
  nombre = EXCLUDED.nombre,
  descripcion = EXCLUDED.descripcion,
  activo = EXCLUDED.activo,
  es_trial = EXCLUDED.es_trial,
  precio_mensual = EXCLUDED.precio_mensual,
  precio_anual = EXCLUDED.precio_anual,
  moneda = EXCLUDED.moneda,
  duracion_dias = EXCLUDED.duracion_dias,
  max_productos = EXCLUDED.max_productos,
  max_depositos = EXCLUDED.max_depositos,
  max_usuarios = EXCLUDED.max_usuarios,
  permite_multimoneda = EXCLUDED.permite_multimoneda,
  permite_ventas = EXCLUDED.permite_ventas,
  permite_ia_texto = EXCLUDED.permite_ia_texto,
  permite_ia_voz = EXCLUDED.permite_ia_voz,
  cuota_ia_mensual = EXCLUDED.cuota_ia_mensual,
  es_ilimitado_comercial = EXCLUDED.es_ilimitado_comercial,
  orden = EXCLUDED.orden,
  updated_at = timezone('utc'::text, now());

-- ----------------------------------------------------------------------------
-- 3. Habilitar RLS y políticas explícitas (cero escritura directa desde cliente)
-- ----------------------------------------------------------------------------

ALTER TABLE public.planes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.suscripciones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.uso_mensual ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.eventos_suscripcion ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS planes_select_activos ON public.planes;
CREATE POLICY planes_select_activos
  ON public.planes
  FOR SELECT
  TO authenticated
  USING (activo = true);

DROP POLICY IF EXISTS suscripciones_select_miembro ON public.suscripciones;
CREATE POLICY suscripciones_select_miembro
  ON public.suscripciones
  FOR SELECT
  TO authenticated
  USING (public.es_miembro_activo(empresa_id));

DROP POLICY IF EXISTS uso_mensual_select_miembro ON public.uso_mensual;
CREATE POLICY uso_mensual_select_miembro
  ON public.uso_mensual
  FOR SELECT
  TO authenticated
  USING (public.es_miembro_activo(empresa_id));

DROP POLICY IF EXISTS eventos_suscripcion_select_admin ON public.eventos_suscripcion;
CREATE POLICY eventos_suscripcion_select_admin
  ON public.eventos_suscripcion
  FOR SELECT
  TO authenticated
  USING (public.es_admin_activo(empresa_id));

-- Sin políticas INSERT/UPDATE/DELETE para anon/authenticated en estas 4 tablas:
-- el cliente jamás puede alterar planes, estado, fechas ni contadores de uso.

-- ----------------------------------------------------------------------------
-- 4. Helper de normalización de identificación fiscal (antifraude de trial)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.normalizar_identificacion_fiscal(p_rif text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SET search_path = public, pg_catalog
AS $$
  SELECT nullif(upper(regexp_replace(coalesce(p_rif, ''), '[^A-Za-z0-9]', '', 'g')), '');
$$;

-- ----------------------------------------------------------------------------
-- 5. Capa única de entitlements y cuotas en servidor (con bloqueo FOR UPDATE)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.verificar_entitlement_empresa(
  p_empresa_id uuid,
  p_recurso text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_now timestamp with time zone := timezone('utc'::text, now());
  v_sub public.suscripciones;
  v_plan public.planes;
  v_usados integer;
BEGIN
  IF p_empresa_id IS NULL THEN
    RAISE EXCEPTION 'Empresa requerida para validar suscripción.'
      USING ERRCODE = '42501';
  END IF;

  -- Lock de fila sobre suscripciones: serializa altas concurrentes de la misma empresa
  -- (previene carreras en límites como artículo 100 vs 101).
  SELECT s.* INTO v_sub
  FROM public.suscripciones s
  WHERE s.empresa_id = p_empresa_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUBSCRIPTION_MISSING: La empresa no posee una suscripción configurada.'
      USING ERRCODE = 'P0002';
  END IF;

  SELECT p.* INTO v_plan
  FROM public.planes p
  WHERE p.codigo = v_sub.plan_codigo;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'SUBSCRIPTION_INVALID: Plan asociado no encontrado.'
      USING ERRCODE = 'P0002';
  END IF;

  -- 1. Validar vigencia con reloj del servidor (UTC)
  IF v_sub.estado = 'trialing' THEN
    IF v_sub.trial_ends_at IS NULL OR v_now >= v_sub.trial_ends_at THEN
      RAISE EXCEPTION 'SUBSCRIPTION_EXPIRED: Tu período de prueba terminó. Elige un plan para continuar.'
        USING ERRCODE = 'P0002';
    END IF;
  ELSIF v_sub.estado = 'active' THEN
    IF v_sub.period_ends_at IS NOT NULL AND v_now >= v_sub.period_ends_at THEN
      RAISE EXCEPTION 'SUBSCRIPTION_EXPIRED: Tu suscripción venció. Renueva tu plan para continuar.'
        USING ERRCODE = 'P0002';
    END IF;
  ELSIF v_sub.estado = 'past_due' THEN
    RAISE EXCEPTION 'SUBSCRIPTION_PAST_DUE: Tu suscripción presenta un pago pendiente. Regulariza tu plan para continuar.'
      USING ERRCODE = 'P0002';
  ELSE
    -- expired, canceled, suspended
    RAISE EXCEPTION 'SUBSCRIPTION_EXPIRED: Tu período de prueba o suscripción no está activa. Elige un plan para continuar.'
      USING ERRCODE = 'P0002';
  END IF;

  -- 2. Validar cuotas por recurso cuando se crea un nuevo elemento
  IF p_recurso = 'productos' THEN
    SELECT count(*)::integer INTO v_usados
    FROM public.productos pr
    WHERE pr.empresa_id = p_empresa_id
      AND pr.deleted_at IS NULL;

    IF v_usados >= v_plan.max_productos THEN
      RAISE EXCEPTION 'QUOTA_EXCEEDED: Has alcanzado el límite de % artículos de tu plan % (% usados). Actualiza tu plan para agregar más.',
        v_plan.max_productos, v_plan.nombre, v_usados
        USING ERRCODE = 'P0003';
    END IF;

  ELSIF p_recurso = 'depositos' THEN
    SELECT count(*)::integer INTO v_usados
    FROM public.depositos d
    WHERE d.empresa_id = p_empresa_id
      AND d.activo = true;

    IF v_usados >= v_plan.max_depositos THEN
      RAISE EXCEPTION 'QUOTA_EXCEEDED: Has alcanzado el límite de % depósito(s) activo(s) de tu plan % (% usados). Actualiza tu plan para agregar más.',
        v_plan.max_depositos, v_plan.nombre, v_usados
        USING ERRCODE = 'P0003';
    END IF;

  ELSIF p_recurso = 'usuarios' THEN
    SELECT count(*)::integer INTO v_usados
    FROM public.usuarios_empresa ue
    WHERE ue.empresa_id = p_empresa_id
      AND ue.activo = true;

    IF v_usados >= v_plan.max_usuarios THEN
      RAISE EXCEPTION 'QUOTA_EXCEEDED: Has alcanzado el límite de % usuario(s) activo(s) de tu plan % (% usados). Actualiza tu plan para agregar más.',
        v_plan.max_usuarios, v_plan.nombre, v_usados
        USING ERRCODE = 'P0003';
    END IF;
  END IF;
END;
$$;

REVOKE ALL ON FUNCTION public.verificar_entitlement_empresa(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verificar_entitlement_empresa(uuid, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Triggers de enforcement automático sobre escrituras directas (PostgREST)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.trg_enforce_suscripcion_escritura()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_recurso text := NULL;
BEGIN
  -- Durante el onboarding atómico (registrar_empresa_owner) omitimos la validación
  -- mientras se insertan el primer admin, sede y depósito inicial antes de emitir el trial.
  IF current_setting('app.skip_subscription_check', true) = 'true' THEN
    RETURN NEW;
  END IF;

  IF TG_TABLE_NAME = 'productos' AND TG_OP = 'INSERT' THEN
    v_recurso := 'productos';
  ELSIF TG_TABLE_NAME = 'depositos' AND (
    TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.activo = true AND OLD.activo = false)
  ) THEN
    v_recurso := 'depositos';
  ELSIF TG_TABLE_NAME = 'usuarios_empresa' AND (
    TG_OP = 'INSERT' OR (TG_OP = 'UPDATE' AND NEW.activo = true AND OLD.activo = false)
  ) THEN
    v_recurso := 'usuarios';
  END IF;

  PERFORM public.verificar_entitlement_empresa(NEW.empresa_id, v_recurso);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS enforce_suscripcion_productos ON public.productos;
CREATE TRIGGER enforce_suscripcion_productos
  BEFORE INSERT OR UPDATE ON public.productos
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_enforce_suscripcion_escritura();

DROP TRIGGER IF EXISTS enforce_suscripcion_categorias ON public.categorias;
CREATE TRIGGER enforce_suscripcion_categorias
  BEFORE INSERT OR UPDATE ON public.categorias
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_enforce_suscripcion_escritura();

DROP TRIGGER IF EXISTS enforce_suscripcion_ubicaciones ON public.ubicacion_depositos;
CREATE TRIGGER enforce_suscripcion_ubicaciones
  BEFORE INSERT OR UPDATE ON public.ubicacion_depositos
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_enforce_suscripcion_escritura();

DROP TRIGGER IF EXISTS enforce_suscripcion_depositos ON public.depositos;
CREATE TRIGGER enforce_suscripcion_depositos
  BEFORE INSERT OR UPDATE ON public.depositos
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_enforce_suscripcion_escritura();

DROP TRIGGER IF EXISTS enforce_suscripcion_usuarios ON public.usuarios_empresa;
CREATE TRIGGER enforce_suscripcion_usuarios
  BEFORE INSERT OR UPDATE ON public.usuarios_empresa
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_enforce_suscripcion_escritura();

-- ----------------------------------------------------------------------------
-- 7. RPC: Consultar estado real de suscripción calculado en reloj UTC servidor
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.obtener_estado_suscripcion(p_empresa_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_now timestamp with time zone := timezone('utc'::text, now());
  v_sub public.suscripciones;
  v_plan public.planes;
  v_estado_efectivo text;
  v_vence_at timestamp with time zone;
  v_vencida boolean := false;
  v_dias_restantes integer := 0;
  v_productos_usados integer := 0;
  v_depositos_usados integer := 0;
  v_usuarios_usados integer := 0;
BEGIN
  IF v_user_id IS NULL OR NOT public.es_miembro_activo(p_empresa_id) THEN
    RAISE EXCEPTION 'No tienes permisos para consultar la suscripción de esta empresa.'
      USING ERRCODE = '42501';
  END IF;

  SELECT s.* INTO v_sub
  FROM public.suscripciones s
  WHERE s.empresa_id = p_empresa_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'tiene_suscripcion', false,
      'estado_efectivo', 'expired',
      'vencida', true,
      'dias_restantes', 0,
      'server_now_utc', v_now
    );
  END IF;

  SELECT p.* INTO v_plan
  FROM public.planes p
  WHERE p.codigo = v_sub.plan_codigo;

  v_estado_efectivo := v_sub.estado;
  IF v_sub.estado = 'trialing' THEN
    v_vence_at := v_sub.trial_ends_at;
    IF v_sub.trial_ends_at IS NULL OR v_now >= v_sub.trial_ends_at THEN
      v_estado_efectivo := 'expired';
      v_vencida := true;
      v_dias_restantes := 0;
    ELSE
      v_dias_restantes := GREATEST(0, ceil(extract(epoch FROM (v_sub.trial_ends_at - v_now)) / 86400.0)::integer);
    END IF;
  ELSIF v_sub.estado = 'active' THEN
    v_vence_at := v_sub.period_ends_at;
    IF v_sub.period_ends_at IS NOT NULL AND v_now >= v_sub.period_ends_at THEN
      v_estado_efectivo := 'expired';
      v_vencida := true;
      v_dias_restantes := 0;
    ELSIF v_sub.period_ends_at IS NOT NULL THEN
      v_dias_restantes := GREATEST(0, ceil(extract(epoch FROM (v_sub.period_ends_at - v_now)) / 86400.0)::integer);
    ELSE
      v_dias_restantes := 30;
    END IF;
  ELSE
    v_vence_at := coalesce(v_sub.period_ends_at, v_sub.trial_ends_at);
    v_vencida := true;
    v_dias_restantes := 0;
  END IF;

  SELECT count(*)::integer INTO v_productos_usados
  FROM public.productos
  WHERE empresa_id = p_empresa_id AND deleted_at IS NULL;

  SELECT count(*)::integer INTO v_depositos_usados
  FROM public.depositos
  WHERE empresa_id = p_empresa_id AND activo = true;

  SELECT count(*)::integer INTO v_usuarios_usados
  FROM public.usuarios_empresa
  WHERE empresa_id = p_empresa_id AND activo = true;

  RETURN jsonb_build_object(
    'tiene_suscripcion', true,
    'suscripcion_id', v_sub.id,
    'empresa_id', v_sub.empresa_id,
    'plan_codigo', v_plan.codigo,
    'plan_nombre', v_plan.nombre,
    'es_trial', v_plan.es_trial,
    'es_ilimitado_comercial', v_plan.es_ilimitado_comercial,
    'estado_guardado', v_sub.estado,
    'estado_efectivo', v_estado_efectivo,
    'vencida', v_vencida,
    'inicio_at', v_sub.inicio_at,
    'vence_at', v_vence_at,
    'dias_restantes', v_dias_restantes,
    'mostrar_aviso_vencimiento', (v_estado_efectivo = 'trialing' AND v_dias_restantes <= 5),
    'server_now_utc', v_now,
    'limites', jsonb_build_object(
      'max_productos', v_plan.max_productos,
      'max_depositos', v_plan.max_depositos,
      'max_usuarios', v_plan.max_usuarios,
      'permite_multimoneda', v_plan.permite_multimoneda,
      'permite_ventas', v_plan.permite_ventas,
      'permite_ia_texto', v_plan.permite_ia_texto,
      'permite_ia_voz', v_plan.permite_ia_voz,
      'cuota_ia_mensual', v_plan.cuota_ia_mensual
    ),
    'uso', jsonb_build_object(
      'productos', v_productos_usados,
      'depositos', v_depositos_usados,
      'usuarios', v_usuarios_usados
    )
  );
END;
$$;

REVOKE ALL ON FUNCTION public.obtener_estado_suscripcion(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.obtener_estado_suscripcion(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 8. Actualizar `registrar_empresa_owner` para asignar trial único de 15 días
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.registrar_empresa_owner(
  p_nombre_empresa text,
  p_identificacion_fiscal text DEFAULT NULL,
  p_telefono text DEFAULT NULL,
  p_email_empresa text DEFAULT NULL,
  p_direccion text DEFAULT NULL,
  p_moneda_principal text DEFAULT 'USD'
)
RETURNS public.empresa
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_user_email text;
  v_moneda text;
  v_empresa public.empresa;
  v_ubicacion_id uuid;
  v_rif_norm text;
  v_rif_ya_uso_trial boolean := false;
  v_now timestamp with time zone := timezone('utc'::text, now());
  v_sub_id uuid;
  v_estado_inicial text := 'trialing';
  v_trial_ends timestamp with time zone := v_now + interval '15 days';
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión para registrar una empresa.'
      USING ERRCODE = '42501';
  END IF;

  IF p_nombre_empresa IS NULL OR length(btrim(p_nombre_empresa)) < 2 THEN
    RAISE EXCEPTION 'El nombre de la empresa es obligatorio (mínimo 2 caracteres).'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.usuarios_empresa ue
    WHERE ue.user_id = v_user_id
      AND ue.activo = true
  ) THEN
    RAISE EXCEPTION 'El usuario ya tiene una empresa activa asociada.'
      USING ERRCODE = '23505';
  END IF;

  v_moneda := upper(coalesce(nullif(btrim(p_moneda_principal), ''), 'USD'));
  IF length(v_moneda) <> 3 THEN
    RAISE EXCEPTION 'Código de moneda inválido.'
      USING ERRCODE = '22023';
  END IF;

  IF EXISTS (SELECT 1 FROM public.monedas) AND NOT EXISTS (
    SELECT 1 FROM public.monedas m WHERE m.codigo = v_moneda AND m.activa = true
  ) THEN
    RAISE EXCEPTION 'La moneda seleccionada (%) no está disponible.', v_moneda
      USING ERRCODE = '22023';
  END IF;

  SELECT u.email INTO v_user_email
  FROM auth.users u
  WHERE u.id = v_user_id;

  -- Omitir chequeo de suscripción durante el bootstrap atómico de la empresa
  PERFORM set_config('app.skip_subscription_check', 'true', true);

  -- 1. Crear empresa
  INSERT INTO public.empresa (
    nombre,
    identificacion_fiscal,
    telefono,
    email,
    direccion,
    moneda_principal,
    activa
  )
  VALUES (
    btrim(p_nombre_empresa),
    nullif(btrim(p_identificacion_fiscal), ''),
    nullif(btrim(p_telefono), ''),
    coalesce(nullif(btrim(p_email_empresa), ''), v_user_email),
    nullif(btrim(p_direccion), ''),
    v_moneda,
    true
  )
  RETURNING * INTO v_empresa;

  -- 2. Regla antifraude verificable: si la identificación fiscal ya consumió un trial,
  --    no se otorga un segundo período gratuito.
  v_rif_norm := public.normalizar_identificacion_fiscal(p_identificacion_fiscal);
  IF v_rif_norm IS NOT NULL THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.suscripciones s
      WHERE s.identificacion_fiscal_norm = v_rif_norm
        AND s.trial_consumido = true
    ) INTO v_rif_ya_uso_trial;
  END IF;

  IF v_rif_ya_uso_trial THEN
    v_estado_inicial := 'expired';
    v_trial_ends := v_now;
  END IF;

  INSERT INTO public.suscripciones (
    empresa_id,
    plan_codigo,
    estado,
    inicio_at,
    trial_ends_at,
    trial_consumido,
    identificacion_fiscal_norm
  )
  VALUES (
    v_empresa.id,
    'trial',
    v_estado_inicial,
    v_now,
    v_trial_ends,
    true,
    v_rif_norm
  )
  RETURNING id INTO v_sub_id;

  INSERT INTO public.eventos_suscripcion (
    empresa_id,
    suscripcion_id,
    tipo_evento,
    estado_nuevo,
    plan_nuevo,
    origen,
    actor_user_id,
    metadata
  )
  VALUES (
    v_empresa.id,
    v_sub_id,
    CASE WHEN v_rif_ya_uso_trial THEN 'TRIAL_OMITIDO_RIF_DUPLICADO' ELSE 'TRIAL_INICIADO' END,
    v_estado_inicial,
    'trial',
    'onboarding',
    v_user_id,
    jsonb_build_object('trial_ends_at', v_trial_ends)
  );

  -- 3. Vincular usuario como administrador
  INSERT INTO public.usuarios_empresa (user_id, empresa_id, rol, activo)
  VALUES (v_user_id, v_empresa.id, 'admin', true);

  -- 4. Crear sede inicial
  INSERT INTO public.ubicacion_depositos (empresa_id, nombre, direccion, activa)
  VALUES (v_empresa.id, 'Sede Principal', nullif(btrim(p_direccion), ''), true)
  RETURNING id INTO v_ubicacion_id;

  -- 5. Crear depósito inicial
  INSERT INTO public.depositos (empresa_id, ubicacion_id, nombre, codigo, descripcion, activo)
  VALUES (
    v_empresa.id,
    v_ubicacion_id,
    'Depósito General',
    'DEP-01',
    'Depósito principal inicial de la empresa',
    true
  );

  PERFORM set_config('app.skip_subscription_check', 'false', true);
  RETURN v_empresa;
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_empresa_owner(text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.registrar_empresa_owner(text, text, text, text, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 9. Actualizar `registrar_movimiento_inventario` para exigir suscripción activa
--    (protege también la sincronización offline posterior al vencimiento)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.registrar_movimiento_inventario(
  p_empresa_id uuid,
  p_producto_id uuid,
  p_tipo_movimiento text,
  p_cantidad numeric,
  p_deposito_origen_id uuid DEFAULT NULL,
  p_deposito_destino_id uuid DEFAULT NULL,
  p_costo_unitario numeric DEFAULT 0,
  p_tasa_cambio_usada numeric DEFAULT 1,
  p_referencia text DEFAULT NULL,
  p_observaciones text DEFAULT NULL,
  p_client_mutation_id uuid DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_rol text;
  v_existing_id uuid;
  v_movimiento_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Sesión requerida.' USING ERRCODE = '42501';
  END IF;

  SELECT ue.rol INTO v_rol
  FROM public.usuarios_empresa ue
  INNER JOIN public.empresa e ON e.id = ue.empresa_id
  WHERE ue.user_id = v_user_id
    AND ue.empresa_id = p_empresa_id
    AND ue.activo = true
    AND e.activa = true;

  IF v_rol IS NULL THEN
    RAISE EXCEPTION 'No tienes permisos activos sobre esta empresa.' USING ERRCODE = '42501';
  END IF;

  -- Validar vigencia de suscripción en servidor (también al sincronizar cola offline)
  PERFORM public.verificar_entitlement_empresa(p_empresa_id, 'movimientos');

  IF p_tipo_movimiento NOT IN ('ENTRADA', 'SALIDA', 'TRANSFERENCIA', 'AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO') THEN
    RAISE EXCEPTION 'Tipo de movimiento inválido.' USING ERRCODE = '22023';
  END IF;

  IF p_tipo_movimiento IN ('AJUSTE_POSITIVO', 'AJUSTE_NEGATIVO') AND v_rol <> 'admin' THEN
    RAISE EXCEPTION 'Solo un administrador puede registrar ajustes de inventario.' USING ERRCODE = '42501';
  END IF;

  IF p_cantidad IS NULL OR p_cantidad <= 0 THEN
    RAISE EXCEPTION 'La cantidad debe ser mayor a cero.' USING ERRCODE = '22023';
  END IF;

  IF coalesce(p_costo_unitario, 0) < 0 OR coalesce(p_tasa_cambio_usada, 1) <= 0 THEN
    RAISE EXCEPTION 'Costo unitario o tasa de cambio inválidos.' USING ERRCODE = '22023';
  END IF;

  IF p_client_mutation_id IS NOT NULL THEN
    SELECT m.id INTO v_existing_id
    FROM public.movimientos_inventario m
    WHERE m.empresa_id = p_empresa_id
      AND m.client_mutation_id = p_client_mutation_id;

    IF v_existing_id IS NOT NULL THEN
      RETURN jsonb_build_object(
        'id', v_existing_id,
        'idempotent_replay', true
      );
    END IF;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.productos p
    WHERE p.id = p_producto_id
      AND p.empresa_id = p_empresa_id
      AND p.activo = true
      AND p.deleted_at IS NULL
  ) THEN
    RAISE EXCEPTION 'El producto no existe o no pertenece a tu empresa.' USING ERRCODE = '42501';
  END IF;

  IF p_tipo_movimiento IN ('SALIDA', 'AJUSTE_NEGATIVO', 'TRANSFERENCIA') THEN
    IF p_deposito_origen_id IS NULL THEN
      RAISE EXCEPTION 'Debes especificar un depósito de origen.' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.depositos d
      WHERE d.id = p_deposito_origen_id
        AND d.empresa_id = p_empresa_id
        AND d.activo = true
    ) THEN
      RAISE EXCEPTION 'El depósito de origen no pertenece a tu empresa o está inactivo.' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_tipo_movimiento IN ('ENTRADA', 'AJUSTE_POSITIVO', 'TRANSFERENCIA') THEN
    IF p_deposito_destino_id IS NULL THEN
      RAISE EXCEPTION 'Debes especificar un depósito de destino.' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.depositos d
      WHERE d.id = p_deposito_destino_id
        AND d.empresa_id = p_empresa_id
        AND d.activo = true
    ) THEN
      RAISE EXCEPTION 'El depósito de destino no pertenece a tu empresa o está inactivo.' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_tipo_movimiento = 'TRANSFERENCIA' AND p_deposito_origen_id = p_deposito_destino_id THEN
    RAISE EXCEPTION 'El depósito origen y destino no pueden ser iguales.' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.movimientos_inventario (
    empresa_id,
    producto_id,
    deposito_origen_id,
    deposito_destino_id,
    usuario_id,
    tipo_movimiento,
    cantidad,
    costo_unitario,
    tasa_cambio_usada,
    referencia,
    observaciones,
    client_mutation_id
  )
  VALUES (
    p_empresa_id,
    p_producto_id,
    p_deposito_origen_id,
    p_deposito_destino_id,
    v_user_id,
    p_tipo_movimiento,
    p_cantidad,
    coalesce(p_costo_unitario, 0),
    coalesce(p_tasa_cambio_usada, 1),
    nullif(btrim(p_referencia), ''),
    nullif(btrim(p_observaciones), ''),
    p_client_mutation_id
  )
  RETURNING id INTO v_movimiento_id;

  RETURN jsonb_build_object(
    'id', v_movimiento_id,
    'idempotent_replay', false
  );
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_movimiento_inventario(
  uuid, uuid, text, numeric, uuid, uuid, numeric, numeric, text, text, uuid
) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.registrar_movimiento_inventario(
  uuid, uuid, text, numeric, uuid, uuid, numeric, numeric, text, text, uuid
) TO authenticated;

-- ----------------------------------------------------------------------------
-- 10. Backfill idempotente: asignar trial de 15 días a empresas ya existentes
-- ----------------------------------------------------------------------------

INSERT INTO public.suscripciones (
  empresa_id,
  plan_codigo,
  estado,
  inicio_at,
  trial_ends_at,
  trial_consumido,
  identificacion_fiscal_norm
)
SELECT
  e.id,
  'trial',
  'trialing',
  timezone('utc'::text, now()),
  timezone('utc'::text, now()) + interval '15 days',
  true,
  public.normalizar_identificacion_fiscal(e.identificacion_fiscal)
FROM public.empresa e
WHERE NOT EXISTS (
  SELECT 1 FROM public.suscripciones s WHERE s.empresa_id = e.id
);

INSERT INTO public.eventos_suscripcion (
  empresa_id,
  suscripcion_id,
  tipo_evento,
  estado_nuevo,
  plan_nuevo,
  origen
)
SELECT
  s.empresa_id,
  s.id,
  'TRIAL_BACKFILL_INICIAL',
  s.estado,
  s.plan_codigo,
  'migracion_003'
FROM public.suscripciones s
WHERE NOT EXISTS (
  SELECT 1 FROM public.eventos_suscripcion ev WHERE ev.suscripcion_id = s.id
);

COMMIT;
