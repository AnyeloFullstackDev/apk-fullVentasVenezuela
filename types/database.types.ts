export type Moneda = {
  codigo: string;
  nombre: string;
  simbolo: string;
  activa: boolean;
  created_at?: string;
};

export type Empresa = {
  id: string;
  nombre: string;
  identificacion_fiscal?: string | null;
  telefono?: string | null;
  email?: string | null;
  direccion?: string | null;
  moneda_principal: string;
  activa: boolean;
  created_at?: string;
  updated_at?: string;
};

export type UsuarioEmpresa = {
  id: string;
  user_id: string;
  empresa_id: string;
  rol: 'admin' | 'operador';
  activo: boolean;
  created_at?: string;
  updated_at?: string;
};

export type UbicacionDeposito = {
  id: string;
  empresa_id: string;
  nombre: string;
  direccion?: string | null;
  ciudad?: string | null;
  estado_provincia?: string | null;
  codigo_postal?: string | null;
  activa: boolean;
  created_at?: string;
  updated_at?: string;
};

export type Deposito = {
  id: string;
  empresa_id: string;
  ubicacion_id: string;
  nombre: string;
  codigo?: string | null;
  descripcion?: string | null;
  activo: boolean;
  created_at?: string;
  updated_at?: string;
};

export type DepositoConUbicacion = Deposito & {
  ubicacion?: Pick<UbicacionDeposito, 'id' | 'nombre' | 'ciudad' | 'activa'> | null;
};

export type Categoria = {
  id: string;
  empresa_id: string;
  nombre: string;
  descripcion?: string | null;
  activa: boolean;
  created_at?: string;
  updated_at?: string;
};

export type Producto = {
  id: string;
  empresa_id: string;
  categoria_id?: string | null;
  sku?: string | null;
  nombre: string;
  descripcion?: string | null;
  unidad_medida: string;
  precio_base: number;
  costo_base: number;
  activo: boolean;
  deleted_at?: string | null;
  created_at?: string;
  updated_at?: string;
};

export type ProductoConDetalles = Producto & {
  categoria?: Pick<Categoria, 'id' | 'nombre' | 'activa'> | null;
  stock_total: number;
};

export type InventarioStock = {
  id: string;
  empresa_id: string;
  deposito_id: string;
  producto_id: string;
  cantidad: number;
  stock_minimo: number;
  stock_maximo: number;
  created_at?: string;
  updated_at?: string;
};

export type StockPorDeposito = InventarioStock & {
  producto?: Pick<Producto, 'id' | 'nombre' | 'sku' | 'unidad_medida' | 'activo'> | null;
  deposito?: Pick<Deposito, 'id' | 'nombre' | 'codigo' | 'activo'> | null;
};

export type TipoMovimiento =
  | 'ENTRADA'
  | 'SALIDA'
  | 'TRANSFERENCIA'
  | 'AJUSTE_POSITIVO'
  | 'AJUSTE_NEGATIVO';

export type MovimientoInventario = {
  id: string;
  empresa_id: string;
  producto_id: string;
  deposito_origen_id?: string | null;
  deposito_destino_id?: string | null;
  usuario_id: string;
  tipo_movimiento: TipoMovimiento;
  cantidad: number;
  costo_unitario: number;
  tasa_cambio_usada: number;
  referencia?: string | null;
  observaciones?: string | null;
  client_mutation_id?: string | null;
  created_at?: string;
  sincronizado?: boolean;
};

export type MovimientoConDetalles = MovimientoInventario & {
  producto?: Pick<Producto, 'id' | 'nombre' | 'sku' | 'unidad_medida'> | null;
  deposito_origen?: Pick<Deposito, 'id' | 'nombre' | 'codigo'> | null;
  deposito_destino?: Pick<Deposito, 'id' | 'nombre' | 'codigo'> | null;
};

export type MovimientoInventarioPayload = {
  empresa_id: string;
  producto_id: string;
  deposito_origen_id?: string | null;
  deposito_destino_id?: string | null;
  tipo_movimiento: TipoMovimiento;
  cantidad: number;
  costo_unitario?: number;
  tasa_cambio_usada?: number;
  referencia?: string | null;
  observaciones?: string | null;
};

export type OfflineQueueStatus = 'pending' | 'conflict';

export type OfflineMutationItem = {
  client_mutation_id: string;
  expected_user_id: string;
  expected_empresa_id: string;
  client_created_at: string;
  status: OfflineQueueStatus;
  last_error?: string | null;
  attempts: number;
  payload: MovimientoInventarioPayload;
};

export type RegistroOwnerParams = {
  email: string;
  password: string;
  nombreEmpresa: string;
  identificacionFiscal?: string;
  telefono?: string;
  emailEmpresa?: string;
  direccion?: string;
  monedaPrincipal?: string;
};

export type EstadoSuscripcionCodigo =
  | 'trialing'
  | 'active'
  | 'past_due'
  | 'expired'
  | 'canceled'
  | 'suspended';

export type PlanComercial = {
  codigo: string;
  nombre: string;
  descripcion?: string | null;
  activo: boolean;
  es_trial: boolean;
  precio_mensual: number;
  precio_anual?: number | null;
  moneda: string;
  duracion_dias: number;
  max_productos: number;
  max_depositos: number;
  max_usuarios: number;
  permite_multimoneda: boolean;
  permite_ventas: boolean;
  permite_ia_texto: boolean;
  permite_ia_voz: boolean;
  cuota_ia_mensual: number;
  es_ilimitado_comercial: boolean;
  orden: number;
};

export type EstadoSuscripcion = {
  tiene_suscripcion: boolean;
  suscripcion_id?: string;
  empresa_id?: string;
  plan_codigo?: string;
  plan_nombre?: string;
  es_trial?: boolean;
  es_ilimitado_comercial?: boolean;
  estado_guardado?: EstadoSuscripcionCodigo;
  estado_efectivo: EstadoSuscripcionCodigo;
  vencida: boolean;
  inicio_at?: string | null;
  vence_at?: string | null;
  dias_restantes: number;
  mostrar_aviso_vencimiento?: boolean;
  server_now_utc?: string;
  limites?: {
    max_productos: number;
    max_depositos: number;
    max_usuarios: number;
    permite_multimoneda: boolean;
    permite_ventas: boolean;
    permite_ia_texto: boolean;
    permite_ia_voz: boolean;
    cuota_ia_mensual: number;
  };
  uso?: {
    productos: number;
    depositos: number;
    usuarios: number;
  };
};
