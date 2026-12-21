import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Alert } from '../components/dialog';
import { openPrivacy } from '../privacy';
import { api } from '../api';
import { getApiUrl, setApiUrl, setToken } from '../config';
import { Button, ColorPicker, Field } from '../components/ui';
import { fonts, useTheme, type ThemeColors } from '../theme';
import { AVATAR_COLORS, type User } from '../types';

interface Props {
  onAuthenticated: (user: User, token: string) => void;
}

export function AuthScreen({ onAuthenticated }: Props) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [avatarColor, setAvatarColor] = useState(AVATAR_COLORS[0]);
  const [loading, setLoading] = useState(false);

  const [showServerConfig, setShowServerConfig] = useState(false);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrollToEnd = () => setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
  const [serverUrl, setServerUrl] = useState('');

  useEffect(() => {
    getApiUrl()
      .then((url) => {
        setServerUrl(url);
        if (!url) setShowServerConfig(true);
      })
      .catch(() => {});
  }, []);

  const handleSubmit = async () => {
    if (!email.trim() || !password) {
      Alert.alert('Champs manquants', 'Veuillez saisir votre email et mot de passe.');
      return;
    }
    if (mode === 'register' && (!name.trim() || password.length < 6)) {
      Alert.alert('Champs invalides', 'Saisissez un prénom et un mot de passe de 6+ caractères.');
      return;
    }

    if (!serverUrl.trim()) {
      setShowServerConfig(true);
      Alert.alert('Adresse du serveur', 'Indiquez l’adresse du serveur, en bas de l’écran.');
      return;
    }

    setLoading(true);
    try {
      // Une adresse trouvée automatiquement ne doit pas être figée.
      if (serverUrl !== (await getApiUrl())) await setApiUrl(serverUrl);
      const res =
        mode === 'login'
          ? await api.login({ email: email.trim(), password })
          : await api.register({
              name: name.trim(),
              email: email.trim(),
              password,
              avatarColor,
            });
      await setToken(res.token);
      onAuthenticated(res.user, res.token);
    } catch (err: any) {
      Alert.alert('Erreur', err.message || 'Connexion impossible. Vérifiez l’adresse du serveur.');
    } finally {
      setLoading(false);
    }
  };

  const handleSaveServerUrl = async () => {
    await setApiUrl(serverUrl);
    try {
      await api.health();
      Alert.alert('Serveur connecté', `Connexion réussie à ${serverUrl}`);
    } catch {
      Alert.alert('Serveur enregistré', `Adresse sauvegardée, mais injoignable pour le moment :\n${serverUrl}`);
    }
  };

  const isRegister = mode === 'register';

  return (
    <KeyboardAvoidingView
      style={styles.root}
      behavior="padding"
    >
      <ScrollView
        ref={scrollRef}
        contentContainerStyle={[styles.scroll, { paddingBottom: 24 + insets.bottom }]}
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.brand}>
          <Text style={styles.appName}>Oqilo</Text>
          <Text style={styles.tagline}>Les courses de la famille, sur la même liste.</Text>
        </View>

        <View style={styles.form}>
          <Text style={styles.title} accessibilityRole="header">
            {isRegister ? 'Créer un compte' : 'Se connecter'}
          </Text>

          {isRegister && (
            <Field
              label="Prénom"
              value={name}
              onChangeText={setName}
              autoCapitalize="words"
              autoComplete="given-name"
            />
          )}
          <Field
            label="Email"
            value={email}
            onChangeText={setEmail}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            keyboardType="email-address"
          />
          <Field
            label={isRegister ? 'Mot de passe (6 caractères minimum)' : 'Mot de passe'}
            value={password}
            onChangeText={setPassword}
            autoComplete={isRegister ? 'new-password' : 'current-password'}
            onSubmitEditing={handleSubmit}
            secureTextEntry
          />
          {isRegister && (
            <ColorPicker
              label="Votre couleur dans la famille"
              colors={AVATAR_COLORS}
              value={avatarColor}
              onChange={setAvatarColor}
            />
          )}

          <Button
            label={isRegister ? 'Créer mon compte' : 'Se connecter'}
            onPress={handleSubmit}
            loading={loading}
          />
          <Button
            variant="text"
            label={isRegister ? 'J’ai déjà un compte' : 'Créer un compte'}
            onPress={() => setMode(isRegister ? 'login' : 'register')}
          />
        </View>

        <View style={styles.server}>
          <Pressable
            style={styles.serverToggle}
            accessibilityRole="button"
            accessibilityState={{ expanded: showServerConfig }}
            onPress={() => {
              setShowServerConfig((v) => !v);
              scrollToEnd();
            }}
          >
            <Text style={styles.serverToggleText}>Adresse du serveur</Text>
            <Ionicons
              name={showServerConfig ? 'chevron-up' : 'chevron-down'}
              size={16}
              color={colors.textMuted}
            />
          </Pressable>
          {showServerConfig && (
            <View style={styles.serverRow}>
              <Field
                containerStyle={styles.flex}
                value={serverUrl}
                onFocus={scrollToEnd}
                onChangeText={setServerUrl}
                placeholder="http://192.168.1.42:8080"
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
              />
              <Button variant="secondary" label="Tester" onPress={handleSaveServerUrl} />
            </View>
          )}
          <Pressable accessibilityRole="link" onPress={openPrivacy} style={{ minHeight: 44, justifyContent: 'center', alignItems: 'center' }}>
            <Text style={{ fontSize: 14, color: colors.textMuted, textDecorationLine: 'underline' }}>
              Politique de confidentialité
            </Text>
          </Pressable>
        </View>
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    flex: { flex: 1 },
    scroll: { flexGrow: 1 },
    brand: {
      backgroundColor: colors.tag,
      paddingHorizontal: 24,
      paddingTop: 40,
      paddingBottom: 24,
    },
    appName: {
      fontFamily: fonts.display,
      fontSize: 96,
      lineHeight: 100,
      letterSpacing: -2,
      color: colors.onTag,
    },
    tagline: { marginTop: 14, fontSize: 17, lineHeight: 24, color: colors.onTag },
    form: { padding: 24, gap: 18, width: '100%', maxWidth: 520 },
    title: { fontFamily: fonts.display, fontSize: 32, color: colors.text },
    server: { marginTop: 'auto', paddingHorizontal: 24, width: '100%', maxWidth: 520 },
    serverToggle: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6 },
    serverToggleText: { fontSize: 14, color: colors.textMuted },
    serverRow: { flexDirection: 'row', gap: 10 },
  });
