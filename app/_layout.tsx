import React, { useEffect } from 'react';
import { Slot, useRouter, useSegments } from 'expo-router';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { ActivityIndicator, View, Text, StyleSheet } from 'react-native';
import OfflineBanner from '@/components/ui/OfflineBanner';
import TrialBanner from '@/components/ui/TrialBanner';
import PaywallModal from '@/components/ui/PaywallModal';
import Button from '@/components/ui/Button';
import { Colors } from '@/constants/colors';

function InitialLayout() {
  const { session, loading, membershipStatus, authError, refrescarEmpresa, signOut } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;

    const firstSegment = segments[0];
    const inAuthGroup = firstSegment === '(auth)';
    const inTabsGroup = firstSegment === '(tabs)';

    if (!session && !inAuthGroup) {
      router.replace('/(auth)/login');
    } else if (session && membershipStatus === 'active' && !inTabsGroup) {
      router.replace('/(tabs)');
    }
  }, [session, loading, membershipStatus, segments, router]);

  if (loading || (session && membershipStatus === 'loading')) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color={Colors.primary} />
      </View>
    );
  }

  // Bloqueo seguro: nunca mostrar pantallas protegidas si el usuario autenticado
  // no posee membresía activa validada en servidor
  if (session && membershipStatus !== 'active') {
    return (
      <View style={styles.blockedContainer}>
        <View style={styles.blockedCard}>
          <Text style={styles.blockedTitle}>Acceso restringido</Text>
          <Text style={styles.blockedMessage}>
            {authError ||
              'No se pudo validar tu membresía activa de empresa. Contacta al administrador o vuelve a intentarlo.'}
          </Text>
          <Button
            title="Reintentar validación"
            onPress={() => {
              refrescarEmpresa();
            }}
            style={styles.blockedBtn}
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
    );
  }

  return (
    <View style={styles.container}>
      <OfflineBanner />
      <TrialBanner />
      <PaywallModal />
      <Slot />
    </View>
  );
}

export default function RootLayout() {
  return (
    <AuthProvider>
      <InitialLayout />
    </AuthProvider>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  loadingContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: Colors.background,
  },
  blockedContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: Colors.background,
    padding: 24,
  },
  blockedCard: {
    width: '100%',
    maxWidth: 420,
    backgroundColor: Colors.surface,
    borderRadius: 20,
    padding: 24,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  blockedTitle: {
    color: Colors.text,
    fontSize: 20,
    fontWeight: 'bold',
    marginBottom: 10,
    textAlign: 'center',
  },
  blockedMessage: {
    color: Colors.textMuted,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    marginBottom: 20,
  },
  blockedBtn: {
    marginBottom: 12,
  },
});
