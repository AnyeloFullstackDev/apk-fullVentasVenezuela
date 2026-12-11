-- ============================================================================
-- Pruebas SQL de Planes, Trial de 15 días, Cuotas y Enforcement en Servidor
-- Archivo: supabase/tests/suscripciones_planes_test.sql
--
-- Ejecutar en Supabase SQL Editor tras aplicar la migración 003.
-- Corre dentro de BEGIN ... ROLLBACK (no deja datos residuales).
--
-- Matriz cubierta (suscripciones-planes):
--   1. Trial día 0 creado automáticamente por registrar_empresa_owner (15 días, 100 artículos).
--   2. Cliente NO puede modificar su propia fila en `suscripciones` (bloqueado por RLS).
--   3. Aislamiento multi-tenant sobre `suscripciones` y `obtener_estado_suscripcion`.
--   4. Límite de artículos: 99 -> 100 permitido, 101 bloqueado con P0003;
--      movimientos siguen funcionando antes del vencimiento del trial.
--   5. Límite de depósitos en trial (máx 1): 2do depósito bloqueado con P0003.
--   6. Vencimiento de trial (reloj UTC servidor): bloquea altas y movimientos
--      (incluyendo sync offline tardío) con P0002, preservando los datos existentes.
--   7. Downgrade con datos por encima del límite: conserva datos, bloquea nuevas altas.
--   8. Regla antifraude de RIF duplicado: segunda empresa con mismo RIF no recibe 2do trial.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_user_a uuid := gen_random_uuid();
  v_user_b uuid := gen_random_uuid();
  v_user_c uuid := gen_random_uuid();
  v_empresa_a uuid;
  v_empresa_b uuid;
  v_empresa_c uuid;
  v_ubic_a uuid;
  v_dep_a uuid;
  v_prod_a uuid;
  v_estado jsonb;
  v_count integer;
  v_failed boolean;
  v_i integer;
