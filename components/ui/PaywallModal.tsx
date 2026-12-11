import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { useAuth } from '@/context/AuthContext';
import { getPlanesActivos } from '@/services/suscripcionesService';
import { PlanComercial } from '@/types/database.types';
import Button from '@/components/ui/Button';
import { notifyMessage } from '@/components/ui/confirmAction';
import { Colors } from '@/constants/colors';

function formatFechaLocal(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString();
}

/**
 * Modal bloqueante al vencer el período de prueba o suscripción.
 * - Es una capa de UX: el bloqueo autoritativo vive en PostgreSQL/RPC.
 * - Conserva los datos y siempre permite verificar estado o cerrar sesión.
 */
export default function PaywallModal() {
  const { session, membershipStatus, suscripcion, refrescarSuscripcion, signOut } = useAuth();
  const [planes, setPlanes] = useState<PlanComercial[]>([]);
  const [loadingPlanes, setLoadingPlanes] = useState(false);
  const [checking, setChecking] = useState(false);

  const visible = Boolean(
    session && membershipStatus === 'active' && suscripcion?.vencida === true
  );

  useEffect(() => {
    if (!visible) return;
    let active = true;
    setLoadingPlanes(true);
    getPlanesActivos()
      .then((lista) => {
        if (active) setPlanes(lista.filter((p) => !p.es_trial));
      })
      .catch(() => {
        if (active) setPlanes([]);
      })
      .finally(() => {
        if (active) setLoadingPlanes(false);
      });

    return () => {
      active = false;
    };
  }, [visible]);

  if (!visible || !suscripcion) return null;

  const tituloPrincipal = suscripcion.es_trial
    ? 'Tu período de prueba terminó. Elige un plan para continuar.'
    : 'Tu suscripción no está activa. Elige o renueva un plan para continuar.';

  const handleSeleccionarPlan = (plan: PlanComercial) => {
    notifyMessage(
      `Plan ${plan.nombre}`,
      `La activación de pagos está en integración conforme a las políticas de Google Play Billing y facturación verificada. ` +
        `Una vez activado tu plan en servidor, pulsa "Verificar suscripción" para reanudar sin perder ningún dato.`
    );
  };

  const handleVerificar = async () => {
    setChecking(true);
    try {
      await refrescarSuscripcion();
    } finally {
      setChecking(false);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="fade"
      transparent={false}
      onRequestClose={() => {
        // Modal bloqueante: no cerrar accidentalmente; el usuario puede elegir plan o cerrar sesión.
      }}
    >
      <View style={styles.screen}>
        <ScrollView contentContainerStyle={styles.scroll}>
          <View style={styles.container}>
            <View style={styles.header}>
              <View style={styles.iconCircle}>
                <Ionicons name="lock-closed" size={32} color={Colors.secondaryLight} />
              </View>
              <Text style={styles.title}>{tituloPrincipal}</Text>
              <Text style={styles.safeNotice}>
                Todos los datos de tu empresa (productos, depósitos e historial) permanecen
                guardados y seguros.
              </Text>
            </View>

            {/* Resumen del estado actual */}
            <View style={styles.summaryCard}>
              <View style={styles.row}>
                <Text style={styles.label}>Plan actual:</Text>
                <Text style={styles.value}>{suscripcion.plan_nombre || 'Prueba Gratis'}</Text>
              </View>
              <View style={styles.row}>
                <Text style={styles.label}>Vencimiento:</Text>
                <Text style={styles.value}>{formatFechaLocal(suscripcion.vence_at)}</Text>
              </View>
              {suscripcion.uso && suscripcion.limites && (
                <>
                  <View style={styles.row}>
                    <Text style={styles.label}>Artículos guardados:</Text>
                    <Text style={styles.value}>
                      {suscripcion.uso.productos} / {suscripcion.limites.max_productos}
                    </Text>
                  </View>
                  <View style={styles.row}>
                    <Text style={styles.label}>Depósitos activos:</Text>
                    <Text style={styles.value}>
                      {suscripcion.uso.depositos} / {suscripcion.limites.max_depositos}
                    </Text>
                  </View>
                </>
              )}
            </View>

            <Text style={styles.sectionTitle}>Planes disponibles</Text>

            {loadingPlanes ? (
              <ActivityIndicator color={Colors.primary} style={styles.loader} />
            ) : (
              planes.map((plan) => (
                <View key={plan.codigo} style={styles.planCard}>
                  <View style={styles.planHeader}>
                    <Text style={styles.planName}>{plan.nombre}</Text>
                    <Text style={styles.planPrice}>
                      ${plan.precio_mensual.toFixed(0)}/{plan.moneda} mes
                    </Text>
                  </View>
                  {plan.descripcion ? (
                    <Text style={styles.planDesc}>{plan.descripcion}</Text>
                  ) : null}
                  <Text style={styles.planLimits}>
                    {plan.es_ilimitado_comercial
                      ? 'Artículos ilimitados* · Multi-depósito · IA texto y voz'
                      : `Hasta ${plan.max_productos.toLocaleString()} artículos · ${plan.max_depositos} depósitos · ${plan.max_usuarios} usuarios`}
                  </Text>
                  <Button
                    title={`Elegir ${plan.nombre}`}
                    onPress={() => handleSeleccionarPlan(plan)}
                    style={styles.planBtn}
                  />
                </View>
              ))
            )}

            <View style={styles.footerActions}>
              <Button
                title="Verificar suscripción"
                variant="outline"
                onPress={handleVerificar}
                loading={checking}
                style={styles.footerBtn}
              />
              <Button
                title="Cerrar Sesión"
                variant="danger"
                onPress={() => {
                  signOut();
                }}
              />
            </View>
          </View>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  scroll: {
    flexGrow: 1,
    padding: 20,
    paddingTop: 36,
    paddingBottom: 40,
  },
  container: {
    width: '100%',
    maxWidth: 520,
    alignSelf: 'center',
  },
  header: {
    alignItems: 'center',
    marginBottom: 20,
  },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: Colors.surfaceLight,
    borderWidth: 1,
    borderColor: Colors.secondary,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 14,
  },
  title: {
    color: Colors.text,
    fontSize: 20,
    fontWeight: 'bold',
    textAlign: 'center',
    lineHeight: 27,
  },
  safeNotice: {
    color: Colors.success,
    fontSize: 13,
    textAlign: 'center',
    marginTop: 8,
    lineHeight: 19,
  },
  summaryCard: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: 20,
    gap: 8,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  label: {
    color: Colors.textMuted,
    fontSize: 13,
  },
  value: {
    color: Colors.text,
    fontSize: 13,
    fontWeight: '700',
  },
  sectionTitle: {
    color: Colors.text,
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 12,
  },
  loader: {
    marginVertical: 20,
  },
  planCard: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: Colors.border,
    marginBottom: 12,
  },
  planHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 6,
  },
  planName: {
    color: Colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  planPrice: {
    color: Colors.primary,
    fontSize: 15,
    fontWeight: '800',
  },
  planDesc: {
    color: Colors.textSecondary,
    fontSize: 13,
    marginBottom: 6,
    lineHeight: 18,
  },
  planLimits: {
    color: Colors.textMuted,
    fontSize: 12,
    marginBottom: 12,
  },
  planBtn: {
    minHeight: 44,
  },
  footerActions: {
    marginTop: 12,
  },
  footerBtn: {
    marginBottom: 10,
  },
});
