import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAuth } from '@/context/AuthContext';
import { getProductos, registrarMovimientoInventario } from '@/services/articulosService';
import { getDepositos } from '@/services/depositosService';
import { getMovimientos, getStockPorDeposito } from '@/services/movimientosService';
import {
  descartarConflictoOffline,
  obtenerColaPendiente,
  reintentarConflictoOffline,
  sincronizarColaOffline,
} from '@/services/offlineQueue';
import {
  DepositoConUbicacion,
  MovimientoConDetalles,
  OfflineMutationItem,
  Producto,
  StockPorDeposito,
  TipoMovimiento,
} from '@/types/database.types';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { confirmAction, notifyMessage } from '@/components/ui/confirmAction';
import { Colors } from '@/constants/colors';

type SectionTab = 'historial' | 'stock' | 'cola';

const TIPO_LABEL: Record<TipoMovimiento, string> = {
  ENTRADA: 'Entrada',
  SALIDA: 'Salida',
  TRANSFERENCIA: 'Transferencia',
  AJUSTE_POSITIVO: 'Ajuste +',
  AJUSTE_NEGATIVO: 'Ajuste -',
};

const TIPOS_OPERADOR: TipoMovimiento[] = ['ENTRADA', 'SALIDA', 'TRANSFERENCIA'];
const TIPOS_ADMIN: TipoMovimiento[] = [
  'ENTRADA',
  'SALIDA',
  'TRANSFERENCIA',
  'AJUSTE_POSITIVO',
  'AJUSTE_NEGATIVO',
];

function requiereOrigen(tipo: TipoMovimiento): boolean {
  return tipo === 'SALIDA' || tipo === 'AJUSTE_NEGATIVO' || tipo === 'TRANSFERENCIA';
}

function requiereDestino(tipo: TipoMovimiento): boolean {
  return tipo === 'ENTRADA' || tipo === 'AJUSTE_POSITIVO' || tipo === 'TRANSFERENCIA';
}

function parseDecimal(value: string): number {
  const normalized = value.trim().replace(',', '.');
  if (!normalized) return Number.NaN;
  return Number(normalized);
}

function formatFecha(iso?: string | null): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString();
}