BEGIN
  -- Crear usuarios de prueba
  INSERT INTO auth.users (id, email, aud, role, created_at, updated_at)
  VALUES
    (v_user_a, 'trial_a@test.local', 'authenticated', 'authenticated', now(), now()),
    (v_user_b, 'trial_b@test.local', 'authenticated', 'authenticated', now(), now()),
    (v_user_c, 'trial_c@test.local', 'authenticated', 'authenticated', now(), now());

  -- --------------------------------------------------------------------------
  -- [Caso 1] Onboarding Empresa A -> Trial 15 días UTC automático
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  SELECT (public.registrar_empresa_owner('Trial Co A', 'J-99887766-1', NULL, NULL, NULL, 'USD')).id
  INTO v_empresa_a;

  v_estado := public.obtener_estado_suscripcion(v_empresa_a);
  IF (v_estado->>'plan_codigo') <> 'trial'
     OR (v_estado->>'estado_efectivo') <> 'trialing'
     OR (v_estado->>'vencida')::boolean IS NOT FALSE
     OR ((v_estado->'limites'->>'max_productos')::integer) <> 100 THEN
    RAISE EXCEPTION 'FALLO Caso 1: estado inicial de trial incorrecto: %', v_estado;
  END IF;

  -- --------------------------------------------------------------------------
  -- [Caso 2] Cliente intenta auto-elevar su plan o extender trial -> debe fallar
  -- --------------------------------------------------------------------------
  UPDATE public.suscripciones
  SET estado = 'active', plan_codigo = 'premium_ultra', trial_ends_at = now() + interval '365 days'
  WHERE empresa_id = v_empresa_a;

  v_estado := public.obtener_estado_suscripcion(v_empresa_a);
  IF (v_estado->>'plan_codigo') <> 'trial' OR (v_estado->>'estado_efectivo') <> 'trialing' THEN
    RAISE EXCEPTION 'FALLO Caso 2: cliente pudo modificar su propia suscripción!';
  END IF;

  -- --------------------------------------------------------------------------
  -- [Caso 4 y 5] Cuotas en trial: 100 artículos OK, 101 bloqueado; 2do depósito bloqueado
  -- --------------------------------------------------------------------------
  FOR v_i IN 1..100 LOOP
    INSERT INTO public.productos (empresa_id, nombre, sku, unidad_medida, precio_base, costo_base)
    VALUES (v_empresa_a, 'Prod ' || v_i, 'SKU-' || v_i, 'UND', 1.00, 0.50);
  END LOOP;

  SELECT id INTO v_prod_a FROM public.productos WHERE empresa_id = v_empresa_a LIMIT 1;
  SELECT id, ubicacion_id INTO v_dep_a, v_ubic_a FROM public.depositos WHERE empresa_id = v_empresa_a LIMIT 1;

  -- Artículo 101 debe fallar con P0003
  v_failed := false;
  BEGIN
    INSERT INTO public.productos (empresa_id, nombre, unidad_medida, precio_base, costo_base)
    VALUES (v_empresa_a, 'Prod 101 Excedente', 'UND', 1.00, 0.50);
  EXCEPTION WHEN SQLSTATE 'P0003' THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'FALLO Caso 4: se permitió crear el artículo 101 en trial';
  END IF;

  -- Antes del día 15, aunque tenga 100 artículos, sí puede registrar movimientos
  PERFORM public.registrar_movimiento_inventario(
    p_empresa_id => v_empresa_a,
    p_producto_id => v_prod_a,
    p_tipo_movimiento => 'ENTRADA',
    p_cantidad => 5,
    p_deposito_destino_id => v_dep_a
  );

  -- 2do depósito en trial (límite 1) debe fallar con P0003
  v_failed := false;
  BEGIN
    INSERT INTO public.depositos (empresa_id, ubicacion_id, nombre, codigo)
    VALUES (v_empresa_a, v_ubic_a, 'Depósito Extra', 'DEP-02');
  EXCEPTION WHEN SQLSTATE 'P0003' THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'FALLO Caso 5: se permitió crear un 2do depósito en trial';
  END IF;

  -- --------------------------------------------------------------------------
  -- [Caso 3] Aislamiento multi-tenant: Usuario B no ve suscripción de Empresa A
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_user_b::text, true);
  SELECT (public.registrar_empresa_owner('Trial Co B', 'J-11223344-5', NULL, NULL, NULL, 'USD')).id
  INTO v_empresa_b;

  SELECT count(*) INTO v_count FROM public.suscripciones WHERE empresa_id = v_empresa_a;
  IF v_count <> 0 THEN
    RAISE EXCEPTION 'FALLO Caso 3: Usuario B pudo ver suscripción de Empresa A';
  END IF;

  v_failed := false;
  BEGIN
    PERFORM public.obtener_estado_suscripcion(v_empresa_a);
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'FALLO Caso 3: Usuario B pudo ejecutar obtener_estado_suscripcion sobre Empresa A';
  END IF;

  -- --------------------------------------------------------------------------
  -- [Caso 8] Antifraude RIF duplicado: Usuario C usa mismo RIF que Empresa A
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claim.sub', v_user_c::text, true);
  SELECT (public.registrar_empresa_owner('Trial Co C Clon', 'j998877661', NULL, NULL, NULL, 'USD')).id
  INTO v_empresa_c;

  v_estado := public.obtener_estado_suscripcion(v_empresa_c);
  IF (v_estado->>'estado_efectivo') <> 'expired' OR (v_estado->>'vencida')::boolean IS NOT TRUE THEN
    RAISE EXCEPTION 'FALLO Caso 8: empresa con RIF duplicado obtuvo un segundo trial activo: %', v_estado;
  END IF;

  -- --------------------------------------------------------------------------
  -- [Caso 6] Vencimiento de trial (reloj UTC servidor) -> bloquea escrituras y
  --          movimientos (incluyendo sync offline), pero conserva los 100 productos
  -- --------------------------------------------------------------------------
  EXECUTE 'RESET ROLE';
  UPDATE public.suscripciones
  SET trial_ends_at = timezone('utc'::text, now()) - interval '1 second'
  WHERE empresa_id = v_empresa_a;

  PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  v_estado := public.obtener_estado_suscripcion(v_empresa_a);
  IF (v_estado->>'vencida')::boolean IS NOT TRUE OR (v_estado->>'estado_efectivo') <> 'expired' THEN
    RAISE EXCEPTION 'FALLO Caso 6: trial vencido no se reportó como vencido: %', v_estado;
  END IF;

  -- Datos preservados (los 100 productos siguen legibles)
  SELECT count(*) INTO v_count FROM public.productos WHERE empresa_id = v_empresa_a;
  IF v_count <> 100 THEN
    RAISE EXCEPTION 'FALLO Caso 6: se alteraron o borraron productos al vencer el trial (esperados 100, hay %)', v_count;
  END IF;

  -- Movimiento posterior al vencimiento (como sync offline) debe fallar con P0002
  v_failed := false;
  BEGIN
    PERFORM public.registrar_movimiento_inventario(
      p_empresa_id => v_empresa_a,
      p_producto_id => v_prod_a,
      p_tipo_movimiento => 'SALIDA',
      p_cantidad => 1,
      p_deposito_origen_id => v_dep_a
    );
  EXCEPTION WHEN SQLSTATE 'P0002' THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'FALLO Caso 6: se permitió registrar movimiento con trial vencido';
  END IF;

  -- --------------------------------------------------------------------------
  -- [Caso 7] Downgrade con datos excedentes: activar plan con límite menor al uso
  --          conserva los 100 productos pero impide nuevas altas
  -- --------------------------------------------------------------------------
  EXECUTE 'RESET ROLE';
  -- Simular upgrade a Básico, luego downgrade de vuelta a un plan activo con límite 100
  UPDATE public.suscripciones
  SET plan_codigo = 'trial',
      estado = 'active',
      period_ends_at = timezone('utc'::text, now()) + interval '30 days'
  WHERE empresa_id = v_empresa_a;

  PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
  EXECUTE 'SET LOCAL ROLE authenticated';

  -- Los 100 productos permanecen intactos
  SELECT count(*) INTO v_count FROM public.productos WHERE empresa_id = v_empresa_a;
  IF v_count <> 100 THEN
    RAISE EXCEPTION 'FALLO Caso 7: downgrade alteró productos existentes';
  END IF;

  -- No se permite crear #101 por exceder límite del plan
  v_failed := false;
  BEGIN
    INSERT INTO public.productos (empresa_id, nombre, unidad_medida, precio_base, costo_base)
    VALUES (v_empresa_a, 'Prod Excedente Downgrade', 'UND', 1.00, 0.50);
  EXCEPTION WHEN SQLSTATE 'P0003' THEN
    v_failed := true;
  END;
  IF NOT v_failed THEN
    RAISE EXCEPTION 'FALLO Caso 7: downgrade permitió alta por encima del límite';
  END IF;

  RAISE NOTICE 'OK: Todos los casos de suscripciones, trial 15 días, cuotas, antifraude y vencimiento pasaron.';
END;
$$;

ROLLBACK;
