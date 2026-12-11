import React, { useCallback, useState } from 'react';
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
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

export default function PlanesScreen() {
  const { suscripcion, refrescarSuscripcion } = useAuth();
  const [planes, setPlanes] = useState<PlanComercial[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const cargar = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      try {
        const [, lista] = await Promise.all([refrescarSuscripcion(), getPlanesActivos()]);
        setPlanes(lista);
      } catch {
        setPlanes([]);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [refrescarSuscripcion]
  );

  useFocusEffect(
    useCallback(() => {
      cargar();
    }, [cargar])
  );

  const renderBarraUso = (label: string, usado: number, maximo: number, ilimitado?: boolean) => {
    const ratio = maximo > 0 ? Math.min(1, usado / maximo) : 0;
    const cercaLimite = ratio >= 0.85;
    return (
      <View style={styles.usageItem}>
        <View style={styles.usageHeader}>
          <Text style={styles.usageLabel}>{label}</Text>
          <Text style={[styles.usageValue, cercaLimite && styles.usageWarn]}>
            {ilimitado ? `${usado} (Capacidad ampliada)` : `${usado} / ${maximo}`}
          </Text>
        </View>
        {!ilimitado && (
          <View style={styles.progressTrack}>
            <View
              style={[
                styles.progressFill,
                { width: `${Math.round(ratio * 100)}%` },
                cercaLimite && styles.progressWarn,
              ]}
            />
          </View>
        )}
      </View>
    );
  };

  return (
    <ScrollView
      style={styles.screen}
      contentContainerStyle={styles.scroll}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={() => cargar(true)}
          tintColor={Colors.primary}
        />
      }
    >
      <View style={styles.container}>
        {/* Estado actual */}
        <View style={styles.card}>
          <Text style={styles.cardHeading}>Tu suscripción actual</Text>
          {suscripcion ? (
            <>
              <View style={styles.row}>
                <Text style={styles.label}>Plan:</Text>
                <Text style={styles.valuePrimary}>{suscripcion.plan_nombre || 'Prueba Gratis'}</Text>
              </View>
              <View style={styles.row}>
                <Text style={styles.label}>Estado:</Text>
                <Text style={styles.value}>{suscripcion.estado_efectivo.toUpperCase()}</Text>
              </View>
              <View style={styles.row}>
                <Text style={styles.label}>Días restantes:</Text>
                <Text style={styles.value}>{suscripcion.dias_restantes} día(s)</Text>
              </View>
              <View style={styles.row}>
                <Text style={styles.label}>Vence el:</Text>
                <Text style={styles.value}>{formatFechaLocal(suscripcion.vence_at)}</Text>
              </View>

              {suscripcion.uso && suscripcion.limites && (
                <View style={styles.usageSection}>
                  {renderBarraUso(
                    'Artículos',
                    suscripcion.uso.productos,
                    suscripcion.limites.max_productos,
                    suscripcion.es_ilimitado_comercial
                  )}
                  {renderBarraUso(
                    'Depósitos activos',
                    suscripcion.uso.depositos,
                    suscripcion.limites.max_depositos,
                    suscripcion.es_ilimitado_comercial
                  )}
                  {renderBarraUso(
                    'Usuarios activos',
                    suscripcion.uso.usuarios,
                    suscripcion.limites.max_usuarios,
                    suscripcion.es_ilimitado_comercial
                  )}
                </View>
              )}
            </>
          ) : (
            <Text style={styles.muted}>
              No se pudo obtener el estado de suscripción desde el servidor.
            </Text>
          )}
        </View>

        <Text style={styles.sectionTitle}>Catálogo de planes</Text>

        {loading ? (
          <ActivityIndicator color={Colors.primary} style={styles.loader} />
        ) : (
          planes.map((plan) => {
            const esActual = suscripcion?.plan_codigo === plan.codigo;
            return (
              <View
                key={plan.codigo}
                style={[styles.card, esActual && styles.cardActivePlan]}
              >
                <View style={styles.planHeader}>
                  <Text style={styles.planName}>{plan.nombre}</Text>
                  <Text style={styles.planPrice}>
                    {plan.precio_mensual === 0
                      ? 'Gratis'
                      : `$${plan.precio_mensual.toFixed(0)}/${plan.moneda} mes`}
                  </Text>
                </View>

                {plan.precio_anual ? (
                  <Text style={styles.annualText}>
                    Plan anual: ${plan.precio_anual.toFixed(0)} {plan.moneda}/año
                  </Text>
                ) : null}

                {plan.descripcion ? (
                  <Text style={styles.planDesc}>{plan.descripcion}</Text>
                ) : null}

                <Text style={styles.planMeta}>
                  {plan.es_ilimitado_comercial
                    ? 'Artículos, depósitos y usuarios con capacidad ampliada*.'
                    : `Hasta ${plan.max_productos.toLocaleString()} artículos · ${plan.max_depositos} depósito(s) · ${plan.max_usuarios} usuario(s)`}
                </Text>
                <Text style={styles.planMeta}>
                  IA: {plan.permite_ia_voz ? 'Texto + Voz' : plan.permite_ia_texto ? 'Texto' : 'No incluida'}
                  {plan.cuota_ia_mensual > 0 ? ` (${plan.cuota_ia_mensual}/mes)` : ''}
                </Text>

                {esActual ? (
                  <View style={styles.currentBadge}>
                    <Text style={styles.currentBadgeText}>Plan actual</Text>
                  </View>
                ) : !plan.es_trial ? (
                  <Button
                    title={`Solicitar ${plan.nombre}`}
                    variant="outline"
                    onPress={() =>
                      notifyMessage(
                        'Pasarela de pago en preparación',
                        'El cambio de plan se habilitará mediante verificación oficial de pago (Google Play Billing en Android y pasarela verificada en Web).'
                      )
                    }
                    style={styles.planBtn}
                  />
                ) : null}
              </View>
            );
          })
        )}

        <Text style={styles.footnote}>
          * Los precios mostrados provienen de la configuración del servidor y están sujetos a
          política comercial vigente. Al vencer o bajar de plan tus datos nunca se eliminan.
        </Text>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  scroll: {
    padding: 16,
    paddingBottom: 36,
  },
  container: {
    width: '100%',
    maxWidth: 600,
    alignSelf: 'center',
  },
  card: {
    backgroundColor: Colors.surface,
    borderRadius: 16,
    padding: 18,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  cardActivePlan: {
    borderColor: Colors.primary,
  },
  cardHeading: {
    color: Colors.text,
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 12,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginBottom: 8,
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
  valuePrimary: {
    color: Colors.primary,
    fontSize: 14,
    fontWeight: '800',
  },
  muted: {
    color: Colors.textMuted,
    fontSize: 13,
  },
  usageSection: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: Colors.border,
    gap: 10,
  },
  usageItem: {
    gap: 5,
  },
  usageHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  usageLabel: {
    color: Colors.textSecondary,
    fontSize: 12,
  },
  usageValue: {
    color: Colors.text,
    fontSize: 12,
    fontWeight: '700',
  },
  usageWarn: {
    color: Colors.secondaryLight,
  },
  progressTrack: {
    height: 7,
    borderRadius: 4,
    backgroundColor: Colors.surfaceLight,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: Colors.primary,
    borderRadius: 4,
  },
  progressWarn: {
    backgroundColor: Colors.secondary,
  },
  sectionTitle: {
    color: Colors.text,
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 10,
    marginTop: 4,
  },
  loader: {
    marginVertical: 20,
  },
  planHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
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
  annualText: {
    color: Colors.secondaryLight,
    fontSize: 12,
    marginBottom: 6,
  },
  planDesc: {
    color: Colors.textSecondary,
    fontSize: 13,
    marginBottom: 6,
    lineHeight: 18,
  },
  planMeta: {
    color: Colors.textMuted,
    fontSize: 12,
    marginBottom: 4,
  },
  currentBadge: {
    marginTop: 10,
    alignSelf: 'flex-start',
    backgroundColor: Colors.surfaceLight,
    borderWidth: 1,
    borderColor: Colors.primary,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 8,
  },
  currentBadgeText: {
    color: Colors.primary,
    fontSize: 12,
    fontWeight: '700',
  },
  planBtn: {
    marginTop: 10,
    minHeight: 44,
  },
  footnote: {
    color: Colors.textMuted,
    fontSize: 11,
    textAlign: 'center',
    lineHeight: 16,
    marginTop: 4,
  },
});
