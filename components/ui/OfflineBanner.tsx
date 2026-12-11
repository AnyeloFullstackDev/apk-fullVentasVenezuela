import React, { useEffect, useState } from 'react';
import { View, Text, StyleSheet } from 'react-native';
import NetInfo from '@react-native-community/netinfo';
import { useAuth } from '@/context/AuthContext';
import { obtenerResumenCola, sincronizarColaOffline } from '@/services/offlineQueue';
import { Colors } from '@/constants/colors';

export default function OfflineBanner() {
  const { user, empresaId, membershipStatus } = useAuth();
  const [isOffline, setIsOffline] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [conflictos, setConflictos] = useState(0);

  const canSync = Boolean(user?.id && empresaId && membershipStatus === 'active');

  useEffect(() => {
    if (!canSync || !user?.id || !empresaId) {
      setConflictos(0);
      setSyncing(false);
      return;
    }

    let active = true;

    obtenerResumenCola(user.id, empresaId).then((res) => {
      if (active) setConflictos(res.conflictos);
    });

    const unsubscribe = NetInfo.addEventListener((state) => {
      const offline = !state.isConnected || state.isInternetReachable === false;
      if (!active) return;
      setIsOffline(offline);

      if (!offline) {
        setSyncing(true);
        sincronizarColaOffline(user.id, empresaId)
          .then((res) => {
            if (active) setConflictos(res.conflictos);
          })
          .finally(() => {
            if (active) setSyncing(false);
          });
      }
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [canSync, user?.id, empresaId]);

  if (!isOffline && !syncing && conflictos === 0) return null;

  const isConflictOnly = !isOffline && !syncing && conflictos > 0;

  return (
    <View
      style={[
        styles.banner,
        syncing && styles.syncingBanner,
        isConflictOnly && styles.conflictBanner,
      ]}
    >
      <Text style={[styles.text, isConflictOnly && styles.conflictText]}>
        {syncing
          ? 'Sincronizando movimientos pendientes con el servidor...'
          : isOffline
            ? 'Modo sin conexión: los movimientos se guardarán de forma local para tu cuenta.'
            : `Hay ${conflictos} movimiento(s) offline en conflicto rechazados por el servidor.`}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  banner: {
    backgroundColor: Colors.secondary,
    paddingVertical: 8,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    width: '100%',
  },
  syncingBanner: {
    backgroundColor: Colors.primary,
  },
  conflictBanner: {
    backgroundColor: Colors.danger,
  },
  text: {
    color: '#070C1A',
    fontSize: 12,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  conflictText: {
    color: '#FFFFFF',
  },
});
