-- ============================================================================
-- Migración: 20261211_001_rls_sesion_segura.sql
-- Propósito:
--   1. Habilitar RLS y políticas explícitas multi-tenant por rol en todas las
--      tablas expuestas de FullVentasVenezuela.
--   2. Añadir columna de idempotencia (client_mutation_id) e índices clave.
--   3. Proveer RPCs SECURITY DEFINER con search_path fijo para:
--      - Onboarding atómico de empresa + owner (registrar_empresa_owner)
--      - Registro transaccional e idempotente de movimientos de inventario
--        (registrar_movimiento_inventario)
--
-- Notas de seguridad:
--   - Nunca confiar en empresa_id, rol o usuario_id suministrados por cliente
--     sin validarlos contra auth.uid() y public.usuarios_empresa.
--   - Requiere el esquema base de db.sql ya creado en Supabase.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Restricciones e índices de integridad multi-tenant e idempotencia
-- ----------------------------------------------------------------------------

-- Evitar duplicados de membresía usuario-empresa
CREATE UNIQUE INDEX IF NOT EXISTS usuarios_empresa_user_empresa_uidx
  ON public.usuarios_empresa (user_id, empresa_id);

CREATE INDEX IF NOT EXISTS usuarios_empresa_user_activo_idx
  ON public.usuarios_empresa (user_id, activo)
  WHERE activo = true;

-- Garantizar unicidad de fila de stock por empresa + depósito + producto
CREATE UNIQUE INDEX IF NOT EXISTS inventario_stock_empresa_dep_prod_uidx
  ON public.inventario_stock (empresa_id, deposito_id, producto_id);

-- Idempotencia para movimientos (incluyendo sincronización offline)
ALTER TABLE public.movimientos_inventario
  ADD COLUMN IF NOT EXISTS client_mutation_id uuid;

CREATE UNIQUE INDEX IF NOT EXISTS movimientos_inventario_empresa_mutation_uidx
  ON public.movimientos_inventario (empresa_id, client_mutation_id)
  WHERE client_mutation_id IS NOT NULL;

