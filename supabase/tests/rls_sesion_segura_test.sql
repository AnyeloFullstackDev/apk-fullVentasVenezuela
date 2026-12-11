-- ============================================================================
-- Pruebas SQL de RLS, Multi-tenant, Roles e Idempotencia
-- Archivo: supabase/tests/rls_sesion_segura_test.sql
--
-- Cómo ejecutar:
--   Ejecutar en Supabase SQL Editor o vía psql sobre entorno de desarrollo/staging.
--   Todo se ejecuta dentro de BEGIN ... ROLLBACK, por lo que no deja datos basura.
--
-- Matriz cubierta (supabase-sesion-segura):
--   1. Usuario A (admin) de empresa A accede a sus datos.
--   2. Usuario A intenta leer/modificar datos de empresa B: debe fallar.
--   3. Usuario B de empresa B no ve datos de empresa A.
--   4. Operador intenta acción exclusiva de admin (crear producto / ajuste): debe fallar.
--   5. Usuario sin sesión (anon) intenta mutar: debe fallar.
--   6. Manipular empresa_id / usuario_id en payload no amplía permisos.
--   7. Idempotencia y stock en registrar_movimiento_inventario.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_user_a uuid := gen_random_uuid();
  v_user_b uuid := gen_random_uuid();
  v_operador_a uuid := gen_random_uuid();
  v_empresa_a uuid;
  v_empresa_b uuid;
  v_deposito_a uuid;
  v_deposito_b uuid;
  v_producto_a uuid;
  v_producto_b uuid;
  v_count integer;
  v_mutation_id uuid := gen_random_uuid();
  v_res jsonb;
  v_failed boolean;
