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
  actualizarDeposito,
  actualizarUbicacion,
  cambiarEstadoDeposito,
  crearDeposito,
  crearUbicacion,
  getDepositos,
  getUbicaciones,
} from '@/services/depositosService';
import { DepositoConUbicacion, UbicacionDeposito } from '@/types/database.types';
import Button from '@/components/ui/Button';
import Input from '@/components/ui/Input';
import { confirmAction, notifyMessage } from '@/components/ui/confirmAction';
import { Colors } from '@/constants/colors';

type SectionTab = 'depositos' | 'sedes';

export default function DepositosScreen() {
  const { empresaId, rol } = useAuth();
  const isAdmin = rol === 'admin';

  const [activeTab, setActiveTab] = useState<SectionTab>('depositos');
  const [depositos, setDepositos] = useState<DepositoConUbicacion[]>([]);
  const [ubicaciones, setUbicaciones] = useState<UbicacionDeposito[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Modal Depósito
  const [depModalVisible, setDepModalVisible] = useState(false);
  const [editingDep, setEditingDep] = useState<DepositoConUbicacion | null>(null);
  const [depUbicacionId, setDepUbicacionId] = useState<string>('');
  const [depNombre, setDepNombre] = useState('');
  const [depCodigo, setDepCodigo] = useState('');
  const [depDescripcion, setDepDescripcion] = useState('');
  const [depFormError, setDepFormError] = useState('');
  const [savingDep, setSavingDep] = useState(false);

  // Modal Sede / Ubicación
  const [sedeModalVisible, setSedeModalVisible] = useState(false);
  const [editingSede, setEditingSede] = useState<UbicacionDeposito | null>(null);
  const [sedeNombre, setSedeNombre] = useState('');
  const [sedeDireccion, setSedeDireccion] = useState('');
  const [sedeCiudad, setSedeCiudad] = useState('');
  const [sedeEstado, setSedeEstado] = useState('');
  const [sedePostal, setSedePostal] = useState('');
  const [sedeFormError, setSedeFormError] = useState('');
  const [savingSede, setSavingSede] = useState(false);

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
        const [listaDeps, listaUbics] = await Promise.all([
          getDepositos(empresaId),
          getUbicaciones(empresaId),
        ]);
        setDepositos(listaDeps);
        setUbicaciones(listaUbics);
      } catch (e: unknown) {
        setLoadError(
          e instanceof Error ? e.message : 'No se pudieron cargar depósitos y sedes.'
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

  const ubicacionesActivas = useMemo(
    () => ubicaciones.filter((u) => u.activa),
    [ubicaciones]
  );

  const conteoPorUbicacion = useMemo(() => {
    const map: Record<string, number> = {};
    for (const d of depositos) {
      map[d.ubicacion_id] = (map[d.ubicacion_id] || 0) + 1;
    }
    return map;
  }, [depositos]);

  // --- Handlers Depósito ---
  const abrirCrearDeposito = () => {
    if (ubicacionesActivas.length === 0) {
      notifyMessage(
        'Sede requerida',
        'Primero debes crear o activar al menos una sede/ubicación antes de crear un depósito.'
      );
      setActiveTab('sedes');
      return;
    }

    setEditingDep(null);
    setDepUbicacionId(ubicacionesActivas[0].id);
    setDepNombre('');
    setDepCodigo('');
    setDepDescripcion('');
    setDepFormError('');
    setDepModalVisible(true);
  };

  const abrirEditarDeposito = (dep: DepositoConUbicacion) => {
    setEditingDep(dep);
    setDepUbicacionId(dep.ubicacion_id);
    setDepNombre(dep.nombre);
    setDepCodigo(dep.codigo || '');
    setDepDescripcion(dep.descripcion || '');
    setDepFormError('');
    setDepModalVisible(true);
  };

  const guardarDeposito = async () => {
    if (!empresaId) return;
    if (!depUbicacionId) {
      setDepFormError('Selecciona una sede para el depósito.');
      return;
    }
    if (depNombre.trim().length < 2) {
      setDepFormError('El nombre del depósito debe tener al menos 2 caracteres.');
      return;
    }

    setDepFormError('');
    setSavingDep(true);
    try {
      if (editingDep) {
        await actualizarDeposito(empresaId, editingDep.id, {
          ubicacion_id: depUbicacionId,
          nombre: depNombre,
          codigo: depCodigo || null,
          descripcion: depDescripcion || null,
        });
      } else {
        await crearDeposito({
          empresaId,
          ubicacion_id: depUbicacionId,
          nombre: depNombre,
          codigo: depCodigo || null,
          descripcion: depDescripcion || null,
        });
      }
      setDepModalVisible(false);
      await cargarDatos(true);
    } catch (e: unknown) {
      setDepFormError(
        e instanceof Error ? e.message : 'No se pudo guardar el depósito.'
      );
    } finally {
      setSavingDep(false);
    }
  };

  const toggleEstadoDeposito = (dep: DepositoConUbicacion) => {
    if (!empresaId) return;
    const nuevoEstado = !dep.activo;
    confirmAction({
      title: nuevoEstado ? 'Activar depósito' : 'Desactivar depósito',
      message: nuevoEstado
        ? `¿Deseas volver a activar "${dep.nombre}"?`
        : `¿Deseas desactivar "${dep.nombre}"? No aceptará nuevos movimientos pero su historial y stock previo se conservan.`,
      confirmText: nuevoEstado ? 'Activar' : 'Desactivar',
      destructive: !nuevoEstado,
      onConfirm: async () => {
        try {
          await cambiarEstadoDeposito(empresaId, dep.id, nuevoEstado);
          await cargarDatos(true);
        } catch (e: unknown) {
          notifyMessage(
            'Error',
            e instanceof Error ? e.message : 'No se pudo actualizar el depósito.'
          );
        }
      },
    });
  };

  // --- Handlers Sede / Ubicación ---
  const abrirCrearSede = () => {
    setEditingSede(null);
    setSedeNombre('');
    setSedeDireccion('');
    setSedeCiudad('');
    setSedeEstado('');
    setSedePostal('');
    setSedeFormError('');
    setSedeModalVisible(true);
  };

  const abrirEditarSede = (sede: UbicacionDeposito) => {
    setEditingSede(sede);
    setSedeNombre(sede.nombre);
    setSedeDireccion(sede.direccion || '');
    setSedeCiudad(sede.ciudad || '');
    setSedeEstado(sede.estado_provincia || '');
    setSedePostal(sede.codigo_postal || '');
    setSedeFormError('');
    setSedeModalVisible(true);
  };

  const guardarSede = async () => {
    if (!empresaId) return;
    if (sedeNombre.trim().length < 2) {
      setSedeFormError('El nombre de la sede debe tener al menos 2 caracteres.');
      return;
    }

    setSedeFormError('');
    setSavingSede(true);
    try {
      if (editingSede) {
        await actualizarUbicacion(empresaId, editingSede.id, {
          nombre: sedeNombre,
          direccion: sedeDireccion || null,
          ciudad: sedeCiudad || null,
          estado_provincia: sedeEstado || null,
          codigo_postal: sedePostal || null,
        });
      } else {
        await crearUbicacion({
          empresaId,
          nombre: sedeNombre,
          direccion: sedeDireccion || null,
          ciudad: sedeCiudad || null,
          estado_provincia: sedeEstado || null,
          codigo_postal: sedePostal || null,
        });
      }
      setSedeModalVisible(false);
      await cargarDatos(true);
    } catch (e: unknown) {
      setSedeFormError(
        e instanceof Error ? e.message : 'No se pudo guardar la sede.'
      );
    } finally {
      setSavingSede(false);
    }
  };

  const toggleEstadoSede = (sede: UbicacionDeposito) => {
    if (!empresaId) return;
    const nuevoEstado = !sede.activa;
    confirmAction({
      title: nuevoEstado ? 'Activar sede' : 'Desactivar sede',
      message: nuevoEstado
        ? `¿Deseas volver a activar la sede "${sede.nombre}"?`
        : `¿Deseas desactivar la sede "${sede.nombre}"?`,
      confirmText: nuevoEstado ? 'Activar' : 'Desactivar',
      destructive: !nuevoEstado,
      onConfirm: async () => {
        try {
          await actualizarUbicacion(empresaId, sede.id, { activa: nuevoEstado });
          await cargarDatos(true);
        } catch (e: unknown) {
          notifyMessage(
            'Error',
            e instanceof Error ? e.message : 'No se pudo actualizar la sede.'
          );
        }
      },
    });
  };

  return (
    <View style={styles.screen}>
      {/* Selector Depósitos / Sedes */}
      <View style={styles.topBar}>
        <View style={styles.segmentContainer}>
          <TouchableOpacity
            style={[styles.segmentBtn, activeTab === 'depositos' && styles.segmentBtnActive]}
            onPress={() => setActiveTab('depositos')}
          >
            <Text
              style={[
                styles.segmentText,
                activeTab === 'depositos' && styles.segmentTextActive,
              ]}
            >
              Depósitos ({depositos.length})
            </Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.segmentBtn, activeTab === 'sedes' && styles.segmentBtnActive]}
            onPress={() => setActiveTab('sedes')}
          >
            <Text
              style={[
                styles.segmentText,
                activeTab === 'sedes' && styles.segmentTextActive,
              ]}
            >
              Sedes ({ubicaciones.length})
            </Text>
          </TouchableOpacity>
        </View>

        {!isAdmin && (
          <View style={styles.readOnlyBanner}>
            <Ionicons name="lock-closed-outline" size={14} color={Colors.secondaryLight} />
            <Text style={styles.readOnlyText}>
              Modo solo lectura (Operador). Solo un administrador puede gestionar depósitos o sedes.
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
          <Button title="Reintentar" onPress={() => cargarDatos()} style={styles.retryBtn} />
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
          {activeTab === 'depositos' ? (
            <View style={styles.contentWrapper}>
              {isAdmin && (
                <Button
                  title="+ Nuevo Depósito"
                  onPress={abrirCrearDeposito}
                  style={styles.addBtn}
                />
              )}

              {depositos.length === 0 ? (
                <View style={styles.emptyCard}>
                  <Ionicons name="business-outline" size={36} color={Colors.textMuted} />
                  <Text style={styles.emptyTitle}>Sin depósitos registrados</Text>
                  <Text style={styles.emptySubtitle}>
                    Crea tu primer depósito para almacenar y transferir inventario.
                  </Text>
                </View>
              ) : (
                depositos.map((dep) => (
                  <View key={dep.id} style={styles.card}>
                    <View style={styles.cardHeader}>
                      <View style={styles.cardTitleWrap}>
                        <Text style={styles.cardTitle}>
                          {dep.nombre}
                          {dep.codigo ? ` (${dep.codigo})` : ''}
                        </Text>
                        <Text style={styles.cardMeta}>
                          Sede: {dep.ubicacion?.nombre || 'Sin sede'}
                          {dep.ubicacion?.ciudad ? ` · ${dep.ubicacion.ciudad}` : ''}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.statusPill,
                          dep.activo ? styles.statusActive : styles.statusInactive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusPillText,
                            dep.activo ? styles.statusActiveText : styles.statusInactiveText,
                          ]}
                        >
                          {dep.activo ? 'Activo' : 'Inactivo'}
                        </Text>
                      </View>
                    </View>

                    {dep.descripcion ? (
                      <Text style={styles.cardDescription}>{dep.descripcion}</Text>
                    ) : null}

                    {isAdmin && (
                      <View style={styles.cardActions}>
                        <TouchableOpacity
                          style={styles.actionChip}
                          onPress={() => abrirEditarDeposito(dep)}
                        >
                          <Ionicons name="create-outline" size={16} color={Colors.primary} />
                          <Text style={styles.actionChipText}>Editar</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.actionChip}
                          onPress={() => toggleEstadoDeposito(dep)}
                        >
                          <Ionicons
                            name={dep.activo ? 'pause-circle-outline' : 'play-circle-outline'}
                            size={16}
                            color={Colors.secondaryLight}
                          />
                          <Text style={styles.actionChipTextWarn}>
                            {dep.activo ? 'Desactivar' : 'Activar'}
                          </Text>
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
                  title="+ Nueva Sede / Ubicación"
                  onPress={abrirCrearSede}
                  style={styles.addBtn}
                />
              )}

              {ubicaciones.length === 0 ? (
                <View style={styles.emptyCard}>
                  <Ionicons name="location-outline" size={36} color={Colors.textMuted} />
                  <Text style={styles.emptyTitle}>Sin sedes registradas</Text>
                  <Text style={styles.emptySubtitle}>
                    Registra las sedes físicas donde operan tus depósitos o tiendas.
                  </Text>
                </View>
              ) : (
                ubicaciones.map((sede) => (
                  <View key={sede.id} style={styles.card}>
                    <View style={styles.cardHeader}>
                      <View style={styles.cardTitleWrap}>
                        <Text style={styles.cardTitle}>{sede.nombre}</Text>
                        <Text style={styles.cardMeta}>
                          {conteoPorUbicacion[sede.id] || 0} depósito(s)
                          {sede.ciudad ? ` · ${sede.ciudad}` : ''}
                          {sede.estado_provincia ? `, ${sede.estado_provincia}` : ''}
                        </Text>
                      </View>
                      <View
                        style={[
                          styles.statusPill,
                          sede.activa ? styles.statusActive : styles.statusInactive,
                        ]}
                      >
                        <Text
                          style={[
                            styles.statusPillText,
                            sede.activa ? styles.statusActiveText : styles.statusInactiveText,
                          ]}
                        >
                          {sede.activa ? 'Activa' : 'Inactiva'}
                        </Text>
                      </View>
                    </View>

                    {sede.direccion ? (
                      <Text style={styles.cardDescription}>{sede.direccion}</Text>
                    ) : null}

                    {isAdmin && (
                      <View style={styles.cardActions}>
                        <TouchableOpacity
                          style={styles.actionChip}
                          onPress={() => abrirEditarSede(sede)}
                        >
                          <Ionicons name="create-outline" size={16} color={Colors.primary} />
                          <Text style={styles.actionChipText}>Editar</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          style={styles.actionChip}
                          onPress={() => toggleEstadoSede(sede)}
                        >
                          <Ionicons
                            name={sede.activa ? 'pause-circle-outline' : 'play-circle-outline'}
                            size={16}
                            color={Colors.secondaryLight}
                          />
                          <Text style={styles.actionChipTextWarn}>
                            {sede.activa ? 'Desactivar' : 'Activar'}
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

      {/* Modal Crear / Editar Depósito */}
      <Modal
        visible={depModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setDepModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}
        >
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editingDep ? 'Editar Depósito' : 'Nuevo Depósito'}
              </Text>
              <TouchableOpacity onPress={() => setDepModalVisible(false)}>
                <Ionicons name="close" size={24} color={Colors.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView keyboardShouldPersistTaps="handled">
              <Text style={styles.fieldLabel}>Sede / Ubicación *</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                style={styles.modalChipsRow}
              >
                {ubicacionesActivas.map((u) => (
                  <TouchableOpacity
                    key={u.id}
                    style={[styles.chip, depUbicacionId === u.id && styles.chipActive]}
                    onPress={() => setDepUbicacionId(u.id)}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        depUbicacionId === u.id && styles.chipTextActive,
                      ]}
                    >
                      {u.nombre}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              <Input
                label="Nombre del depósito *"
                placeholder="Ej: Depósito Central, Almacén Norte"
                value={depNombre}
                onChangeText={setDepNombre}
              />

              <Input
                label="Código (opcional)"
                placeholder="Ej: DEP-02"
                value={depCodigo}
                onChangeText={setDepCodigo}
                autoCapitalize="characters"
              />

              <Input
                label="Descripción (opcional)"
                placeholder="Uso o ubicación interna del depósito"
                value={depDescripcion}
                onChangeText={setDepDescripcion}
                multiline
                numberOfLines={2}
              />

              {depFormError ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>{depFormError}</Text>
                </View>
              ) : null}

              <Button
                title={editingDep ? 'Guardar cambios' : 'Crear depósito'}
                onPress={guardarDeposito}
                loading={savingDep}
              />
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal Crear / Editar Sede */}
      <Modal
        visible={sedeModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setSedeModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalBackdrop}
        >
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                {editingSede ? 'Editar Sede' : 'Nueva Sede'}
              </Text>
              <TouchableOpacity onPress={() => setSedeModalVisible(false)}>
                <Ionicons name="close" size={24} color={Colors.textMuted} />
              </TouchableOpacity>
            </View>

            <ScrollView keyboardShouldPersistTaps="handled">
              <Input
                label="Nombre de la sede *"
                placeholder="Ej: Sede Principal, Sucursal Este"
                value={sedeNombre}
                onChangeText={setSedeNombre}
              />

              <Input
                label="Dirección (opcional)"
                placeholder="Av. Principal, Edif. Centro, Local 2"
                value={sedeDireccion}
                onChangeText={setSedeDireccion}
                multiline
                numberOfLines={2}
              />

              <View style={styles.twoColRow}>
                <View style={styles.halfCol}>
                  <Input
                    label="Ciudad"
                    placeholder="Ej: Caracas"
                    value={sedeCiudad}
                    onChangeText={setSedeCiudad}
                  />
                </View>
                <View style={styles.halfCol}>
                  <Input
                    label="Estado / Prov."
                    placeholder="Ej: Miranda"
                    value={sedeEstado}
                    onChangeText={setSedeEstado}
                  />
                </View>
              </View>

              <Input
                label="Código postal (opcional)"
                placeholder="Ej: 1060"
                value={sedePostal}
                onChangeText={setSedePostal}
              />

              {sedeFormError ? (
                <View style={styles.errorBox}>
                  <Text style={styles.errorText}>{sedeFormError}</Text>
                </View>
              ) : null}

              <Button
                title={editingSede ? 'Guardar cambios' : 'Crear sede'}
                onPress={guardarSede}
                loading={savingSede}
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
  chip: {
    paddingHorizontal: 13,
    paddingVertical: 7,
    borderRadius: 18,
    backgroundColor: Colors.surfaceLight,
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