-- Índices de consulta multi-tenant
CREATE INDEX IF NOT EXISTS ubicacion_depositos_empresa_idx ON public.ubicacion_depositos (empresa_id);
CREATE INDEX IF NOT EXISTS depositos_empresa_idx ON public.depositos (empresa_id);
CREATE INDEX IF NOT EXISTS tasas_cambio_empresa_empresa_idx ON public.tasas_cambio_empresa (empresa_id);
CREATE INDEX IF NOT EXISTS categorias_empresa_idx ON public.categorias (empresa_id);
CREATE INDEX IF NOT EXISTS productos_empresa_idx ON public.productos (empresa_id);
CREATE INDEX IF NOT EXISTS inventario_stock_empresa_idx ON public.inventario_stock (empresa_id);
CREATE INDEX IF NOT EXISTS movimientos_inventario_empresa_created_idx
  ON public.movimientos_inventario (empresa_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- 2. Funciones helper SECURITY DEFINER (evitan recursión RLS en usuarios_empresa)
-- ----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.es_miembro_activo(p_empresa_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.usuarios_empresa ue
    INNER JOIN public.empresa e ON e.id = ue.empresa_id
    WHERE ue.user_id = auth.uid()
      AND ue.empresa_id = p_empresa_id
      AND ue.activo = true
      AND e.activa = true
  );
$$;

CREATE OR REPLACE FUNCTION public.es_admin_activo(p_empresa_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.usuarios_empresa ue
    INNER JOIN public.empresa e ON e.id = ue.empresa_id
    WHERE ue.user_id = auth.uid()
      AND ue.empresa_id = p_empresa_id
      AND ue.rol = 'admin'
      AND ue.activo = true
      AND e.activa = true
  );
$$;

REVOKE ALL ON FUNCTION public.es_miembro_activo(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.es_miembro_activo(uuid) TO authenticated;

REVOKE ALL ON FUNCTION public.es_admin_activo(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.es_admin_activo(uuid) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Habilitar RLS en todas las tablas expuestas
-- ----------------------------------------------------------------------------

ALTER TABLE public.empresa ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.usuarios_empresa ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.ubicacion_depositos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.depositos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.monedas ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasas_cambio_globales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tasas_cambio_empresa ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categorias ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.productos ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventario_stock ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.movimientos_inventario ENABLE ROW LEVEL SECURITY;

-- ----------------------------------------------------------------------------
-- 4. Políticas RLS explícitas y separadas (SELECT, INSERT, UPDATE, DELETE)
-- ----------------------------------------------------------------------------

-- === 4.1 public.monedas (catálogo global solo lectura para clientes) ===
DROP POLICY IF EXISTS monedas_select_activas ON public.monedas;
CREATE POLICY monedas_select_activas
  ON public.monedas
  FOR SELECT
  TO anon, authenticated
  USING (activa = true);

-- Sin políticas INSERT/UPDATE/DELETE para anon/authenticated (denegado por defecto).

-- === 4.2 public.tasas_cambio_globales (solo lectura para autenticados) ===
DROP POLICY IF EXISTS tasas_cambio_globales_select_auth ON public.tasas_cambio_globales;
CREATE POLICY tasas_cambio_globales_select_auth
  ON public.tasas_cambio_globales
  FOR SELECT
  TO authenticated
  USING (true);

-- Sin políticas INSERT/UPDATE/DELETE para anon/authenticated.

-- === 4.3 public.empresa ===
DROP POLICY IF EXISTS empresa_select_miembro ON public.empresa;
CREATE POLICY empresa_select_miembro
  ON public.empresa
  FOR SELECT
  TO authenticated
  USING (public.es_miembro_activo(id));

-- INSERT en empresa se realiza exclusivamente mediante RPC registrar_empresa_owner
DROP POLICY IF EXISTS empresa_update_admin ON public.empresa;
CREATE POLICY empresa_update_admin
  ON public.empresa
  FOR UPDATE
  TO authenticated
  USING (public.es_admin_activo(id))
  WITH CHECK (public.es_admin_activo(id));

-- DELETE físico de empresa deshabilitado desde cliente.

-- === 4.4 public.usuarios_empresa ===
DROP POLICY IF EXISTS usuarios_empresa_select_propio_o_admin ON public.usuarios_empresa;
CREATE POLICY usuarios_empresa_select_propio_o_admin
  ON public.usuarios_empresa
  FOR SELECT
  TO authenticated
  USING (
    user_id = auth.uid()
    OR public.es_admin_activo(empresa_id)
  );

DROP POLICY IF EXISTS usuarios_empresa_insert_admin ON public.usuarios_empresa;
CREATE POLICY usuarios_empresa_insert_admin
  ON public.usuarios_empresa
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.es_admin_activo(empresa_id)
  );

DROP POLICY IF EXISTS usuarios_empresa_update_admin ON public.usuarios_empresa;
CREATE POLICY usuarios_empresa_update_admin
  ON public.usuarios_empresa
  FOR UPDATE
  TO authenticated
  USING (public.es_admin_activo(empresa_id))
  WITH CHECK (public.es_admin_activo(empresa_id));

DROP POLICY IF EXISTS usuarios_empresa_delete_admin ON public.usuarios_empresa;
CREATE POLICY usuarios_empresa_delete_admin
  ON public.usuarios_empresa
  FOR DELETE
  TO authenticated
  USING (
    public.es_admin_activo(empresa_id)
    AND user_id <> auth.uid()
  );

-- === 4.5 public.ubicacion_depositos ===
DROP POLICY IF EXISTS ubicacion_depositos_select_miembro ON public.ubicacion_depositos;
CREATE POLICY ubicacion_depositos_select_miembro
  ON public.ubicacion_depositos
  FOR SELECT
  TO authenticated
  USING (public.es_miembro_activo(empresa_id));

DROP POLICY IF EXISTS ubicacion_depositos_insert_admin ON public.ubicacion_depositos;
CREATE POLICY ubicacion_depositos_insert_admin
  ON public.ubicacion_depositos
  FOR INSERT
  TO authenticated
  WITH CHECK (public.es_admin_activo(empresa_id));

DROP POLICY IF EXISTS ubicacion_depositos_update_admin ON public.ubicacion_depositos;
CREATE POLICY ubicacion_depositos_update_admin
  ON public.ubicacion_depositos
  FOR UPDATE
  TO authenticated
  USING (public.es_admin_activo(empresa_id))
  WITH CHECK (public.es_admin_activo(empresa_id));

DROP POLICY IF EXISTS ubicacion_depositos_delete_admin ON public.ubicacion_depositos;
CREATE POLICY ubicacion_depositos_delete_admin
  ON public.ubicacion_depositos
  FOR DELETE
  TO authenticated
  USING (public.es_admin_activo(empresa_id));

-- === 4.6 public.depositos ===
DROP POLICY IF EXISTS depositos_select_miembro ON public.depositos;
CREATE POLICY depositos_select_miembro
  ON public.depositos
  FOR SELECT
  TO authenticated
  USING (public.es_miembro_activo(empresa_id));

DROP POLICY IF EXISTS depositos_insert_admin ON public.depositos;
CREATE POLICY depositos_insert_admin
  ON public.depositos
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.es_admin_activo(empresa_id)
    AND EXISTS (
      SELECT 1
      FROM public.ubicacion_depositos ud
      WHERE ud.id = ubicacion_id
        AND ud.empresa_id = depositos.empresa_id
    )
  );

DROP POLICY IF EXISTS depositos_update_admin ON public.depositos;
CREATE POLICY depositos_update_admin
  ON public.depositos
  FOR UPDATE
  TO authenticated
  USING (public.es_admin_activo(empresa_id))
  WITH CHECK (
    public.es_admin_activo(empresa_id)
    AND EXISTS (
      SELECT 1
      FROM public.ubicacion_depositos ud
      WHERE ud.id = ubicacion_id
        AND ud.empresa_id = depositos.empresa_id
    )
  );

DROP POLICY IF EXISTS depositos_delete_admin ON public.depositos;
CREATE POLICY depositos_delete_admin
  ON public.depositos
  FOR DELETE
  TO authenticated
  USING (public.es_admin_activo(empresa_id));

-- === 4.7 public.tasas_cambio_empresa ===
DROP POLICY IF EXISTS tasas_cambio_empresa_select_miembro ON public.tasas_cambio_empresa;
CREATE POLICY tasas_cambio_empresa_select_miembro
  ON public.tasas_cambio_empresa
  FOR SELECT
  TO authenticated
  USING (public.es_miembro_activo(empresa_id));

DROP POLICY IF EXISTS tasas_cambio_empresa_insert_admin ON public.tasas_cambio_empresa;
CREATE POLICY tasas_cambio_empresa_insert_admin
  ON public.tasas_cambio_empresa
  FOR INSERT
  TO authenticated
  WITH CHECK (public.es_admin_activo(empresa_id));

DROP POLICY IF EXISTS tasas_cambio_empresa_update_admin ON public.tasas_cambio_empresa;
CREATE POLICY tasas_cambio_empresa_update_admin
  ON public.tasas_cambio_empresa
  FOR UPDATE
  TO authenticated
  USING (public.es_admin_activo(empresa_id))
  WITH CHECK (public.es_admin_activo(empresa_id));

DROP POLICY IF EXISTS tasas_cambio_empresa_delete_admin ON public.tasas_cambio_empresa;
CREATE POLICY tasas_cambio_empresa_delete_admin
  ON public.tasas_cambio_empresa
  FOR DELETE
  TO authenticated
  USING (public.es_admin_activo(empresa_id));

-- === 4.8 public.categorias ===
DROP POLICY IF EXISTS categorias_select_miembro ON public.categorias;
CREATE POLICY categorias_select_miembro
  ON public.categorias
  FOR SELECT
  TO authenticated
  USING (public.es_miembro_activo(empresa_id));

DROP POLICY IF EXISTS categorias_insert_admin ON public.categorias;
CREATE POLICY categorias_insert_admin
  ON public.categorias
  FOR INSERT
  TO authenticated
  WITH CHECK (public.es_admin_activo(empresa_id));

DROP POLICY IF EXISTS categorias_update_admin ON public.categorias;
CREATE POLICY categorias_update_admin
  ON public.categorias
  FOR UPDATE
  TO authenticated
  USING (public.es_admin_activo(empresa_id))
  WITH CHECK (public.es_admin_activo(empresa_id));

DROP POLICY IF EXISTS categorias_delete_admin ON public.categorias;
CREATE POLICY categorias_delete_admin
  ON public.categorias
  FOR DELETE
  TO authenticated
  USING (public.es_admin_activo(empresa_id));

-- === 4.9 public.productos ===
DROP POLICY IF EXISTS productos_select_miembro ON public.productos;
CREATE POLICY productos_select_miembro
  ON public.productos
  FOR SELECT
  TO authenticated
  USING (public.es_miembro_activo(empresa_id));

DROP POLICY IF EXISTS productos_insert_admin ON public.productos;
CREATE POLICY productos_insert_admin
  ON public.productos
  FOR INSERT
  TO authenticated
  WITH CHECK (
    public.es_admin_activo(empresa_id)
    AND (
      categoria_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.categorias c
        WHERE c.id = categoria_id
          AND c.empresa_id = productos.empresa_id
      )
    )
  );

