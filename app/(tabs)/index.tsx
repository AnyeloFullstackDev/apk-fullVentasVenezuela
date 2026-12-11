import React, { useCallback, useState } from 'react';
import {
  StyleSheet,
  View,
  Text,
  ScrollView,
  Image,
  RefreshControl,
  TouchableOpacity,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAuth } from '@/context/AuthContext';
import { getProductos } from '@/services/articulosService';
import { getCategorias } from '@/services/categoriasService';
import { getDepositos } from '@/services/depositosService';
import { obtenerResumenCola, sincronizarColaOffline } from '@/services/offlineQueue';
import Button from '@/components/ui/Button';
import { notifyMessage } from '@/components/ui/confirmAction';
import { Colors } from '@/constants/colors';

const LogoImage = require('@/assets/logos/logo.png');

export default function Index() {
  const { user, nombreEmpresa, empresaId, empresa, rol, suscripcion, refrescarSuscripcion } =
    useAuth();
  const router = useRouter();

  const [refreshing, setRefreshing] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [queueSummary, setQueueSummary] = useState({ pendientes: 0, conflictos: 0 });
  const [counts, setCounts] = useState({ productos: 0, categorias: 0, depositos: 0 });

  const cargarResumen = useCallback(
    async (isRefresh = false) => {
      if (!user?.id || !empresaId) {
        setQueueSummary({ pendientes: 0, conflictos: 0 });
        setCounts({ productos: 0, categorias: 0, depositos: 0 });
        return;
      }

      if (isRefresh) setRefreshing(true);
      try {
        const [resumenCola, prods, cats, deps] = await Promise.all([
          obtenerResumenCola(user.id, empresaId),
          getProductos(empresaId),
          getCategorias(empresaId, { soloActivas: true }),
          getDepositos(empresaId, { soloActivos: true }),
          refrescarSuscripcion(),
        ]);
        setQueueSummary(resumenCola);
        setCounts({
          productos: prods.filter((p) => p.activo).length,
          categorias: cats.length,
          depositos: deps.length,
        });
      } catch {
        // Mantener los últimos contadores conocidos si no hay conexión
        const resumenCola = await obtenerResumenCola(user.id, empresaId);
        setQueueSummary(resumenCola);
      } finally {
        setRefreshing(false);
      }
    },
    [user?.id, empresaId, refrescarSuscripcion]
  );

  useFocusEffect(
    useCallback(() => {
      cargarResumen();
    }, [cargarResumen])
  );

  const handleSincronizarManual = async () => {
    if (!user?.id || !empresaId) {
      notifyMessage('Sesión requerida', 'Inicia sesión con una empresa activa para sincronizar.');
      return;
    }

    setSyncing(true);
    try {
      const res = await sincronizarColaOffline(user.id, empresaId);
      await cargarResumen();

      if (res.sincronizados === 0 && res.conflictos === 0 && res.erroresRed === 0) {
        notifyMessage('Cola al día', 'No hay movimientos offline pendientes por sincronizar.');
      } else {
        notifyMessage(
          'Resultado de sincronización',
          `Sincronizados: ${res.sincronizados}\nConflictos rechazados: ${res.conflictos}\nErrores temporales de red: ${res.erroresRed}`
        );
      }
    } catch (e: unknown) {
      notifyMessage(
        'Aviso',
        e instanceof Error ? e.message : 'Error al sincronizar cola offline.'
      );
    } finally {
      setSyncing(false);
    }
  };

  return (
    <ScrollView
      contentContainerStyle={styles.container}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => cargarResumen(true)}
          tintColor={Colors.primary}
        />
      }
    >
      <View style={styles.headerCard}>
        <Image source={LogoImage} style={styles.logo} resizeMode="contain" />
        <Text style={styles.welcomeText}>Panel de Control</Text>
        <Text style={styles.companyTitle}>{nombreEmpresa || 'FullVentasVenezuela'}</Text>
        <View style={styles.badgesRow}>
          <View style={styles.planBadge}>
            <Text style={styles.planText}>Moneda: {empresa?.moneda_principal || 'USD'}</Text>
          </View>
          <View style={styles.roleBadge}>
            <Text style={styles.roleText}>{rol === 'admin' ? 'Admin' : 'Operador'}</Text>
          </View>
        </View>
        {suscripcion && (
          <TouchableOpacity
            style={styles.subChip}
            onPress={() => router.push('/(tabs)/planes')}
          >
            <Text style={styles.subChipText}>
              {suscripcion.plan_nombre || 'Prueba Gratis'} ·{' '}
              {suscripcion.vencida
                ? 'Vencida'
                : `${suscripcion.dias_restantes} día(s) restantes`}
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Resumen operativo */}
      <View style={styles.statsGrid}>
        <TouchableOpacity
          style={styles.statCard}
          onPress={() => router.push('/(tabs)/productos')}
        >
          <Ionicons name="cube-outline" size={22} color={Colors.primary} />
          <Text style={styles.statNumber}>{counts.productos}</Text>
          <Text style={styles.statLabel}>Productos</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.statCard}
          onPress={() => router.push('/(tabs)/productos')}
        >
          <Ionicons name="pricetags-outline" size={22} color={Colors.secondaryLight} />
          <Text style={styles.statNumber}>{counts.categorias}</Text>
          <Text style={styles.statLabel}>Categorías</Text>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.statCard}
          onPress={() => router.push('/(tabs)/depositos')}
        >
          <Ionicons name="business-outline" size={22} color={Colors.success} />
          <Text style={styles.statNumber}>{counts.depositos}</Text>
          <Text style={styles.statLabel}>Depósitos</Text>
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        style={styles.statusCard}
        activeOpacity={0.85}
        onPress={() => router.push('/(tabs)/movimientos')}
      >
        <Text style={styles.statusTitle}>Estado de cola offline (cuenta actual)</Text>
        <View style={styles.statusRow}>
          <Text style={styles.statusLabel}>Pendientes por sincronizar:</Text>
          <Text style={styles.statusValue}>{queueSummary.pendientes}</Text>
        </View>
        <View style={styles.statusRow}>
          <Text style={styles.statusLabel}>Conflictos rechazados:</Text>
          <Text
            style={[
              styles.statusValue,
              queueSummary.conflictos > 0 && styles.statusValueDanger,
            ]}
          >
            {queueSummary.conflictos}
          </Text>
        </View>
      </TouchableOpacity>

      <View style={styles.actionsContainer}>
        <Button
          title="Registrar / Ver Movimientos"
          onPress={() => router.push('/(tabs)/movimientos')}
          style={styles.actionBtn}
        />
        <Button
          title="Gestionar Productos y Categorías"
          variant="outline"
          onPress={() => router.push('/(tabs)/productos')}
          style={styles.actionBtn}
        />
        <Button
          title="Gestionar Depósitos y Sedes"
          variant="outline"
          onPress={() => router.push('/(tabs)/depositos')}
          style={styles.actionBtn}
        />
        <Button
          title="Sincronizar cola offline"
          variant="secondary"
          onPress={handleSincronizarManual}
          loading={syncing}
          style={styles.actionBtn}
        />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flexGrow: 1,
    backgroundColor: Colors.background,
    alignItems: 'center',
    padding: 20,
    paddingBottom: 32,
  },
  headerCard: {
    width: '100%',
    maxWidth: 460,
    backgroundColor: Colors.surface,
    borderRadius: 20,
    padding: 24,
    marginBottom: 16,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: Colors.border,
  },
  logo: {
    width: 80,
    height: 80,
    marginBottom: 12,
  },
  welcomeText: {
    color: Colors.textMuted,
    fontSize: 14,
  },
  companyTitle: {
    color: Colors.primary,
    fontSize: 22,
    fontWeight: 'bold',
    marginVertical: 4,
    textAlign: 'center',
  },
  badgesRow: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 8,
  },
  planBadge: {
    backgroundColor: Colors.surfaceLight,
    borderWidth: 1,
    borderColor: Colors.secondary,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
  },
  planText: {
    color: Colors.secondaryLight,
    fontSize: 13,
    fontWeight: '700',
  },
  roleBadge: {
    backgroundColor: Colors.surfaceLight,
    borderWidth: 1,
    borderColor: Colors.primary,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 12,
  },
  roleText: {
    color: Colors.primary,
    fontSize: 13,
    fontWeight: '700',
  },
  subChip: {
    marginTop: 10,
    backgroundColor: Colors.background,
    borderWidth: 1,
    borderColor: Colors.border,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: 10,
  },
  subChipText: {
    color: Colors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
  },
  statsGrid: {
    flexDirection: 'row',
    gap: 10,
    width: '100%',
    maxWidth: 460,
    marginBottom: 16,
  },
  statCard: {
    flex: 1,
    backgroundColor: Colors.surface,
    borderRadius: 16,
    paddingVertical: 14,
    paddingHorizontal: 10,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: Colors.border,
  },
  statNumber: {
    color: Colors.text,
    fontSize: 22,
    fontWeight: 'bold',
    marginTop: 6,
  },
  statLabel: {
    color: Colors.textMuted,
    fontSize: 12,
    marginTop: 2,
  },
  statusCard: {
    width: '100%',
    maxWidth: 460,
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 18,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  statusTitle: {
    color: Colors.text,
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 12,
  },
  statusRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  statusLabel: {
    color: Colors.textMuted,
    fontSize: 14,
  },
  statusValue: {
    color: Colors.text,
    fontSize: 14,
    fontWeight: '700',
  },
  statusValueDanger: {
    color: Colors.danger,
  },
  actionsContainer: {
    width: '100%',
    maxWidth: 460,
    marginTop: 4,
  },
  actionBtn: {
    marginBottom: 10,
  },
});
