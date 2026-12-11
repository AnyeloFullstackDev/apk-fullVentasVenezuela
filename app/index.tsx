import React from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { Colors } from '@/constants/colors';

/**
 * Ruta raíz neutra: la redirección real hacia `/(auth)/login` o `/(tabs)`
 * la gestiona `InitialLayout` en `app/_layout.tsx` tras validar sesión y membresía.
 */
export default function Index() {
  return (
    <View style={styles.container}>
      <ActivityIndicator size="large" color={Colors.primary} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