DROP POLICY IF EXISTS productos_update_admin ON public.productos;
CREATE POLICY productos_update_admin
  ON public.productos
  FOR UPDATE
  TO authenticated
  USING (public.es_admin_activo(empresa_id))
  WITH CHECK (
    public.es_admin_activo(empresa_id)
    AND (
      categoria_id IS NULL
      OR EXISTS (
        SELECT 1
        FROM public.categorias c
        WHERE c.id = categoria_id
          AND c.empresa_id = productos.empresa_id
      )
    )
  );

DROP POLICY IF EXISTS productos_delete_admin ON public.productos;
CREATE POLICY productos_delete_admin
  ON public.productos
  FOR DELETE
  TO authenticated
  USING (public.es_admin_activo(empresa_id));

-- === 4.10 public.inventario_stock ===
DROP POLICY IF EXISTS inventario_stock_select_miembro ON public.inventario_stock;
CREATE POLICY inventario_stock_select_miembro
  ON public.inventario_stock
  FOR SELECT
  TO authenticated
  USING (public.es_miembro_activo(empresa_id));

-- Las mutaciones de stock se realizan únicamente vía RPC transaccional
-- (registrar_movimiento_inventario) o por admin para configurar mínimos/máximos.
DROP POLICY IF EXISTS inventario_stock_update_admin ON public.inventario_stock;
CREATE POLICY inventario_stock_update_admin
  ON public.inventario_stock
  FOR UPDATE
  TO authenticated
  USING (public.es_admin_activo(empresa_id))
  WITH CHECK (
    public.es_admin_activo(empresa_id)
    AND EXISTS (
      SELECT 1 FROM public.depositos d
      WHERE d.id = deposito_id AND d.empresa_id = inventario_stock.empresa_id
    )
    AND EXISTS (
      SELECT 1 FROM public.productos p
      WHERE p.id = producto_id AND p.empresa_id = inventario_stock.empresa_id
    )
  );

