-- ============================================================================
-- Migración: 20261211_002_fix_stock_trigger_and_rpc.sql
-- Propósito:
--   1. Evitar doble actualización de stock entre el RPC
--      `registrar_movimiento_inventario` y el trigger existente
--      `procesar_movimiento_inventario`.
--   2. Endurecer `public.procesar_movimiento_inventario()`:
--      - `SET search_path = public, pg_catalog` (sin `pg_temp`).
--      - Bloqueo de fila `FOR UPDATE` para prevenir sobreventa concurrente.
--      - Corrección de comparación con `NULL` cuando no existe fila de stock.
--      - Filtro estricto por `empresa_id = NEW.empresa_id`.
--   3. Dejar en `registrar_movimiento_inventario` únicamente la validación de
--      sesión, membresía, rol, pertenencia multi-tenant, idempotencia y el
--      INSERT en `movimientos_inventario` (que dispara el trigger de stock).
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Endurecer el trigger existente como única fuente de actualización de stock
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.procesar_movimiento_inventario()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_stock_actual numeric;
BEGIN
  -- 1. ENTRADA o AJUSTE_POSITIVO: aumenta stock en deposito_destino
  IF NEW.tipo_movimiento IN ('ENTRADA', 'AJUSTE_POSITIVO') THEN
    IF NEW.deposito_destino_id IS NULL THEN
      RAISE EXCEPTION 'El movimiento de tipo % requiere un depósito de destino.', NEW.tipo_movimiento
        USING ERRCODE = '22023';
    END IF;

    INSERT INTO public.inventario_stock (empresa_id, deposito_id, producto_id, cantidad)
    VALUES (NEW.empresa_id, NEW.deposito_destino_id, NEW.producto_id, NEW.cantidad)
    ON CONFLICT (deposito_id, producto_id)
    DO UPDATE SET
      cantidad = public.inventario_stock.cantidad + EXCLUDED.cantidad,
      updated_at = timezone('utc'::text, now())
    WHERE public.inventario_stock.empresa_id = EXCLUDED.empresa_id;

  -- 2. SALIDA o AJUSTE_NEGATIVO: valida y descuenta stock con bloqueo FOR UPDATE
  ELSIF NEW.tipo_movimiento IN ('SALIDA', 'AJUSTE_NEGATIVO') THEN
    IF NEW.deposito_origen_id IS NULL THEN
      RAISE EXCEPTION 'El movimiento de tipo % requiere un depósito de origen.', NEW.tipo_movimiento
        USING ERRCODE = '22023';
    END IF;

    SELECT s.cantidad INTO v_stock_actual
    FROM public.inventario_stock s
    WHERE s.empresa_id = NEW.empresa_id
      AND s.deposito_id = NEW.deposito_origen_id
      AND s.producto_id = NEW.producto_id
    FOR UPDATE;

    IF v_stock_actual IS NULL OR v_stock_actual < NEW.cantidad THEN
      RAISE EXCEPTION 'Stock insuficiente en el depósito de origen (disponible: %, solicitado: %).',
        coalesce(v_stock_actual, 0), NEW.cantidad
        USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.inventario_stock
    SET cantidad = cantidad - NEW.cantidad,
        updated_at = timezone('utc'::text, now())
    WHERE empresa_id = NEW.empresa_id
      AND deposito_id = NEW.deposito_origen_id
      AND producto_id = NEW.producto_id;

  -- 3. TRANSFERENCIA: descuenta origen con FOR UPDATE y suma destino
  ELSIF NEW.tipo_movimiento = 'TRANSFERENCIA' THEN
    IF NEW.deposito_origen_id IS NULL OR NEW.deposito_destino_id IS NULL THEN
      RAISE EXCEPTION 'Las transferencias requieren un depósito de origen y un depósito de destino.'
        USING ERRCODE = '22023';
    END IF;

    IF NEW.deposito_origen_id = NEW.deposito_destino_id THEN
      RAISE EXCEPTION 'El depósito origen y destino no pueden ser iguales.'
        USING ERRCODE = '22023';
    END IF;

    SELECT s.cantidad INTO v_stock_actual
    FROM public.inventario_stock s
    WHERE s.empresa_id = NEW.empresa_id
      AND s.deposito_id = NEW.deposito_origen_id
      AND s.producto_id = NEW.producto_id
    FOR UPDATE;

    IF v_stock_actual IS NULL OR v_stock_actual < NEW.cantidad THEN
      RAISE EXCEPTION 'Stock insuficiente en el depósito origen para transferir (disponible: %, solicitado: %).',
        coalesce(v_stock_actual, 0), NEW.cantidad
        USING ERRCODE = 'P0001';
    END IF;

    UPDATE public.inventario_stock
    SET cantidad = cantidad - NEW.cantidad,
        updated_at = timezone('utc'::text, now())
    WHERE empresa_id = NEW.empresa_id
      AND deposito_id = NEW.deposito_origen_id
      AND producto_id = NEW.producto_id;

    INSERT INTO public.inventario_stock (empresa_id, deposito_id, producto_id, cantidad)
    VALUES (NEW.empresa_id, NEW.deposito_destino_id, NEW.producto_id, NEW.cantidad)
    ON CONFLICT (deposito_id, producto_id)
    DO UPDATE SET
      cantidad = public.inventario_stock.cantidad + EXCLUDED.cantidad,
      updated_at = timezone('utc'::text, now())
    WHERE public.inventario_stock.empresa_id = EXCLUDED.empresa_id;
  END IF;

  RETURN NEW;
END;
$$;

-- ----------------------------------------------------------------------------
-- 2. Actualizar RPC para delegar la mutación de stock exclusivamente al trigger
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

  -- 6. Insertar movimiento auditable (el trigger `procesar_movimiento_inventario`
  --    actualiza `inventario_stock` atómicamente con bloqueo FOR UPDATE).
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

COMMIT;