export default function MovimientosScreen() {
  const { user, empresaId, empresa, rol } = useAuth();
  const isAdmin = rol === 'admin';
  const moneda = empresa?.moneda_principal || 'USD';
  const tiposPermitidos = isAdmin ? TIPOS_ADMIN : TIPOS_OPERADOR;

  const [activeTab, setActiveTab] = useState<SectionTab>('historial');
  const [movimientos, setMovimientos] = useState<MovimientoConDetalles[]>([]);
  const [stocks, setStocks] = useState<StockPorDeposito[]>([]);
  const [productosActivos, setProductosActivos] = useState<Producto[]>([]);
  const [depositosActivos, setDepositosActivos] = useState<DepositoConUbicacion[]>([]);
  const [colaOffline, setColaOffline] = useState<OfflineMutationItem[]>([]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [syncingQueue, setSyncingQueue] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filtros
  const [filtroTipo, setFiltroTipo] = useState<TipoMovimiento | 'ALL'>('ALL');
  const [filtroDepositoId, setFiltroDepositoId] = useState<string>('ALL');

  // Modal Registrar Movimiento
  const [modalVisible, setModalVisible] = useState(false);
  const [tipoMovimiento, setTipoMovimiento] = useState<TipoMovimiento>('ENTRADA');
  const [busquedaProd, setBusquedaProd] = useState('');
  const [productoId, setProductoId] = useState<string>('');
  const [depositoOrigenId, setDepositoOrigenId] = useState<string>('');
  const [depositoDestinoId, setDepositoDestinoId] = useState<string>('');
  const [cantidad, setCantidad] = useState('');
  const [costoUnitario, setCostoUnitario] = useState('0');
  const [tasaCambio, setTasaCambio] = useState('1');
  const [referencia, setReferencia] = useState('');
  const [observaciones, setObservaciones] = useState('');
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const cargarTodo = useCallback(
    async (isRefresh = false) => {
      if (!user?.id || !empresaId) return;
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setLoadError(null);

      // Siempre cargar cola offline local primero (funciona incluso sin internet)
      const colaLocal = await obtenerColaPendiente(user.id, empresaId);
      setColaOffline(colaLocal);

      try {
        const [listaMovs, listaStock, listaProds, listaDeps] = await Promise.all([
          getMovimientos(empresaId, { limite: 100 }),
          getStockPorDeposito(empresaId),
          getProductos(empresaId),
          getDepositos(empresaId, { soloActivos: true }),
        ]);

        setMovimientos(listaMovs);
        setStocks(listaStock);
        setProductosActivos(listaProds.filter((p) => p.activo));
        setDepositosActivos(listaDeps);
      } catch (e: unknown) {
        setLoadError(
          e instanceof Error ? e.message : 'No se pudo cargar el historial del servidor.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [user?.id, empresaId]
  );

  useFocusEffect(
    useCallback(() => {
      cargarTodo();
    }, [cargarTodo])
  );

  const productosMap = useMemo(() => {
    const map: Record<string, Producto> = {};
    for (const p of productosActivos) map[p.id] = p;
    return map;
  }, [productosActivos]);

  const depositosMap = useMemo(() => {
    const map: Record<string, DepositoConUbicacion> = {};
    for (const d of depositosActivos) map[d.id] = d;
    return map;
  }, [depositosActivos]);

  const stockPorClave = useMemo(() => {
    const map: Record<string, number> = {};
    for (const s of stocks) {
      map[`${s.deposito_id}:${s.producto_id}`] = s.cantidad;
    }
    return map;
  }, [stocks]);

  const movimientosFiltrados = useMemo(() => {
    if (filtroTipo === 'ALL') return movimientos;
    return movimientos.filter((m) => m.tipo_movimiento === filtroTipo);
  }, [movimientos, filtroTipo]);

  const stocksFiltrados = useMemo(() => {
    if (filtroDepositoId === 'ALL') return stocks;
    return stocks.filter((s) => s.deposito_id === filtroDepositoId);
  }, [stocks, filtroDepositoId]);

  const productosModalFiltrados = useMemo(() => {
    const term = busquedaProd.trim().toLowerCase();
    if (!term) return productosActivos;
    return productosActivos.filter(
      (p) =>
        p.nombre.toLowerCase().includes(term) ||
        (p.sku || '').toLowerCase().includes(term)
    );
  }, [productosActivos, busquedaProd]);

  const abrirModalRegistro = () => {
    if (productosActivos.length === 0) {
      notifyMessage(
        'Sin productos activos',
        'Primero crea y activa al menos un producto en la pestaña Productos.'
      );
      return;
    }
    if (depositosActivos.length === 0) {
      notifyMessage(
        'Sin depósitos activos',
        'Primero crea y activa al menos un depósito en la pestaña Depósitos.'
      );
      return;
    }

    const primerProd = productosActivos[0];
    const primerDep = depositosActivos[0];
    const segundoDep = depositosActivos[1] ?? depositosActivos[0];

    setTipoMovimiento('ENTRADA');
    setBusquedaProd('');
    setProductoId(primerProd.id);
    setDepositoOrigenId(primerDep.id);
    setDepositoDestinoId(primerDep.id === segundoDep.id ? primerDep.id : segundoDep.id);
    setCantidad('');
    setCostoUnitario(String(primerProd.costo_base ?? 0));
    setTasaCambio('1');
    setReferencia('');
    setObservaciones('');
    setFormError('');
    setModalVisible(true);
  };

  const seleccionarProducto = (prod: Producto) => {
    setProductoId(prod.id);
    setCostoUnitario(String(prod.costo_base ?? 0));
  };

  const handleGuardarMovimiento = async () => {
    if (!user?.id || !empresaId) return;

    if (!productoId) {
      setFormError('Selecciona un producto.');
      return;
    }

    const cantNum = parseDecimal(cantidad);
    if (!Number.isFinite(cantNum) || cantNum <= 0) {
      setFormError('La cantidad debe ser un número mayor a cero.');
      return;
    }

    const costoNum = costoUnitario.trim() === '' ? 0 : parseDecimal(costoUnitario);
    if (!Number.isFinite(costoNum) || costoNum < 0) {
      setFormError('El costo unitario debe ser mayor o igual a cero.');
      return;
    }

    const tasaNum = tasaCambio.trim() === '' ? 1 : parseDecimal(tasaCambio);
    if (!Number.isFinite(tasaNum) || tasaNum <= 0) {
      setFormError('La tasa de cambio debe ser mayor a cero.');
      return;
    }

    const origen = requiereOrigen(tipoMovimiento) ? depositoOrigenId : null;
    const destino = requiereDestino(tipoMovimiento) ? depositoDestinoId : null;

    if (requiereOrigen(tipoMovimiento) && !origen) {
      setFormError('Selecciona un depósito de origen.');
      return;
    }
    if (requiereDestino(tipoMovimiento) && !destino) {
      setFormError('Selecciona un depósito de destino.');
      return;
    }
    if (tipoMovimiento === 'TRANSFERENCIA' && origen === destino) {
      setFormError('En una transferencia el depósito origen y destino deben ser distintos.');
      return;
    }

    setFormError('');
    setSaving(true);
    try {
      const res = await registrarMovimientoInventario({
        userId: user.id,
        empresaId,
        payload: {
          empresa_id: empresaId,
          producto_id: productoId,
          deposito_origen_id: origen,
          deposito_destino_id: destino,
          tipo_movimiento: tipoMovimiento,
          cantidad: cantNum,
          costo_unitario: costoNum,
          tasa_cambio_usada: tasaNum,
          referencia: referencia.trim() || null,
          observaciones: observaciones.trim() || null,
        },
      });

      setModalVisible(false);
      await cargarTodo(true);

      if (res.offline) {
        setActiveTab('cola');
        notifyMessage(
          'Encolado offline',
          'No hay conexión con el servidor. El movimiento se guardó en tu cola local (aún pendiente de validación y confirmación al reconectar).'
        );
      } else {
        notifyMessage(
          'Movimiento registrado',
          'El movimiento se aplicó transaccionalmente y el stock fue actualizado.'
        );
      }
    } catch (e: unknown) {
      setFormError(
        e instanceof Error ? e.message : 'No se pudo registrar el movimiento.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSincronizarCola = async () => {
    if (!user?.id || !empresaId) return;
    setSyncingQueue(true);
    try {
      const res = await sincronizarColaOffline(user.id, empresaId);
      await cargarTodo(true);
      notifyMessage(
        'Sincronización completada',
        `Sincronizados: ${res.sincronizados}\nConflictos: ${res.conflictos}\nErrores de red: ${res.erroresRed}`
      );
    } catch (e: unknown) {
      notifyMessage(
        'Error',
        e instanceof Error ? e.message : 'No se pudo sincronizar la cola.'
      );
    } finally {
      setSyncingQueue(false);
    }
  };

  const handleReintentarConflicto = async (item: OfflineMutationItem) => {
    if (!user?.id || !empresaId) return;
    setSyncingQueue(true);
    try {
      const res = await reintentarConflictoOffline(
        user.id,
        empresaId,
        item.client_mutation_id
      );
      await cargarTodo(true);
      if (res.sincronizados > 0) {
        notifyMessage('Resuelto', 'La operación en conflicto se sincronizó con éxito.');
      } else {
        notifyMessage(
          'Persiste el conflicto',
          'El servidor volvió a rechazar la operación. Revisa el motivo indicado en la tarjeta.'
        );
      }
    } finally {
      setSyncingQueue(false);
    }
  };

  const handleDescartarConflicto = (item: OfflineMutationItem) => {
    if (!user?.id || !empresaId) return;
    confirmAction({
      title: 'Descartar operación rechazada',
      message:
        'Esta operación fue rechazada por el servidor y no modificó el inventario. ¿Deseas eliminarla de tu cola local?',
      confirmText: 'Descartar',
      destructive: true,
      onConfirm: async () => {
        await descartarConflictoOffline(user.id, empresaId, item.client_mutation_id);
        await cargarTodo(true);
      },
    });
  };

  const badgeStylePorTipo = (tipo: TipoMovimiento) => {
    if (tipo === 'ENTRADA' || tipo === 'AJUSTE_POSITIVO') {
      return { pill: styles.pillPositive, text: styles.pillPositiveText };
    }
    if (tipo === 'SALIDA' || tipo === 'AJUSTE_NEGATIVO') {
      return { pill: styles.pillNegative, text: styles.pillNegativeText };
    }
    return { pill: styles.pillTransfer, text: styles.pillTransferText };
  };

  const totalConflictos = colaOffline.filter((i) => i.status === 'conflict').length;

  return (
    <View style={styles.screen}>
      {/* Selector superior */}
      <View style={styles.topBar}>
        <View style={styles.segmentContainer}>
          <TouchableOpacity
            style={[styles.segmentBtn, activeTab === 'historial' && styles.segmentBtnActive]}
            onPress={() => setActiveTab('historial')}
          >
            <Text
              style={[
                styles.segmentText,
                activeTab === 'historial' && styles.segmentTextActive,
              ]}
            >
              Historial
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.segmentBtn, activeTab === 'stock' && styles.segmentBtnActive]}
            onPress={() => setActiveTab('stock')}
          >
            <Text
              style={[
                styles.segmentText,
                activeTab === 'stock' && styles.segmentTextActive,
              ]}
            >
              Stock
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.segmentBtn, activeTab === 'cola' && styles.segmentBtnActive]}
            onPress={() => setActiveTab('cola')}
          >
            <Text
              style={[
                styles.segmentText,
                activeTab === 'cola' && styles.segmentTextActive,
              ]}
            >
              Cola ({colaOffline.length})
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={Colors.primary} />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => cargarTodo(true)}
              tintColor={Colors.primary}
            />
          }
        >
          <View style={styles.contentWrapper}>
            <Button
              title="+ Registrar Movimiento"
              onPress={abrirModalRegistro}
              style={styles.addBtn}
            />

            {loadError && activeTab !== 'cola' ? (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{loadError}</Text>
              </View>
            ) : null}

            {/* SUB-VISTA 1: HISTORIAL */}
            {activeTab === 'historial' && (
              <>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.filterRow}
                >
                  <TouchableOpacity
                    style={[styles.chip, filtroTipo === 'ALL' && styles.chipActive]}
                    onPress={() => setFiltroTipo('ALL')}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        filtroTipo === 'ALL' && styles.chipTextActive,
                      ]}
                    >
                      Todos
                    </Text>
                  </TouchableOpacity>
                  {TIPOS_ADMIN.map((tipo) => (
                    <TouchableOpacity
                      key={tipo}
                      style={[styles.chip, filtroTipo === tipo && styles.chipActive]}
                      onPress={() => setFiltroTipo(tipo)}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          filtroTipo === tipo && styles.chipTextActive,
                        ]}
                      >
                        {TIPO_LABEL[tipo]}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>

                {movimientosFiltrados.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Ionicons name="swap-horizontal-outline" size={36} color={Colors.textMuted} />
                    <Text style={styles.emptyTitle}>Sin movimientos registrados</Text>
                    <Text style={styles.emptySubtitle}>
                      Registra una entrada, salida, transferencia o ajuste para ver el libro de
                      inventario aquí.
                    </Text>
                  </View>
                ) : (
                  movimientosFiltrados.map((mov) => {
                    const badge = badgeStylePorTipo(mov.tipo_movimiento);
                    return (
                      <View key={mov.id} style={styles.card}>
                        <View style={styles.cardHeader}>
                          <View style={styles.cardTitleWrap}>
                            <Text style={styles.cardTitle}>
                              {mov.producto?.nombre || 'Producto'}
                            </Text>
                            <Text style={styles.cardMeta}>
                              {formatFecha(mov.created_at)}
                              {mov.producto?.sku ? ` · ${mov.producto.sku}` : ''}
                            </Text>
                          </View>
                          <View style={[styles.statusPill, badge.pill]}>
                            <Text style={[styles.statusPillText, badge.text]}>
                              {TIPO_LABEL[mov.tipo_movimiento]}
                            </Text>
                          </View>
                        </View>

                        <View style={styles.movDetails}>
                          <Text style={styles.movQuantity}>
                            Cantidad: {mov.cantidad} {mov.producto?.unidad_medida || 'UND'}
                          </Text>
                          {mov.deposito_origen && (
                            <Text style={styles.movRoute}>
                              Origen: {mov.deposito_origen.nombre}
                              {mov.deposito_origen.codigo ? ` (${mov.deposito_origen.codigo})` : ''}
                            </Text>
                          )}
                          {mov.deposito_destino && (
                            <Text style={styles.movRoute}>
                              Destino: {mov.deposito_destino.nombre}
                              {mov.deposito_destino.codigo
                                ? ` (${mov.deposito_destino.codigo})`
                                : ''}
                            </Text>
                          )}
                          <Text style={styles.movMetaSmall}>
                            Costo unit.: {mov.costo_unitario.toFixed(2)} {moneda} · Tasa:{' '}
                            {mov.tasa_cambio_usada}
                          </Text>
                          {mov.referencia ? (
                            <Text style={styles.movMetaSmall}>Ref.: {mov.referencia}</Text>
                          ) : null}
                          {mov.observaciones ? (
                            <Text style={styles.movObs}>{mov.observaciones}</Text>
                          ) : null}
                        </View>
                      </View>
                    );
                  })
                )}
              </>
            )}

            {/* SUB-VISTA 2: STOCK POR DEPÓSITO */}
            {activeTab === 'stock' && (
              <>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.filterRow}
                >
                  <TouchableOpacity
                    style={[styles.chip, filtroDepositoId === 'ALL' && styles.chipActive]}
                    onPress={() => setFiltroDepositoId('ALL')}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        filtroDepositoId === 'ALL' && styles.chipTextActive,
                      ]}
                    >
                      Todos los depósitos
                    </Text>
                  </TouchableOpacity>
                  {depositosActivos.map((d) => (
                    <TouchableOpacity
                      key={d.id}
                      style={[styles.chip, filtroDepositoId === d.id && styles.chipActive]}
                      onPress={() => setFiltroDepositoId(d.id)}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          filtroDepositoId === d.id && styles.chipTextActive,
                        ]}
                      >
                        {d.nombre}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </ScrollView>

                {stocksFiltrados.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Ionicons name="layers-outline" size={36} color={Colors.textMuted} />
                    <Text style={styles.emptyTitle}>Sin existencias registradas</Text>
                    <Text style={styles.emptySubtitle}>
                      Registra una Entrada de inventario para inicializar el stock en tus depósitos.
                    </Text>
                  </View>
                ) : (
                  stocksFiltrados.map((s) => {
                    const agotado = s.cantidad <= 0;
                    const bajo = !agotado && s.stock_minimo > 0 && s.cantidad <= s.stock_minimo;
                    return (
                      <View key={s.id} style={styles.card}>
                        <View style={styles.cardHeader}>
                          <View style={styles.cardTitleWrap}>
                            <Text style={styles.cardTitle}>
                              {s.producto?.nombre || 'Producto'}
                            </Text>
                            <Text style={styles.cardMeta}>
                              {s.deposito?.nombre || 'Depósito'}
                              {s.deposito?.codigo ? ` (${s.deposito.codigo})` : ''}
                              {s.producto?.sku ? ` · ${s.producto.sku}` : ''}
                            </Text>
                          </View>
                          <View
                            style={[
                              styles.statusPill,
                              agotado
                                ? styles.pillNegative
                                : bajo
                                  ? styles.pillWarn
                                  : styles.pillPositive,
                            ]}
                          >
                            <Text
                              style={[
                                styles.statusPillText,
                                agotado
                                  ? styles.pillNegativeText
                                  : bajo
                                    ? styles.pillWarnText
                                    : styles.pillPositiveText,
                              ]}
                            >
                              {s.cantidad} {s.producto?.unidad_medida || 'UND'}
                            </Text>
                          </View>
                        </View>
                      </View>
                    );
                  })
                )}
              </>
            )}

            {/* SUB-VISTA 3: COLA OFFLINE */}
            {activeTab === 'cola' && (
              <>
                <View style={styles.queueHeaderBox}>
                  <Text style={styles.queueHeaderText}>
                    Pendientes: {colaOffline.length - totalConflictos} · Conflictos:{' '}
                    {totalConflictos}
                  </Text>
                  <Button
                    title="Sincronizar cola ahora"
                    variant="outline"
                    onPress={handleSincronizarCola}
                    loading={syncingQueue}
                    style={styles.syncBtn}
                  />
                </View>

                {colaOffline.length === 0 ? (
                  <View style={styles.emptyCard}>
                    <Ionicons name="checkmark-circle-outline" size={36} color={Colors.success} />
                    <Text style={styles.emptyTitle}>Cola offline vacía</Text>
                    <Text style={styles.emptySubtitle}>
                      No tienes movimientos locales pendientes ni conflictos por revisar.
                    </Text>
                  </View>
                ) : (
                  colaOffline.map((item) => {
                    const prod = productosMap[item.payload.producto_id];
                    const depOrig = item.payload.deposito_origen_id
                      ? depositosMap[item.payload.deposito_origen_id]
                      : null;
                    const depDest = item.payload.deposito_destino_id
                      ? depositosMap[item.payload.deposito_destino_id]
                      : null;
                    const isConflict = item.status === 'conflict';

                    return (
                      <View
                        key={item.client_mutation_id}
                        style={[styles.card, isConflict && styles.cardConflict]}
                      >
                        <View style={styles.cardHeader}>
                          <View style={styles.cardTitleWrap}>
                            <Text style={styles.cardTitle}>
                              {TIPO_LABEL[item.payload.tipo_movimiento]} ·{' '}
                              {prod?.nombre || item.payload.producto_id.slice(0, 8)}
                            </Text>
                            <Text style={styles.cardMeta}>
                              Creado local: {formatFecha(item.client_created_at)} · Intentos:{' '}
                              {item.attempts}
                            </Text>
                          </View>
                          <View
                            style={[
                              styles.statusPill,
                              isConflict ? styles.pillNegative : styles.pillWarn,
                            ]}
                          >
                            <Text
                              style={[
                                styles.statusPillText,
                                isConflict ? styles.pillNegativeText : styles.pillWarnText,
                              ]}
                            >
                              {isConflict ? 'Conflicto' : 'Pendiente'}
                            </Text>
                          </View>
                        </View>

                        <View style={styles.movDetails}>
                          <Text style={styles.movQuantity}>
                            Cantidad: {item.payload.cantidad} {prod?.unidad_medida || 'UND'}
                          </Text>
                          {depOrig && (
                            <Text style={styles.movRoute}>Origen: {depOrig.nombre}</Text>
                          )}
                          {depDest && (
                            <Text style={styles.movRoute}>Destino: {depDest.nombre}</Text>
                          )}
                          {item.last_error ? (
                            <View style={styles.conflictReasonBox}>
                              <Text style={styles.conflictReasonText}>{item.last_error}</Text>
                            </View>
                          ) : null}
                        </View>

                        {isConflict && (
                          <View style={styles.cardActions}>
                            <TouchableOpacity
                              style={styles.actionChip}
                              onPress={() => handleReintentarConflicto(item)}
                            >
                              <Ionicons name="refresh-outline" size={16} color={Colors.primary} />
                              <Text style={styles.actionChipText}>Reintentar</Text>
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.actionChip}
                              onPress={() => handleDescartarConflicto(item)}
                            >
                              <Ionicons name="trash-outline" size={16} color={Colors.danger} />
                              <Text style={styles.actionChipTextDanger}>Descartar</Text>
                            </TouchableOpacity>
                          </View>
                        )}
                      </View>
                    );
                  })
                )}
              </>
            )}
          </View>
        </ScrollView>
      )}

      {/* Modal Registrar Movimiento */}
      <Modal
        visible={modalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}
        >
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Registrar Movimiento</Text>
              <TouchableOpacity onPress={() => setModalVisible(false)}>
                <Ionicons name="close" size={24} color={Colors.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView keyboardShouldPersistTaps="handled">
              <Text style={styles.fieldLabel}>Tipo de movimiento *</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.modalChipsRow}
              >
                {tiposPermitidos.map((tipo) => (
                  <TouchableOpacity
                    key={tipo}
                    style={[styles.chip, tipoMovimiento === tipo && styles.chipActive]}
                    onPress={() => setTipoMovimiento(tipo)}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        tipoMovimiento === tipo && styles.chipTextActive,
                      ]}
                    >
                      {TIPO_LABEL[tipo]}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {!isAdmin && (
                <Text style={styles.roleHint}>
                  Los ajustes positivos y negativos están reservados para administradores.
                </Text>
              )}

              <Text style={styles.fieldLabel}>Producto *</Text>
              {productosActivos.length > 5 && (
                <Input
                  placeholder="Filtrar producto por nombre o SKU..."
                  value={busquedaProd}
                  onChangeText={setBusquedaProd}
                />
              )}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.modalChipsRow}
              >
                {productosModalFiltrados.map((p) => (
                  <TouchableOpacity
                    key={p.id}
                    style={[styles.chip, productoId === p.id && styles.chipActive]}
                    onPress={() => seleccionarProducto(p)}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        productoId === p.id && styles.chipTextActive,
                      ]}
                    >
                      {p.nombre} ({p.unidad_medida})
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {requiereOrigen(tipoMovimiento) && (
                <>
                  <Text style={styles.fieldLabel}>Depósito de origen *</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.modalChipsRow}
                  >
                    {depositosActivos.map((d) => {
                      const disp = stockPorClave[`${d.id}:${productoId}`] ?? 0;
                      return (
                        <TouchableOpacity
                          key={d.id}
                          style={[
                            styles.chip,
                            depositoOrigenId === d.id && styles.chipActive,
                          ]}
                          onPress={() => setDepositoOrigenId(d.id)}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              depositoOrigenId === d.id && styles.chipTextActive,
                            ]}
                          >
                            {d.nombre} (Disp: {disp})
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </ScrollView>
                </>
              )}

              {requiereDestino(tipoMovimiento) && (
                <>
                  <Text style={styles.fieldLabel}>Depósito de destino *</Text>
                  <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={styles.modalChipsRow}
                  >
                    {depositosActivos.map((d) => (
                      <TouchableOpacity
                        key={d.id}
                        style={[
                          styles.chip,
                          depositoDestinoId === d.id && styles.chipActive,
                        ]}
                        onPress={() => setDepositoDestinoId(d.id)}
                      >
                        <Text
                          style={[
                            styles.chipText,
                            depositoDestinoId === d.id && styles.chipTextActive,
                          ]}
                        >
                          {d.nombre}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </ScrollView>
                </>
              )}

              <View style={styles.twoColRow}>
                <View style={styles.halfCol}>
                  <Input
                    label="Cantidad *"
                    placeholder="Ej: 10"
                    value={cantidad}
                    onChangeText={setCantidad}
                    keyboardType="decimal-pad"
                  />
                </View>
                <View style={styles.halfCol}>
                  <Input
                    label={`Costo unit. (${moneda})`}
                    placeholder="0.00"
                    value={costoUnitario}
                    onChangeText={setCostoUnitario}
                    keyboardType="decimal-pad"
                  />
                </View>
              </View>

              <Input
                label="Tasa de cambio usada"
                placeholder="1"
                value={tasaCambio}
                onChangeText={setTasaCambio}
                keyboardType="decimal-pad"
              />

              <Input
                label="Referencia (opcional)"
                placeholder="Ej: Factura #0045, Compra Proveedor"
                value={referencia}
                onChangeText={setReferencia}
              />

              <Input
                label="Observaciones (opcional)"
                placeholder="Notas adicionales del movimiento"
                value={observaciones}
                onChangeText={setObservaciones}
                multiline
                numberOfLines={2}
              />

              {formError ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>{formError}</Text>
                </View>
              ) : null}

              <Button
                title="Confirmar movimiento"
                onPress={handleGuardarMovimiento}
                loading={saving}
              />
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  topBar: {
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 10,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  segmentContainer: {
    flexDirection: 'row',
    backgroundColor: Colors.background,
    borderRadius: 12,
    padding: 4,
    maxWidth: 560,
    width: '100%',
    alignSelf: 'center',
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 9,
    alignItems: 'center',
  },
  segmentBtnActive: {
    backgroundColor: Colors.primary,
  },
  segmentText: {
    color: Colors.textMuted,
    fontSize: 13,
    fontWeight: '700',
  },
  segmentTextActive: {
    color: Colors.primaryTextOn,
  },
  scrollContent: {
    padding: 16,
    paddingBottom: 32,
  },
  contentWrapper: {
    width: '100%',
    maxWidth: 680,
    alignSelf: 'center',
  },
  centered: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  addBtn: {
    marginBottom: 14,
  },
  filterRow: {
    marginBottom: 14,
  },
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 18,
    backgroundColor: Colors.surface,
    borderWidth: 1,
    borderColor: Colors.border,
    marginRight: 8,
  },
  chipActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  chipText: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  chipTextActive: {
    color: Colors.primaryTextOn,
    fontWeight: '700',
  },
  emptyCard: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 28,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: Colors.border,
    marginTop: 8,
  },
  emptyTitle: {
    color: Colors.text,
    fontSize: 16,
    fontWeight: '700',
    marginTop: 10,
    marginBottom: 4,
  },
  emptySubtitle: {
    color: Colors.textMuted,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 16,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  cardConflict: {
    borderColor: Colors.danger,
  },
  cardHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    gap: 10,
  },
  cardTitleWrap: {
    flex: 1,
  },
  cardTitle: {
    color: Colors.text,
    fontSize: 15,
    fontWeight: '700',
  },
  cardMeta: {
    color: Colors.textMuted,
    fontSize: 12,
    marginTop: 3,
  },
  statusPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  pillPositive: {
    backgroundColor: 'rgba(0, 230, 118, 0.12)',
    borderColor: Colors.success,
  },
  pillPositiveText: {
    color: Colors.success,
  },
  pillNegative: {
    backgroundColor: 'rgba(255, 59, 48, 0.14)',
    borderColor: Colors.danger,
  },
  pillNegativeText: {
    color: '#ff6b6b',
  },
  pillTransfer: {
    backgroundColor: 'rgba(0, 210, 255, 0.12)',
    borderColor: Colors.primary,
  },
  pillTransferText: {
    color: Colors.primary,
  },
  pillWarn: {
    backgroundColor: 'rgba(255, 160, 0, 0.15)',
    borderColor: Colors.secondaryLight,
  },
  pillWarnText: {
    color: Colors.secondaryLight,
  },
  movDetails: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
    gap: 4,
  },
  movQuantity: {
    color: Colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  movRoute: {
    color: Colors.textSecondary,
    fontSize: 13,
  },
  movMetaSmall: {
    color: Colors.textMuted,
    fontSize: 12,
  },
  movObs: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontStyle: 'italic',
    marginTop: 2,
  },
  queueHeaderBox: {
    backgroundColor: Colors.surface,
    borderRadius: 14,
    padding: 14,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: Colors.border,
    gap: 10,
  },
  queueHeaderText: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontWeight: '600',
    textAlign: 'center',
  },
  syncBtn: {
    minHeight: 44,
  },
  conflictReasonBox: {
    backgroundColor: 'rgba(255, 59, 48, 0.14)',
    borderRadius: 8,
    padding: 8,
    marginTop: 6,
  },
  conflictReasonText: {
    color: '#ff6b6b',
    fontSize: 12,
  },
  cardActions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
  },
  actionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: Colors.surfaceLight,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  actionChipText: {
    color: Colors.primary,
    fontSize: 12,
    fontWeight: '600',
  },
  actionChipTextDanger: {
    color: Colors.danger,
    fontSize: 12,
    fontWeight: '600',
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    justifyContent: 'center',
    padding: 16,
  },
  modalCard: {
    backgroundColor: Colors.surface,
    borderRadius: 20,
    padding: 20,
    maxHeight: '92%',
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
    borderWidth: 1,
    borderColor: Colors.border,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 16,
  },
  modalTitle: {
    color: Colors.text,
    fontSize: 18,
    fontWeight: 'bold',
  },
  fieldLabel: {
    color: Colors.textSecondary,
    fontSize: 14,
    fontWeight: '600',
    marginBottom: 8,
  },
  roleHint: {
    color: Colors.textMuted,
    fontSize: 12,
    marginBottom: 12,
  },
  modalChipsRow: {
    marginBottom: 14,
  },
  twoColRow: {
    flexDirection: 'row',
    gap: 10,
  },
  halfCol: {
    flex: 1,
  },
  errorBox: {
    backgroundColor: 'rgba(255, 59, 48, 0.15)',
    borderWidth: 1,
    borderColor: Colors.danger,
    borderRadius: 10,
    padding: 10,
    marginBottom: 14,
  },
  errorText: {
    color: '#ff6b6b',
    fontSize: 13,
    textAlign: 'center',
  },
});