BEGIN
  -- --------------------------------------------------------------------------
  -- Preparación de usuarios de prueba en auth.users (requiere privilegios admin/postgres)
  -- --------------------------------------------------------------------------
  INSERT INTO auth.users (id, email, aud, role, created_at, updated_at)
  VALUES
    (v_user_a, 'admin_a@test.local', 'authenticated', 'authenticated', now(), now()),
    (v_user_b, 'admin_b@test.local', 'authenticated', 'authenticated', now(), now()),
    (v_operador_a, 'operador_a@test.local', 'authenticated', 'authenticated', now(), now());

  -- --------------------------------------------------------------------------
  -- Onboarding atómico vía RPC como Usuario A
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  SELECT (public.registrar_empresa_owner('Empresa A Test', 'J-11111111-1', NULL, NULL, NULL, 'USD')).id
  INTO v_empresa_a;

  SELECT id INTO v_deposito_a FROM public.depositos WHERE empresa_id = v_empresa_a LIMIT 1;
  IF v_deposito_a IS NULL THEN
    RAISE EXCEPTION 'FALLO: registrar_empresa_owner no creó depósito inicial para Empresa A';
  END IF;

  -- Admin A crea producto A
  INSERT INTO public.productos (empresa_id, nombre, sku, unidad_medida, precio_base, costo_base)
  VALUES (v_empresa_a, 'Harina A', 'SKU-A', 'UND', 2.00, 1.20)
  RETURNING id INTO v_producto_a;

  -- Admin A registra entrada de 10 unidades con idempotencia
  v_res := public.registrar_movimiento_inventario(
    p_empresa_id => v_empresa_a,
    p_producto_id => v_producto_a,
    p_tipo_movimiento => 'ENTRADA',
    p_cantidad => 10,
    p_deposito_destino_id => v_deposito_a,
    p_client_mutation_id => v_mutation_id
  );
  IF (v_res->>'idempotent_replay')::boolean IS NOT FALSE THEN
    RAISE EXCEPTION 'FALLO: primer movimiento no debe ser replay';
  END IF;

  -- Replay idempotente con el mismo client_mutation_id no debe duplicar stock
  v_res := public.registrar_movimiento_inventario(
    p_empresa_id => v_empresa_a,
    p_producto_id => v_producto_a,
    p_tipo_movimiento => 'ENTRADA',
    p_cantidad => 10,
    p_deposito_destino_id => v_deposito_a,
    p_client_mutation_id => v_mutation_id
  );
  IF (v_res->>'idempotent_replay')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'FALLO: segundo movimiento con mismo client_mutation_id debe ser idempotent_replay';
  END IF;

  SELECT cantidad INTO v_count
  FROM public.inventario_stock
  WHERE empresa_id = v_empresa_a AND deposito_id = v_deposito_a AND producto_id = v_producto_a;

  IF v_count <> 10 THEN
    RAISE EXCEPTION 'FALLO: stock esperado 10 tras replay idempotente, obtenido %', v_count;
  END IF;

  -- Si ya existe el módulo de suscripciones (migración 003), habilitar plan con >1 usuario
  -- para poder probar el rol `operador` en la matriz RLS.
  IF to_regclass('public.suscripciones') IS NOT NULL THEN
    EXECUTE 'RESET ROLE';
    UPDATE public.suscripciones
    SET plan_codigo = 'premium_basico',
        estado = 'active',
        period_ends_at = timezone('utc'::text, now()) + interval '30 days'
    WHERE empresa_id = v_empresa_a;
    PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
    EXECUTE 'SET LOCAL ROLE authenticated';
  END IF;

  -- Admin A agrega Operador A a su empresa
  INSERT INTO public.usuarios_empresa (user_id, empresa_id, rol, activo)
  VALUES (v_operador_a, v_empresa_a, 'operador', true);

  -- --------------------------------------------------------------------------
  -- Onboarding atómico vía RPC como Usuario B
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_user_b::text, true);

  SELECT (public.registrar_empresa_owner('Empresa B Test', 'J-22222222-2', NULL, NULL, NULL, 'USD')).id
  INTO v_empresa_b;

  SELECT id INTO v_deposito_b FROM public.depositos WHERE empresa_id = v_empresa_b LIMIT 1;

  INSERT INTO public.productos (empresa_id, nombre, sku, unidad_medida, precio_base, costo_base)
  VALUES (v_empresa_b, 'Arroz B', 'SKU-B', 'UND', 3.00, 2.00)
  RETURNING id INTO v_producto_b;

  -- [Caso 3] Usuario B no debe ver datos de Empresa A
  SELECT count(*) INTO v_count FROM public.productos WHERE empresa_id = v_empresa_a;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FALLO Caso 3: Usuario B pudo ver % productos de Empresa A', v_count;
  END IF;

  -- --------------------------------------------------------------------------
  -- [Caso 1 y 2] Volver a Usuario A: ve los suyos, NO puede leer/modificar Empresa B
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);

  SELECT count(*) INTO v_count FROM public.productos WHERE empresa_id = v_empresa_a;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FALLO Caso 1: Usuario A debería ver 1 producto propio, vio %', v_count;
  END IF;

  SELECT count(*) INTO v_count FROM public.productos WHERE empresa_id = v_empresa_b;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FALLO Caso 2: Usuario A vio % productos de Empresa B', v_count;
  END IF;

  -- Intentar insertar producto manipulando empresa_id hacia Empresa B (Caso 2 y 6)
  v_failed := false;
  BEGIN
    INSERT INTO public.productos (empresa_id, nombre)
    VALUES (v_empresa_b, 'Intruso');
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'FALLO Caso 2/6: Usuario A pudo insertar producto en Empresa B';
  END IF;

  -- Intentar registrar movimiento en Empresa B vía RPC manipulando p_empresa_id (Caso 6)
  v_failed := false;
  BEGIN
    PERFORM public.registrar_movimiento_inventario(
      p_empresa_id => v_empresa_b,
      p_producto_id => v_producto_b,
      p_tipo_movimiento => 'ENTRADA',
      p_cantidad => 5,
      p_deposito_destino_id => v_deposito_b
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'FALLO Caso 6: Usuario A pudo ejecutar RPC contra Empresa B';
  END IF;

  -- --------------------------------------------------------------------------
  -- [Caso 4] Operador A intenta acciones exclusivas de admin: debe fallar
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_operador_a::text, true);

  -- Operador sí puede leer productos de Empresa A
  SELECT count(*) INTO v_count FROM public.productos WHERE empresa_id = v_empresa_a;
  IF v_count <> 1 THEN
    RAISE EXCEPTION 'FALLO: Operador A debería poder leer productos de su empresa';
  END IF;

  -- Operador NO puede crear productos
  v_failed := false;
  BEGIN
    INSERT INTO public.productos (empresa_id, nombre)
    VALUES (v_empresa_a, 'No autorizado');
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'FALLO Caso 4: Operador pudo crear producto';
  END IF;

  -- Operador NO puede registrar AJUSTE_POSITIVO (solo admin)
  v_failed := false;
  BEGIN
    PERFORM public.registrar_movimiento_inventario(
      p_empresa_id => v_empresa_a,
      p_producto_id => v_producto_a,
      p_tipo_movimiento => 'AJUSTE_POSITIVO',
      p_cantidad => 1,
      p_deposito_destino_id => v_deposito_a
    );
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'FALLO Caso 4: Operador pudo registrar ajuste exclusivo de admin';
  END IF;

  -- Operador SÍ puede registrar SALIDA válida dentro de su empresa
  PERFORM public.registrar_movimiento_inventario(
    p_empresa_id => v_empresa_a,
    p_producto_id => v_producto_a,
    p_tipo_movimiento => 'SALIDA',
    p_cantidad => 2,
    p_deposito_origen_id => v_deposito_a
  );

  SELECT cantidad INTO v_count
  FROM public.inventario_stock
  WHERE empresa_id = v_empresa_a AND deposito_id = v_deposito_a AND producto_id = v_producto_a;

  IF v_count <> 8 THEN
    RAISE EXCEPTION 'FALLO: stock esperado 8 tras salida de 2, obtenido %', v_count;
  END IF;

  -- Stock insuficiente debe ser rechazado con P0001
  v_failed := false;
  BEGIN
    PERFORM public.registrar_movimiento_inventario(
      p_empresa_id => v_empresa_a,
      p_producto_id => v_producto_a,
      p_tipo_movimiento => 'SALIDA',
      p_cantidad => 100,
      p_deposito_origen_id => v_deposito_a
    );
  EXCEPTION WHEN raise_exception THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'FALLO: se permitió SALIDA con stock insuficiente';
  END IF;

  -- --------------------------------------------------------------------------
  -- [Caso 5] Usuario sin sesión (anon) intenta leer/mutar: debe fallar
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM set_config('request.jwt.claim.role', 'anon', true);
  EXECUTE 'SET LOCAL ROLE anon';

  v_failed := false;
  BEGIN
    INSERT INTO public.productos (empresa_id, nombre)
    VALUES (v_empresa_a, 'Anonimo');
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'FALLO Caso 5: anon pudo insertar en productos';
  END IF;

  v_failed := false;
  BEGIN
    PERFORM public.registrar_empresa_owner('Empresa Anon', NULL, NULL, NULL, NULL, 'USD');
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'FALLO Caso 5: anon pudo ejecutar registrar_empresa_owner';
  END IF;

  RAISE NOTICE 'OK: Todos los casos de la matriz RLS/multi-tenant/roles/idempotencia pasaron.';
END;
$$;

ROLLBACK;
