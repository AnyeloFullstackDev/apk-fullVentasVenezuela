import React, { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Alert,
  TouchableOpacity,
  ActivityIndicator,
  Image,
} from 'react-native';
import { useRouter, Link } from 'expo-router';
import { useAuth } from '@/context/AuthContext';
import { getMonedasActivas, MONEDAS_FALLBACK } from '@/services/monedasService';
import { Moneda } from '@/types/database.types';
import Input from '@/components/ui/Input';
import Button from '@/components/ui/Button';
import { Colors } from '@/constants/colors';

const LogoImage = require('@/assets/logos/logo.png');

export default function RegisterOwnerScreen() {
  const { signUp, loading } = useAuth();
  const router = useRouter();

  // Monedas dinámicas desde la BD
  const [monedas, setMonedas] = useState<Moneda[]>(MONEDAS_FALLBACK);
  const [cargandoMonedas, setCargandoMonedas] = useState(true);

  // Datos de la Empresa
  const [nombreEmpresa, setNombreEmpresa] = useState('');
  const [identificacionFiscal, setIdentificacionFiscal] = useState('');
  const [telefono, setTelefono] = useState('');
  const [direccion, setDireccion] = useState('');
  const [monedaPrincipal, setMonedaPrincipal] = useState('USD');

  // Datos del Usuario Owner / Administrador
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  // Estados de validación
  const [errorMsg, setErrorMsg] = useState('');

  useEffect(() => {
    async function cargarMonedas() {
      try {
        const lista = await getMonedasActivas();
        setMonedas(lista);
        if (lista.length > 0 && !lista.some((m) => m.codigo === monedaPrincipal)) {
          setMonedaPrincipal(lista[0].codigo);
        }
      } catch (err) {
        console.error('Error cargando lista de monedas:', err);
      } finally {
        setCargandoMonedas(false);
      }
    }
    cargarMonedas();
  }, []);

  const handleRegister = async () => {
    if (!nombreEmpresa.trim()) {
      setErrorMsg('El nombre de la empresa es obligatorio.');
      return;
    }

    if (!email.trim()) {
      setErrorMsg('El correo del administrador es obligatorio.');
      return;
    }

    const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
    if (!emailRegex.test(email.trim())) {
      setErrorMsg('Por favor ingresa un correo electrónico válido.');
      return;
    }

    if (!password) {
      setErrorMsg('Debes ingresar una contraseña.');
      return;
    }

    if (password.length < 6) {
      setErrorMsg('La contraseña debe tener al menos 6 caracteres.');
      return;
    }

    if (password !== confirmPassword) {
      setErrorMsg('Las contraseñas no coinciden.');
      return;
    }

    setErrorMsg('');

    const { error, successMessage } = await signUp({
      nombreEmpresa: nombreEmpresa.trim(),
      identificacionFiscal: identificacionFiscal.trim() || undefined,
      telefono: telefono.trim() || undefined,
      direccion: direccion.trim() || undefined,
      monedaPrincipal,
      email: email.trim(),
      password,
    });

    if (error) {
      setErrorMsg(error.message || 'Error al registrar empresa y propietario.');
    } else if (successMessage) {
      Alert.alert('Verifica tu correo', successMessage, [
        {
          text: 'Ir a Iniciar Sesión',
          onPress: () => router.replace('/(auth)/login'),
        },
      ]);
    } else {
      Alert.alert(
        '¡Registro Exitoso!',
        'Tu empresa y cuenta de Administrador (Owner) han sido creadas exitosamente.',
        [
          {
            text: 'Comenzar',
            onPress: () => router.replace('/(tabs)'),
          },
        ]
      );
    }
  };

  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      style={styles.container}
    >
      <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Image source={LogoImage} style={styles.logo} resizeMode="contain" />
          <Text style={styles.brandTitle}>FullVentasVenezuela</Text>
          <Text style={styles.title}>Registrar Empresa & Owner</Text>
          <Text style={styles.subtitle}>
            Crea tu espacio de trabajo y asume el rol de Administrador principal
          </Text>
        </View>

        <View style={styles.formCard}>
          {/* SECCIÓN 1: DATOS DE LA EMPRESA */}
          <View style={styles.sectionHeader}>
            <Text style={styles.sectionBadge}>1</Text>
            <Text style={styles.sectionTitle}>Datos de tu Empresa</Text>
          </View>

          <Input
            label="Nombre de la Empresa *"
            placeholder="Ej: Distribuidora Central C.A."
            value={nombreEmpresa}
            onChangeText={setNombreEmpresa}
          />

          <Input
            label="Identificación Fiscal (RIF / RFC / RUT / CIF)"
            placeholder="Ej: J-12345678-9"
            value={identificacionFiscal}
            onChangeText={setIdentificacionFiscal}
            autoCapitalize="characters"
          />

          <Input
            label="Teléfono de Contacto"
            placeholder="Ej: +58 412 1234567"
            value={telefono}
            onChangeText={setTelefono}
            keyboardType="phone-pad"
          />

          <Input
            label="Dirección Comercial"
            placeholder="Ej: Av. Principal, Edificio Central, Local 1"
            value={direccion}
            onChangeText={setDireccion}
            multiline
            numberOfLines={2}
          />

          {/* Selector Dinámico de Moneda Principal desde la BD */}
          <View style={styles.currencySection}>
            <View style={styles.currencyHeader}>
              <Text style={styles.currencyLabel}>Moneda Principal de la Empresa:</Text>
              {cargandoMonedas && <ActivityIndicator size="small" color={Colors.primary} />}
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} style={styles.currencyList}>
              {monedas.map((m) => (
                <TouchableOpacity
                  key={m.codigo}
                  style={[
                    styles.currencyChip,
                    monedaPrincipal === m.codigo && styles.currencyChipActive,
                  ]}
                  onPress={() => setMonedaPrincipal(m.codigo)}
                >
                  <Text
                    style={[
                      styles.currencyChipText,
                      monedaPrincipal === m.codigo && styles.currencyChipTextActive,
                    ]}
                  >
                    {m.codigo} ({m.simbolo})
                  </Text>
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>

          {/* SECCIÓN 2: CUENTA DEL ADMINISTRADOR */}
          <View style={[styles.sectionHeader, { marginTop: 24 }]}>
            <Text style={styles.sectionBadge}>2</Text>
            <Text style={styles.sectionTitle}>Cuenta del Dueño / Admin</Text>
          </View>

          <Input
            label="Correo Electrónico (Owner) *"
            placeholder="owner@tuempresa.com"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            keyboardType="email-address"
          />

          <Input
            label="Contraseña *"
            placeholder="Mínimo 6 caracteres"
            value={password}
            onChangeText={setPassword}
            secureTextEntry
          />

          <Input
            label="Confirmar Contraseña *"
            placeholder="Repite tu contraseña"
            value={confirmPassword}
            onChangeText={setConfirmPassword}
            secureTextEntry
          />

          {errorMsg ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorIcon}>⚠️</Text>
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          <Button
            title="Crear Empresa y Registrarme"
            onPress={handleRegister}
            loading={loading}
            style={styles.registerBtn}
          />

          <View style={styles.footer}>
            <Text style={styles.footerText}>¿Ya tienes una cuenta? </Text>
            <Link href="/(auth)/login" style={styles.link}>
              Iniciar Sesión
            </Link>
          </View>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: Colors.background,
  },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: 20,
    paddingTop: 36,
    paddingBottom: 40,
  },
  header: {
    alignItems: 'center',
    marginBottom: 24,
  },
  logo: {
    width: 90,
    height: 90,
    marginBottom: 10,
  },
  brandTitle: {
    color: Colors.primary,
    fontSize: 20,
    fontWeight: '800',
    letterSpacing: 0.5,
    marginBottom: 4,
  },
  title: {
    color: Colors.text,
    fontSize: 22,
    fontWeight: 'bold',
    textAlign: 'center',
  },
  subtitle: {
    color: Colors.textMuted,
    fontSize: 14,
    marginTop: 6,
    textAlign: 'center',
    maxWidth: 320,
    lineHeight: 20,
  },
  formCard: {
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
    backgroundColor: Colors.surface,
    borderRadius: 20,
    padding: 22,
    borderWidth: 1,
    borderColor: Colors.border,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 16,
  },
  sectionBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: Colors.secondary,
    color: Colors.secondaryTextOn,
    fontSize: 13,
    fontWeight: 'bold',
    textAlign: 'center',
    lineHeight: 24,
    marginRight: 8,
  },
  sectionTitle: {
    color: Colors.text,
    fontSize: 16,
    fontWeight: '700',
  },
  currencySection: {
    marginBottom: 16,
  },
  currencyHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  currencyLabel: {
    color: Colors.textSecondary,
    fontSize: 14,
    fontWeight: '600',
  },
  currencyList: {
    flexDirection: 'row',
  },
  currencyChip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    backgroundColor: Colors.surfaceLight,
    borderWidth: 1,
    borderColor: Colors.border,
    marginRight: 8,
  },
  currencyChipActive: {
    backgroundColor: Colors.primary,
    borderColor: Colors.primary,
  },
  currencyChipText: {
    color: Colors.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  currencyChipTextActive: {
    color: Colors.primaryTextOn,
    fontWeight: 'bold',
  },
  errorBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(255, 59, 48, 0.15)',
    borderWidth: 1,
    borderColor: Colors.danger,
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
  },
  errorIcon: {
    fontSize: 16,
    marginRight: 8,
  },
  errorText: {
    color: '#ff6b6b',
    fontSize: 13,
    flex: 1,
  },
  registerBtn: {
    marginTop: 8,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'center',
    marginTop: 20,
  },
  footerText: {
    color: Colors.textMuted,
    fontSize: 14,
  },
  link: {
    color: Colors.primary,
    fontSize: 14,
    fontWeight: 'bold',
  },
});