-- === 4.11 public.movimientos_inventario ===
DROP POLICY IF EXISTS movimientos_inventario_select_miembro ON public.movimientos_inventario;
CREATE POLICY movimientos_inventario_select_miembro
  ON public.movimientos_inventario
  FOR SELECT
  TO authenticated
  USING (public.es_miembro_activo(empresa_id));

-- Las inserciones de movimientos se canalizan a través del RPC
-- registrar_movimiento_inventario para garantizar atomicidad, stock e idempotencia.
-- Sin políticas INSERT/UPDATE/DELETE directas (el libro de movimientos es inmutable).

-- ----------------------------------------------------------------------------
-- 5. RPC: Onboarding atómico de Empresa + Owner (SECURITY DEFINER)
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
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Debes iniciar sesión para registrar una empresa.'
      USING ERRCODE = '42501';
  END IF;

  IF p_nombre_empresa IS NULL OR length(btrim(p_nombre_empresa)) < 2 THEN
    RAISE EXCEPTION 'El nombre de la empresa es obligatorio (mínimo 2 caracteres).'
      USING ERRCODE = '22023';
  END IF;

  -- Evitar que un usuario que ya posee empresa activa cree registros duplicados sin flujo multi-empresa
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

  -- Si existe catálogo de monedas poblado, validar que la moneda exista y esté activa
  IF EXISTS (SELECT 1 FROM public.monedas) AND NOT EXISTS (
    SELECT 1 FROM public.monedas m WHERE m.codigo = v_moneda AND m.activa = true
  ) THEN
    RAISE EXCEPTION 'La moneda seleccionada (%) no está disponible.', v_moneda
      USING ERRCODE = '22023';
  END IF;

  SELECT u.email INTO v_user_email
  FROM auth.users u
  WHERE u.id = v_user_id;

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

  -- 2. Vincular usuario como administrador (rol asignado exclusivamente por servidor)
  INSERT INTO public.usuarios_empresa (
    user_id,
    empresa_id,
    rol,
    activo
  )
  VALUES (
    v_user_id,
    v_empresa.id,
    'admin',
    true
  );

  -- 3. Crear ubicación inicial
  INSERT INTO public.ubicacion_depositos (
    empresa_id,
    nombre,
    direccion,
    activa
  )
  VALUES (
    v_empresa.id,
    'Sede Principal',
    nullif(btrim(p_direccion), ''),
    true
  )
  RETURNING id INTO v_ubicacion_id;

  -- 4. Crear depósito inicial
  INSERT INTO public.depositos (
    empresa_id,
    ubicacion_id,
    nombre,
    codigo,
    descripcion,
    activo
  )
  VALUES (
    v_empresa.id,
    v_ubicacion_id,
    'Depósito General',
    'DEP-01',
    'Depósito principal inicial de la empresa',
    true
  );

  RETURN v_empresa;
