import React, { useCallback, useEffect, useMemo, useState } from 'react';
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
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAuth } from '@/context/AuthContext';
import {
  actualizarProducto,
  cambiarEstadoProducto,
  crearProducto,
  eliminarProductoLogico,
  getProductosConStock,
} from '@/services/articulosService';
import {
  actualizarCategoria,
  cambiarEstadoCategoria,
  crearCategoria,
  getCategorias,
} from '@/services/categoriasService';
import { Categoria, ProductoConDetalles } from '@/types/database.types';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { confirmAction, notifyMessage } from '@/components/ui/confirmAction';
import { Colors } from '@/constants/colors';

type SectionTab = 'productos' | 'categorias';

const UNIDADES_RAPIDAS = ['UND', 'KG', 'LT', 'CAJA', 'BULTO', 'PAQ'];

function parseDecimal(value: string): number {
  const normalized = value.trim().replace(',', '.');
  if (!normalized) return 0;
  return Number(normalized);
}

export default function ProductosScreen() {
  const { empresaId, empresa, rol } = useAuth();
  const isAdmin = rol === 'admin';
  const moneda = empresa?.moneda_principal || 'USD';

  const [activeTab, setActiveTab] = useState<SectionTab>('productos');
  const [productos, setProductos] = useState<ProductoConDetalles[]>([]);
  const [categorias, setCategorias] = useState<Categoria[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Filtros de productos
  const [busqueda, setBusqueda] = useState('');
  const [filtroCategoriaId, setFiltroCategoriaId] = useState<string>('ALL');

  // Modal de Producto
  const [prodModalVisible, setProdModalVisible] = useState(false);
  const [editingProd, setEditingProd] = useState<ProductoConDetalles | null>(null);
  const [prodNombre, setProdNombre] = useState('');
  const [prodSku, setProdSku] = useState('');
  const [prodDescripcion, setProdDescripcion] = useState('');
  const [prodUnidad, setProdUnidad] = useState('UND');
  const [prodPrecio, setProdPrecio] = useState('');
  const [prodCosto, setProdCosto] = useState('');
  const [prodCategoriaId, setProdCategoriaId] = useState<string | null>(null);
  const [prodFormError, setProdFormError] = useState('');
  const [savingProd, setSavingProd] = useState(false);

  // Modal de Categoría
  const [catModalVisible, setCatModalVisible] = useState(false);
  const [editingCat, setEditingCat] = useState<Categoria | null>(null);
  const [catNombre, setCatNombre] = useState('');
  const [catDescripcion, setCatDescripcion] = useState('');
  const [catFormError, setCatFormError] = useState('');
  const [savingCat, setSavingCat] = useState(false);

  const cargarDatos = useCallback(
    async (isRefresh = false) => {
      if (!empresaId) return;
      if (isRefresh) {
        setRefreshing(true);
      } else {
        setLoading(true);
      }
      setLoadError(null);

      try {
        const [listaProds, listaCats] = await Promise.all([
          getProductosConStock(empresaId),
          getCategorias(empresaId),
        ]);
        setProductos(listaProds);
        setCategorias(listaCats);
      } catch (e: unknown) {
        setLoadError(
          e instanceof Error ? e.message : 'No se pudo cargar el catálogo de productos.'
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [empresaId]
  );

  useEffect(() => {
    cargarDatos();
  }, [cargarDatos]);

  const categoriasActivas = useMemo(
    () => categorias.filter((c) => c.activa),
    [categorias]
  );

  const conteoPorCategoria = useMemo(() => {
    const map: Record<string, number> = {};
    for (const p of productos) {
      if (p.categoria_id) {
        map[p.categoria_id] = (map[p.categoria_id] || 0) + 1;
      }
    }
    return map;
  }, [productos]);

  const productosFiltrados = useMemo(() => {
    const term = busqueda.trim().toLowerCase();
    return productos.filter((p) => {
      if (filtroCategoriaId === 'NONE' && p.categoria_id) return false;
      if (
        filtroCategoriaId !== 'ALL' &&
        filtroCategoriaId !== 'NONE' &&
        p.categoria_id !== filtroCategoriaId
      ) {
        return false;
      }
      if (!term) return true;
      return (
        p.nombre.toLowerCase().includes(term) ||
        (p.sku || '').toLowerCase().includes(term) ||
        (p.categoria?.nombre || '').toLowerCase().includes(term)
      );
    });
  }, [productos, busqueda, filtroCategoriaId]);

  // --- Handlers Producto ---
  const abrirCrearProducto = () => {
    setEditingProd(null);
    setProdNombre('');
    setProdSku('');
    setProdDescripcion('');
    setProdUnidad('UND');
    setProdPrecio('');
    setProdCosto('');
    setProdCategoriaId(null);
    setProdFormError('');
    setProdModalVisible(true);
  };

  const abrirEditarProducto = (prod: ProductoConDetalles) => {
    setEditingProd(prod);
    setProdNombre(prod.nombre);
    setProdSku(prod.sku || '');
    setProdDescripcion(prod.descripcion || '');
    setProdUnidad(prod.unidad_medida || 'UND');
    setProdPrecio(String(prod.precio_base));
    setProdCosto(String(prod.costo_base));
    setProdCategoriaId(prod.categoria_id ?? null);
    setProdFormError('');
    setProdModalVisible(true);
  };

  const guardarProducto = async () => {
    if (!empresaId) return;
    if (prodNombre.trim().length < 2) {
      setProdFormError('El nombre del producto debe tener al menos 2 caracteres.');
      return;
    }
    if (!prodUnidad.trim()) {
      setProdFormError('Indica la unidad de medida (ej. UND, KG, LT).');
      return;
    }

    const precio = parseDecimal(prodPrecio);
    const costo = parseDecimal(prodCosto);

    if (!Number.isFinite(precio) || precio < 0) {
      setProdFormError('Ingresa un precio base válido (mayor o igual a 0).');
      return;
    }
    if (!Number.isFinite(costo) || costo < 0) {
      setProdFormError('Ingresa un costo base válido (mayor o igual a 0).');
      return;
    }

    setProdFormError('');
    setSavingProd(true);

    try {
      if (editingProd) {
        await actualizarProducto(empresaId, editingProd.id, {
          nombre: prodNombre,
          sku: prodSku || null,
          descripcion: prodDescripcion || null,
          unidad_medida: prodUnidad,
          precio_base: precio,
          costo_base: costo,
          categoria_id: prodCategoriaId,
        });
      } else {
        await crearProducto({
          empresa_id: empresaId,
          nombre: prodNombre,
          sku: prodSku || null,
          descripcion: prodDescripcion || null,
          unidad_medida: prodUnidad,
          precio_base: precio,
          costo_base: costo,
          categoria_id: prodCategoriaId,
          activo: true,
        });
      }

      setProdModalVisible(false);
      await cargarDatos(true);
    } catch (e: unknown) {
      setProdFormError(
        e instanceof Error ? e.message : 'No se pudo guardar el producto.'
      );
    } finally {
      setSavingProd(false);
    }
  };

  const toggleEstadoProducto = (prod: ProductoConDetalles) => {
    if (!empresaId) return;
    const nuevoEstado = !prod.activo;
    confirmAction({
      title: nuevoEstado ? 'Activar producto' : 'Desactivar producto',
      message: nuevoEstado
        ? `¿Deseas volver a activar "${prod.nombre}"?`
        : `¿Deseas desactivar "${prod.nombre}"? No podrá usarse en nuevos movimientos, pero se conservará su historial.`,
      confirmText: nuevoEstado ? 'Activar' : 'Desactivar',
      destructive: !nuevoEstado,
      onConfirm: async () => {
        try {
          await cambiarEstadoProducto(empresaId, prod.id, nuevoEstado);
          await cargarDatos(true);
        } catch (e: unknown) {
          notifyMessage(
            'Error',
            e instanceof Error ? e.message : 'No se pudo actualizar el estado.'
          );
        }
      },
    });
  };

  const handleEliminarProducto = (prod: ProductoConDetalles) => {
    if (!empresaId) return;
    confirmAction({
      title: 'Eliminar producto',
      message: `Se realizará un borrado lógico de "${prod.nombre}". Sus movimientos históricos se conservarán para auditoría.`,
      confirmText: 'Eliminar',
      destructive: true,
      onConfirm: async () => {
        try {
          await eliminarProductoLogico(empresaId, prod.id);
          await cargarDatos(true);
        } catch (e: unknown) {
          notifyMessage(
            'Error',
            e instanceof Error ? e.message : 'No se pudo eliminar el producto.'
          );
        }
      },
    });
  };

  // --- Handlers Categoría ---
  const abrirCrearCategoria = () => {
    setEditingCat(null);
    setCatNombre('');
    setCatDescripcion('');
    setCatFormError('');
    setCatModalVisible(true);
  };

  const abrirEditarCategoria = (cat: Categoria) => {
    setEditingCat(cat);
    setCatNombre(cat.nombre);
    setCatDescripcion(cat.descripcion || '');
    setCatFormError('');
    setCatModalVisible(true);
  };

  const guardarCategoria = async () => {
    if (!empresaId) return;
    if (catNombre.trim().length < 2) {
      setCatFormError('El nombre de la categoría debe tener al menos 2 caracteres.');
      return;
    }

    setCatFormError('');
    setSavingCat(true);
    try {
      if (editingCat) {
        await actualizarCategoria(empresaId, editingCat.id, {
          nombre: catNombre,
          descripcion: catDescripcion || null,
        });
      } else {
        await crearCategoria({
          empresaId,
          nombre: catNombre,
          descripcion: catDescripcion || null,
        });
      }
      setCatModalVisible(false);
      await cargarDatos(true);
    } catch (e: unknown) {
      setCatFormError(
        e instanceof Error ? e.message : 'No se pudo guardar la categoría.'
      );
    } finally {
      setSavingCat(false);
    }
  };

  const toggleEstadoCategoria = (cat: Categoria) => {
    if (!empresaId) return;
    const nuevoEstado = !cat.activa;
    confirmAction({
      title: nuevoEstado ? 'Activar categoría' : 'Desactivar categoría',
      message: nuevoEstado
        ? `¿Deseas activar nuevamente la categoría "${cat.nombre}"?`
        : `¿Deseas desactivar la categoría "${cat.nombre}"? Los productos ya asignados conservarán su referencia.`,
      confirmText: nuevoEstado ? 'Activar' : 'Desactivar',
      destructive: !nuevoEstado,
      onConfirm: async () => {
        try {
          await cambiarEstadoCategoria(empresaId, cat.id, nuevoEstado);
          await cargarDatos(true);
        } catch (e: unknown) {
          notifyMessage(
            'Error',
            e instanceof Error ? e.message : 'No se pudo actualizar la categoría.'
          );
        }
      },
    });
  };

  return (
    <View style={styles.screen}>
      {/* Selector superior Productos / Categorías */}
      <View style={styles.topBar}>
        <View style={styles.segmentContainer}>
          <TouchableOpacity
            style={[styles.segmentBtn, activeTab === 'productos' && styles.segmentBtnActive]}
            onPress={() => setActiveTab('productos')}
          >
            <Text
              style={[
                styles.segmentText,
                activeTab === 'productos' && styles.segmentTextActive,
              ]}
            >
              Productos ({productos.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.segmentBtn, activeTab === 'categorias' && styles.segmentBtnActive]}
            onPress={() => setActiveTab('categorias')}
          >
            <Text
              style={[
                styles.segmentText,
                activeTab === 'categorias' && styles.segmentTextActive,
              ]}
            >
              Categorías ({categorias.length})
            </Text>
          </TouchableOpacity>
        </View>

        {!isAdmin && (
          <View style={styles.readOnlyBanner}>
            <Ionicons name="lock-closed-outline" size={14} color={Colors.secondaryLight} />
            <Text style={styles.readOnlyText}>
              Modo solo lectura (Operador). Solo un administrador puede crear o editar catálogo.
            </Text>
          </View>
        )}
      </View>

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={Colors.primary} />
        </View>
      ) : loadError ? (
        <View style={styles.centered}>
          <Text style={styles.errorBannerText}>{loadError}</Text>
          <Button
            title="Reintentar"
            onPress={() => cargarDatos()}
            style={styles.retryBtn}
          />
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => cargarDatos(true)}
              tintColor={Colors.primary}
            />
          }
        >
          {activeTab === 'productos' ? (
            <View style={styles.contentWrapper}>
              {isAdmin && (
                <Button
                  title="+ Nuevo Producto"
                  onPress={abrirCrearProducto}
                  style={styles.addBtn}
                />
              )}

              <Input
                placeholder="Buscar por nombre, SKU o categoría..."
                value={busqueda}
                onChangeText={setBusqueda}
              />

              {/* Filtro por categoría */}
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.filterRow}
              >
                <TouchableOpacity
                  style={[
                    styles.chip,
                    filtroCategoriaId === 'ALL' && styles.chipActive,
                  ]}
                  onPress={() => setFiltroCategoriaId('ALL')}
                >
                  <Text
                    style={[
                      styles.chipText,
                      filtroCategoriaId === 'ALL' && styles.chipTextActive,
                    ]}
                  >
                    Todas
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[
                    styles.chip,
                    filtroCategoriaId === 'NONE' && styles.chipActive,
                  ]}
                  onPress={() => setFiltroCategoriaId('NONE')}
                >
                  <Text
                    style={[
                      styles.chipText,
                      filtroCategoriaId === 'NONE' && styles.chipTextActive,
                    ]}
                  >
                    Sin categoría
                  </Text>
                </TouchableOpacity>
                {categorias.map((c) => (
                  <TouchableOpacity
                    key={c.id}
                    style={[
                      styles.chip,
                      filtroCategoriaId === c.id && styles.chipActive,
                    ]}
                    onPress={() => setFiltroCategoriaId(c.id)}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        filtroCategoriaId === c.id && styles.chipTextActive,
                      ]}
                    >
                      {c.nombre}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {productosFiltrados.length === 0 ? (
                <View style={styles.emptyCard}>
                  <Ionicons name="cube-outline" size={36} color={Colors.textMuted} />
                  <Text style={styles.emptyTitle}>Sin productos para mostrar</Text>
                  <Text style={styles.emptySubtitle}>
                    {productos.length === 0
                      ? 'Crea tu primer producto para empezar a controlar tu inventario.'
                      : 'No hay productos que coincidan con tu búsqueda o filtro.'}
                  </Text>
                </View>
              ) : (
                productosFiltrados.map((prod) => (
                  <View key={prod.id} style={styles.card}>
                    <View style={styles.cardHeader}>
                      <View style={styles.cardTitleWrap}>
                        <Text style={styles.cardTitle}>{prod.nombre}</Text>
                        <Text style={styles.cardMeta}>
                          {prod.sku ? `SKU: ${prod.sku} · ` : ''}
                          {prod.categoria?.nombre || 'Sin categoría'} · {prod.unidad_medida}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.statusPill,
                          prod.activo ? styles.statusActive : styles.statusInactive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusPillText,
                            prod.activo ? styles.statusActiveText : styles.statusInactiveText,
                          ]}
                        >
                          {prod.activo ? 'Activo' : 'Inactivo'}
                        </Text>
                      </View>
                    </View>

                    {prod.descripcion ? (
                      <Text style={styles.cardDescription}>{prod.descripcion}</Text>
                    ) : null}

                    <View style={styles.metricsRow}>
                      <View style={styles.metricBox}>
                        <Text style={styles.metricLabel}>Precio ({moneda})</Text>
                        <Text style={styles.metricValuePrimary}>
                          {prod.precio_base.toFixed(2)}
                        </Text>
                      </View>
                      <View style={styles.metricBox}>
                        <Text style={styles.metricLabel}>Costo ({moneda})</Text>
                        <Text style={styles.metricValue}>{prod.costo_base.toFixed(2)}</Text>
                      </View>
                      <View style={styles.metricBox}>
                        <Text style={styles.metricLabel}>Stock total</Text>
                        <Text style={styles.metricValue}>
                          {prod.stock_total} {prod.unidad_medida}
                        </Text>
                      </View>
                    </View>

                    {isAdmin && (
                      <View style={styles.cardActions}>
                        <TouchableOpacity
                          style={styles.actionChip}
                          onPress={() => abrirEditarProducto(prod)}
                        >
                          <Ionicons name="create-outline" size={16} color={Colors.primary} />
                          <Text style={styles.actionChipText}>Editar</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.actionChip}
                          onPress={() => toggleEstadoProducto(prod)}
                        >
                          <Ionicons
                            name={prod.activo ? 'pause-circle-outline' : 'play-circle-outline'}
                            size={16}
                            color={Colors.secondaryLight}
                          />
                          <Text style={styles.actionChipTextWarn}>
                            {prod.activo ? 'Desactivar' : 'Activar'}
                          </Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.actionChip}
                          onPress={() => handleEliminarProducto(prod)}
                        >
                          <Ionicons name="trash-outline" size={16} color={Colors.danger} />
                          <Text style={styles.actionChipTextDanger}>Eliminar</Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                ))
              )}
            </View>
          ) : (
            <View style={styles.contentWrapper}>
              {isAdmin && (
                <Button
                  title="+ Nueva Categoría"
                  onPress={abrirCrearCategoria}
                  style={styles.addBtn}
                />
              )}

              {categorias.length === 0 ? (
                <View style={styles.emptyCard}>
                  <Ionicons name="pricetags-outline" size={36} color={Colors.textMuted} />
                  <Text style={styles.emptyTitle}>Sin categorías registradas</Text>
                  <Text style={styles.emptySubtitle}>
                    Organiza tu catálogo creando categorías como Alimentos, Bebidas o Ferretería.
                  </Text>
                </View>
              ) : (
                categorias.map((cat) => (
                  <View key={cat.id} style={styles.card}>
                    <View style={styles.cardHeader}>
                      <View style={styles.cardTitleWrap}>
                        <Text style={styles.cardTitle}>{cat.nombre}</Text>
                        <Text style={styles.cardMeta}>
                          {conteoPorCategoria[cat.id] || 0} producto(s) asociado(s)
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.statusPill,
                          cat.activa ? styles.statusActive : styles.statusInactive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusPillText,
                            cat.activa ? styles.statusActiveText : styles.statusInactiveText,
                          ]}
                        >
                          {cat.activa ? 'Activa' : 'Inactiva'}
                        </Text>
                      </View>
                    </View>

                    {cat.descripcion ? (
                      <Text style={styles.cardDescription}>{cat.descripcion}</Text>
                    ) : null}

                    {isAdmin && (
                      <View style={styles.cardActions}>
                        <TouchableOpacity
                          style={styles.actionChip}
                          onPress={() => abrirEditarCategoria(cat)}
                        >
                          <Ionicons name="create-outline" size={16} color={Colors.primary} />
                          <Text style={styles.actionChipText}>Editar</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.actionChip}
                          onPress={() => toggleEstadoCategoria(cat)}
                        >
                          <Ionicons
                            name={cat.activa ? 'pause-circle-outline' : 'play-circle-outline'}
                            size={16}
                            color={Colors.secondaryLight}
                          />
                          <Text style={styles.actionChipTextWarn}>
                            {cat.activa ? 'Desactivar' : 'Activar'}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    )}
                  </View>
                ))
              )}
            </View>
          )}
        </ScrollView>
      )}

      {/* Modal Crear / Editar Producto */}
      <Modal
        visible={prodModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setProdModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}
        >
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editingProd ? 'Editar Producto' : 'Nuevo Producto'}
              </Text>
              <TouchableOpacity onPress={() => setProdModalVisible(false)}>
                <Ionicons name="close" size={24} color={Colors.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView keyboardShouldPersistTaps="handled">
              <Input
                label="Nombre del producto *"
                placeholder="Ej: Harina de Maíz Precocida 1Kg"
                value={prodNombre}
                onChangeText={setProdNombre}
              />

              <Input
                label="SKU / Código (opcional)"
                placeholder="Ej: HAR-001"
                value={prodSku}
                onChangeText={setProdSku}
                autoCapitalize="characters"
              />

              <Text style={styles.fieldLabel}>Categoría</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.modalChipsRow}
              >
                <TouchableOpacity
                  style={[styles.chip, prodCategoriaId === null && styles.chipActive]}
                  onPress={() => setProdCategoriaId(null)}
                >
                  <Text
                    style={[
                      styles.chipText,
                      prodCategoriaId === null && styles.chipTextActive,
                    ]}
                  >
                    Sin categoría
                  </Text>
                </TouchableOpacity>
                {categoriasActivas.map((c) => (
                  <TouchableOpacity
                    key={c.id}
                    style={[styles.chip, prodCategoriaId === c.id && styles.chipActive]}
                    onPress={() => setProdCategoriaId(c.id)}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        prodCategoriaId === c.id && styles.chipTextActive,
                      ]}
                    >
                      {c.nombre}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <Text style={styles.fieldLabel}>Unidad de medida base *</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.modalChipsRow}
              >
                {UNIDADES_RAPIDAS.map((u) => (
                  <TouchableOpacity
                    key={u}
                    style={[
                      styles.chip,
                      prodUnidad.toUpperCase() === u && styles.chipActive,
                    ]}
                    onPress={() => setProdUnidad(u)}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        prodUnidad.toUpperCase() === u && styles.chipTextActive,
                      ]}
                    >
                      {u}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>
              <Input
                placeholder="UND, KG, LT..."
                value={prodUnidad}
                onChangeText={setProdUnidad}
                autoCapitalize="characters"
              />

              <View style={styles.twoColRow}>
                <View style={styles.halfCol}>
                  <Input
                    label={`Precio base (${moneda}) *`}
                    placeholder="0.00"
                    value={prodPrecio}
                    onChangeText={setProdPrecio}
                    keyboardType="decimal-pad"
                  />
                </View>
                <View style={styles.halfCol}>
                  <Input
                    label={`Costo base (${moneda}) *`}
                    placeholder="0.00"
                    value={prodCosto}
                    onChangeText={setProdCosto}
                    keyboardType="decimal-pad"
                  />
                </View>
              </View>

              <Input
                label="Descripción (opcional)"
                placeholder="Detalle breve del producto"
                value={prodDescripcion}
                onChangeText={setProdDescripcion}
                multiline
                numberOfLines={2}
              />

              {prodFormError ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>{prodFormError}</Text>
                </View>
              ) : null}

              <Button
                title={editingProd ? 'Guardar cambios' : 'Crear producto'}
                onPress={guardarProducto}
                loading={savingProd}
              />
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal Crear / Editar Categoría */}
      <Modal
        visible={catModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setCatModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}
        >
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editingCat ? 'Editar Categoría' : 'Nueva Categoría'}
              </Text>
              <TouchableOpacity onPress={() => setCatModalVisible(false)}>
                <Ionicons name="close" size={24} color={Colors.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView keyboardShouldPersistTaps="handled">
              <Input
                label="Nombre de la categoría *"
                placeholder="Ej: Alimentos, Bebidas, Limpieza"
                value={catNombre}
                onChangeText={setCatNombre}
              />

              <Input
                label="Descripción (opcional)"
                placeholder="Breve descripción de la categoría"
                value={catDescripcion}
                onChangeText={setCatDescripcion}
                multiline
                numberOfLines={2}
              />

              {catFormError ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>{catFormError}</Text>
                </View>
              ) : null}

              <Button
                title={editingCat ? 'Guardar cambios' : 'Crear categoría'}
                onPress={guardarCategoria}
                loading={savingCat}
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
    paddingBottom: 8,
    backgroundColor: Colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: Colors.border,
  },
  segmentContainer: {
    flexDirection: 'row',
    backgroundColor: Colors.background,
    borderRadius: 12,
    padding: 4,
    maxWidth: 520,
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
    fontSize: 14,
    fontWeight: '700',
  },
  segmentTextActive: {
    color: Colors.primaryTextOn,
  },
  readOnlyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 10,
    padding: 8,
    borderRadius: 8,
    backgroundColor: Colors.surfaceLight,
    maxWidth: 520,
    width: '100%',
    alignSelf: 'center',
  },
  readOnlyText: {
    color: Colors.textSecondary,
    fontSize: 12,
    flex: 1,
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
  errorBannerText: {
    color: '#ff6b6b',
    fontSize: 14,
    textAlign: 'center',
    marginBottom: 14,
  },
  retryBtn: {
    maxWidth: 220,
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
    fontSize: 16,
    fontWeight: '700',
  },
  cardMeta: {
    color: Colors.textMuted,
    fontSize: 12,
    marginTop: 3,
  },
  cardDescription: {
    color: Colors.textSecondary,
    fontSize: 13,
    marginTop: 8,
    lineHeight: 18,
  },
  statusPill: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    borderWidth: 1,
  },
  statusActive: {
    backgroundColor: 'rgba(0, 230, 118, 0.12)',
    borderColor: Colors.success,
  },
  statusInactive: {
    backgroundColor: 'rgba(142, 155, 176, 0.14)',
    borderColor: Colors.textMuted,
  },
  statusPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  statusActiveText: {
    color: Colors.success,
  },
  statusInactiveText: {
    color: Colors.textMuted,
  },
  metricsRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
  },
  metricBox: {
    flex: 1,
    backgroundColor: Colors.surfaceLight,
    padding: 8,
    borderRadius: 10,
  },
  metricLabel: {
    color: Colors.textMuted,
    fontSize: 11,
  },
  metricValuePrimary: {
    color: Colors.primary,
    fontSize: 14,
    fontWeight: '700',
    marginTop: 2,
  },
  metricValue: {
    color: Colors.text,
    fontSize: 14,
    fontWeight: '700',
    marginTop: 2,
  },
  cardActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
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
  actionChipTextWarn: {
    color: Colors.secondaryLight,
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
    maxHeight: '90%',
    width: '100%',
    maxWidth: 500,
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