END;
$$;

REVOKE ALL ON FUNCTION public.registrar_empresa_owner(text, text, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.registrar_empresa_owner(text, text, text, text, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. RPC: Registro transaccional e idempotente de movimientos de inventario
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
  v_stock_actual numeric;
  v_deposito_efectivo_origen uuid := p_deposito_origen_id;
  v_deposito_efectivo_destino uuid := p_deposito_destino_id;
BEGIN
  -- 1. Validar autenticación y membresía real en servidor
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

  -- 2. Validar tipo de movimiento y permisos por rol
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

  -- 3. Idempotencia: si ya se aplicó esta mutación en esta empresa, retornar éxito sin duplicar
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

  -- 4. Validar que el producto pertenezca a la empresa y esté activo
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

  -- 5. Validar depósitos requeridos según tipo de movimiento y pertenencia al tenant
  IF p_tipo_movimiento IN ('SALIDA', 'AJUSTE_NEGATIVO', 'TRANSFERENCIA') THEN
    IF v_deposito_efectivo_origen IS NULL THEN
      RAISE EXCEPTION 'Debes especificar un depósito de origen.' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.depositos d
      WHERE d.id = v_deposito_efectivo_origen
        AND d.empresa_id = p_empresa_id
        AND d.activo = true
    ) THEN
      RAISE EXCEPTION 'El depósito de origen no pertenece a tu empresa o está inactivo.' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_tipo_movimiento IN ('ENTRADA', 'AJUSTE_POSITIVO', 'TRANSFERENCIA') THEN
    IF v_deposito_efectivo_destino IS NULL THEN
      RAISE EXCEPTION 'Debes especificar un depósito de destino.' USING ERRCODE = '22023';
    END IF;

    IF NOT EXISTS (
      SELECT 1 FROM public.depositos d
      WHERE d.id = v_deposito_efectivo_destino
        AND d.empresa_id = p_empresa_id
        AND d.activo = true
    ) THEN
      RAISE EXCEPTION 'El depósito de destino no pertenece a tu empresa o está inactivo.' USING ERRCODE = '42501';
    END IF;
  END IF;

  IF p_tipo_movimiento = 'TRANSFERENCIA' AND v_deposito_efectivo_origen = v_deposito_efectivo_destino THEN
    RAISE EXCEPTION 'El depósito origen y destino no pueden ser iguales.' USING ERRCODE = '22023';
  END IF;

  -- 6. Aplicar cambios de stock de forma atómica con bloqueo de fila (FOR UPDATE)
  IF p_tipo_movimiento IN ('SALIDA', 'AJUSTE_NEGATIVO', 'TRANSFERENCIA') THEN
    SELECT s.cantidad INTO v_stock_actual
    FROM public.inventario_stock s
    WHERE s.empresa_id = p_empresa_id
      AND s.deposito_id = v_deposito_efectivo_origen
      AND s.producto_id = p_producto_id
    FOR UPDATE;

    IF v_stock_actual IS NULL OR v_stock_actual < p_cantidad THEN
      RAISE EXCEPTION 'Stock insuficiente en el depósito origen (disponible: %, solicitado: %).',
        coalesce(v_stock_actual, 0), p_cantidad
        USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.inventario_stock
    SET cantidad = cantidad - p_cantidad,
        updated_at = timezone('utc'::text, now())
    WHERE empresa_id = p_empresa_id
      AND deposito_id = v_deposito_efectivo_origen
      AND producto_id = p_producto_id;
  END IF;

  IF p_tipo_movimiento IN ('ENTRADA', 'AJUSTE_POSITIVO', 'TRANSFERENCIA') THEN
    INSERT INTO public.inventario_stock (
      empresa_id,
      deposito_id,
      producto_id,
      cantidad
    )
    VALUES (
      p_empresa_id,
      v_deposito_efectivo_destino,
      p_producto_id,
      p_cantidad
    )
    ON CONFLICT (empresa_id, deposito_id, producto_id)
    DO UPDATE SET
      cantidad = public.inventario_stock.cantidad + EXCLUDED.cantidad,
      updated_at = timezone('utc'::text, now());
  END IF;

  -- 7. Insertar movimiento auditable (usuario_id tomado siempre de auth.uid())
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
    v_deposito_efectivo_origen,
    v_deposito_efectivo_destino,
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

COMMIT;
