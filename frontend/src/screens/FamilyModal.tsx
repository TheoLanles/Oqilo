import React, { useEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import QRCode from 'react-native-qrcode-svg';
import { Alert } from '../components/dialog';
import { openPrivacy } from '../privacy';
import { api } from '../api';
import { Avatar } from '../components/Avatar';
import { QrScannerModal } from '../components/QrScannerModal';
import { Button, ColorPicker, Field, IconButton } from '../components/ui';
import { fonts, useTheme, type ThemeColors } from '../theme';
import { AVATAR_COLORS, type Family, type FamilyMember, type User } from '../types';

interface Props {
  visible: boolean;
  onClose: () => void;
  user: User;
  families: Family[];
  activeFamily: Family | null;
  onSelectFamily: (family: Family) => void;
  onFamiliesChanged: (selectFamily?: Family) => Promise<void>;
  onUserUpdated: (user: User) => void;
  onLogout: () => void;
  onAccountDeleted: () => void;
  mandatory?: boolean;
}

export function FamilyModal({
  visible,
  onClose,
  user,
  families,
  activeFamily,
  onSelectFamily,
  onFamiliesChanged,
  onUserUpdated,
  onLogout,
  onAccountDeleted,
  mandatory,
}: Props) {
  const insets = useSafeAreaInsets();
  const { colors } = useTheme();
  const styles = useMemo(() => createStyles(colors), [colors]);

  const [newFamilyName, setNewFamilyName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [members, setMembers] = useState<FamilyMember[]>([]);
  const [loading, setLoading] = useState(false);
  const [showQr, setShowQr] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);

  // Profile editing
  const [editingProfile, setEditingProfile] = useState(false);
  const [profileName, setProfileName] = useState(user.name);
  const [profileColor, setProfileColor] = useState(user.avatarColor);
  const [showPasswordForm, setShowPasswordForm] = useState(false);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  useEffect(() => {
    setProfileName(user.name);
    setProfileColor(user.avatarColor);
  }, [user.name, user.avatarColor, visible]);

  useEffect(() => {
    if (visible && activeFamily) {
      api
        .listFamilyMembers(activeFamily.id)
        .then(setMembers)
        .catch(() => setMembers([]));
    }
  }, [visible, activeFamily?.id, activeFamily?.inviteCode]);

  const handleSaveProfile = async () => {
    if (!profileName.trim()) {
      Alert.alert('Prénom requis', 'Saisissez votre prénom.');
      return;
    }
    setLoading(true);
    try {
      const updated = await api.updateMe({
        name: profileName.trim(),
        avatarColor: profileColor,
      });
      onUserUpdated(updated);
      setEditingProfile(false);
      if (activeFamily) {
        api.listFamilyMembers(activeFamily.id).then(setMembers).catch(() => {});
      }
    } catch (err: any) {
      Alert.alert('Erreur', err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleChangePassword = async () => {
    if (!currentPassword || newPassword.length < 6) {
      Alert.alert('Champs invalides', 'Mot de passe actuel et nouveau mot de passe (6+ caractères) requis.');
      return;
    }
    setLoading(true);
    try {
      await api.changePassword({ currentPassword, newPassword });
      setCurrentPassword('');
      setNewPassword('');
      setShowPasswordForm(false);
      Alert.alert('Mot de passe mis à jour');
    } catch (err: any) {
      Alert.alert('Erreur', err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      'Supprimer le compte',
      'Votre compte et vos accès seront supprimés de manière définitive.',
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Supprimer',
          style: 'destructive',
          onPress: async () => {
            setLoading(true);
            try {
              await api.deleteMe();
              onAccountDeleted();
            } catch (err: any) {
              Alert.alert('Erreur', err.message);
            } finally {
              setLoading(false);
            }
          },
        },
      ],
    );
  };

  const handleCreate = async () => {
    if (!newFamilyName.trim()) {
      Alert.alert('Nom requis', 'Saisissez un nom pour votre famille.');
      return;
    }
    setLoading(true);
    try {
      const created = await api.createFamily(newFamilyName.trim());
      setNewFamilyName('');
      await onFamiliesChanged(created);
      if (!mandatory) onClose();
    } catch (err: any) {
      Alert.alert('Erreur', err.message);
    } finally {
      setLoading(false);
    }
  };

  const joinWithCode = async (rawCode: string) => {
    const code = rawCode.trim().toUpperCase();
    if (!code) {
      Alert.alert('Code requis', 'Saisissez le code d’invitation.');
      return;
    }
    setLoading(true);
    try {
      const joined = await api.joinFamily(code);
      setInviteCode('');
      await onFamiliesChanged(joined);
      if (!mandatory) onClose();
    } catch (err: any) {
      Alert.alert('Erreur', err.message);
    } finally {
      setLoading(false);
    }
  };

  const handleJoin = () => joinWithCode(inviteCode);

  const handleQrScanned = async (code: string) => {
    setScannerOpen(false);
    await joinWithCode(code);
  };

  const handleRegenerateCode = () => {
    if (!activeFamily) return;
    Alert.alert(
      'Régénérer le code',
      'L’ancien code d’invitation ne fonctionnera plus.',
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Régénérer',
          onPress: async () => {
            try {
              await api.regenerateInviteCode(activeFamily.id);
              await onFamiliesChanged(activeFamily);
            } catch (err: any) {
              Alert.alert('Erreur', err.message);
            }
          },
        },
      ],
    );
  };

  const handleRemoveMember = (member: FamilyMember) => {
    if (!activeFamily) return;
    Alert.alert(
      'Retirer le membre',
      `Retirer ${member.name} de ${activeFamily.name} ?`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Retirer',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.removeFamilyMember(activeFamily.id, member.id);
              const updated = await api.listFamilyMembers(activeFamily.id);
              setMembers(updated);
              await onFamiliesChanged(activeFamily);
            } catch (err: any) {
              Alert.alert('Erreur', err.message);
            }
          },
        },
      ],
    );
  };

  const handleLeaveFamily = () => {
    if (!activeFamily) return;
    Alert.alert(
      'Quitter la famille',
      `Quitter ${activeFamily.name} ?`,
      [
        { text: 'Annuler', style: 'cancel' },
        {
          text: 'Quitter',
          style: 'destructive',
          onPress: async () => {
            try {
              await api.leaveFamily(activeFamily.id);
              await onFamiliesChanged();
              if (!mandatory) onClose();
            } catch (err: any) {
              Alert.alert('Erreur', err.message);
            }
          },
        },
      ],
    );
  };

  const handleShareCode = async (family: Family) => {
    try {
      await Share.share({
        message: `Rejoins la famille ${family.name} sur Oqilo avec le code : ${family.inviteCode}`,
      });
    } catch {
      // ignore
    }
  };

  const isAdmin = activeFamily?.role === 'admin';

  const account = (
    <View style={styles.section}>
      <View style={styles.person}>
        <Avatar name={user.name} color={user.avatarColor} avatarUrl={user.avatarUrl} size={44} />
        <View style={styles.flex}>
          <Text style={styles.personName}>{user.name}</Text>
          <Text style={styles.personDetail}>{user.email}</Text>
        </View>
        <Button
          variant="text"
          label={editingProfile ? 'Fermer' : 'Modifier'}
          onPress={() => setEditingProfile((v) => !v)}
        />
      </View>

      {editingProfile && (
        <View style={styles.form}>
          <Field label="Prénom" value={profileName} onChangeText={setProfileName} />
          <ColorPicker
            label="Votre couleur"
            colors={AVATAR_COLORS}
            value={profileColor}
            onChange={setProfileColor}
          />
          <Button label="Enregistrer" onPress={handleSaveProfile} loading={loading} />

          {showPasswordForm ? (
            <>
              <Field
                label="Mot de passe actuel"
                value={currentPassword}
                onChangeText={setCurrentPassword}
                autoComplete="current-password"
                secureTextEntry
              />
              <Field
                label="Nouveau mot de passe (6 caractères minimum)"
                value={newPassword}
                onChangeText={setNewPassword}
                autoComplete="new-password"
                secureTextEntry
              />
              <Button
                variant="secondary"
                label="Changer le mot de passe"
                onPress={handleChangePassword}
                loading={loading}
              />
              <Button variant="text" label="Annuler" onPress={() => setShowPasswordForm(false)} />
            </>
          ) : (
            <Button
              variant="secondary"
              label="Changer le mot de passe"
              onPress={() => setShowPasswordForm(true)}
            />
          )}
          <Button
            variant="danger"
            label="Supprimer mon compte"
            onPress={handleDeleteAccount}
            disabled={loading}
          />
        </View>
      )}

      <Button variant="text" label="Politique de confidentialité" icon="shield-checkmark-outline" onPress={openPrivacy} />
      <Button variant="secondary" label="Se déconnecter" onPress={onLogout} />
    </View>
  );

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      // Android : sans ces options, le système peint ses barres en sombre.
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={mandatory ? undefined : onClose}
    >
      <KeyboardAvoidingView
        // Sur iOS, la feuille commence déjà sous la barre d'état.
        style={[styles.root, Platform.OS === 'android' && { paddingTop: insets.top }]}
        behavior="padding"
      >
        <View style={styles.header}>
          <Text style={styles.title} accessibilityRole="header" numberOfLines={2}>
            {activeFamily ? activeFamily.name : `Bonjour ${user.name}`}
          </Text>
          {!mandatory && <IconButton icon="close" label="Fermer" size={26} onPress={onClose} />}
        </View>

        <ScrollView
          contentContainerStyle={[styles.content, { paddingBottom: 32 + insets.bottom }]}
          keyboardShouldPersistTaps="handled"
        >
          {!activeFamily && (
            <Text style={styles.intro}>
              Rejoignez votre famille avec son code, ou créez-la et invitez les autres.
            </Text>
          )}

          {activeFamily && (
            <>
              <View style={styles.section}>
                <View style={styles.invite}>
                  <Text style={styles.inviteLabel}>Code pour rejoindre la famille</Text>
                  <Text style={styles.inviteCode} selectable adjustsFontSizeToFit numberOfLines={1}>
                    {activeFamily.inviteCode}
                  </Text>
                  {showQr && (
                    <View style={styles.qrBox}>
                      <QRCode
                        value={`oqilo://join?code=${activeFamily.inviteCode}`}
                        size={200}
                        backgroundColor="#FFFFFF"
                        color="#2A1526"
                      />
                    </View>
                  )}
                </View>
                <View style={styles.row}>
                  <Button
                    style={styles.flex}
                    icon="share-outline"
                    label="Partager"
                    onPress={() => handleShareCode(activeFamily)}
                  />
                  <Button
                    style={styles.flex}
                    variant="secondary"
                    icon="qr-code-outline"
                    label={showQr ? 'Masquer' : 'QR code'}
                    onPress={() => setShowQr((v) => !v)}
                  />
                </View>
                {isAdmin && (
                  <Button variant="text" label="Changer le code" onPress={handleRegenerateCode} />
                )}
              </View>

              {members.length > 0 && (
                <View style={styles.section}>
                  <Text style={styles.sectionTitle} accessibilityRole="header">
                    Membres
                  </Text>
                  <View>
                    {members.map((m) => (
                      <View key={m.id} style={styles.person}>
                        <Avatar
                          name={m.name}
                          color={m.avatarColor}
                          avatarUrl={m.avatarUrl}
                          size={44}
                        />
                        <View style={styles.flex}>
                          <Text style={styles.personName}>
                            {m.name}
                            {m.id === user.id ? ' (vous)' : ''}
                          </Text>
                          <Text style={styles.personDetail}>
                            {m.role === 'admin' ? `Admin · ${m.email}` : m.email}
                          </Text>
                        </View>
                        {isAdmin && m.id !== user.id && (
                          <IconButton
                            icon="person-remove-outline"
                            size={20}
                            label={`Retirer ${m.name} de la famille`}
                            color={colors.danger}
                            onPress={() => handleRemoveMember(m)}
                          />
                        )}
                      </View>
                    ))}
                  </View>
                </View>
              )}
            </>
          )}

          {families.length > 1 && (
            <View style={styles.section}>
              <Text style={styles.sectionTitle} accessibilityRole="header">
                Mes familles
              </Text>
              <View>
                {families.map((f) => {
                  const isActive = activeFamily?.id === f.id;
                  return (
                    <Pressable
                      key={f.id}
                      accessibilityRole="radio"
                      accessibilityState={{ checked: isActive }}
                      style={styles.familyOption}
                      onPress={() => {
                        onSelectFamily(f);
                        onClose();
                      }}
                    >
                      <Ionicons
                        name={isActive ? 'radio-button-on' : 'radio-button-off'}
                        size={24}
                        color={isActive ? colors.primary : colors.outline}
                      />
                      <Text style={[styles.personName, styles.flex]}>{f.name}</Text>
                      <Text style={styles.personDetail}>
                        {f.memberCount} membre{f.memberCount > 1 ? 's' : ''}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          )}

          <View style={styles.section}>
            <Text style={styles.sectionTitle} accessibilityRole="header">
              Rejoindre une {activeFamily ? 'autre ' : ''}famille
            </Text>
            <View style={styles.row}>
              <Field
                containerStyle={styles.flex}
                placeholder="Code à 6 caractères"
                value={inviteCode}
                onChangeText={(t) => setInviteCode(t.toUpperCase())}
                onSubmitEditing={handleJoin}
                autoCapitalize="characters"
                autoCorrect={false}
                maxLength={8}
              />
              <Button variant="secondary" label="Rejoindre" onPress={handleJoin} disabled={loading} />
            </View>
            <Button
              variant="secondary"
              icon="qr-code-outline"
              label="Scanner un QR code"
              onPress={() => setScannerOpen(true)}
              disabled={loading}
            />
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle} accessibilityRole="header">
              Créer une {activeFamily ? 'autre ' : ''}famille
            </Text>
            <View style={styles.row}>
              <Field
                containerStyle={styles.flex}
                placeholder="Nom de la famille"
                value={newFamilyName}
                onChangeText={setNewFamilyName}
                onSubmitEditing={handleCreate}
              />
              <Button variant="secondary" label="Créer" onPress={handleCreate} disabled={loading} />
            </View>
          </View>

          <View style={styles.section}>
            <Text style={styles.sectionTitle} accessibilityRole="header">
              Mon compte
            </Text>
            {account}
          </View>

          {activeFamily && (
            <Button
              variant="danger"
              label={`Quitter ${activeFamily.name}`}
              onPress={handleLeaveFamily}
            />
          )}
        </ScrollView>

        <QrScannerModal
          visible={scannerOpen}
          onClose={() => setScannerOpen(false)}
          onCodeScanned={handleQrScanned}
        />
      </KeyboardAvoidingView>
    </Modal>
  );
}

const createStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    root: { flex: 1, backgroundColor: colors.bg },
    flex: { flex: 1 },
    header: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingLeft: 20,
      paddingRight: 10,
      paddingTop: 16,
      paddingBottom: 8,
    },
    title: { flex: 1, fontFamily: fonts.display, fontSize: 38, lineHeight: 42, color: colors.text },
    intro: { fontSize: 17, lineHeight: 24, color: colors.textMuted },
    content: { paddingHorizontal: 20, paddingTop: 8, gap: 36 },
    section: { gap: 12 },
    sectionTitle: { fontFamily: fonts.display, fontSize: 25, color: colors.text },
    row: { flexDirection: 'row', gap: 10 },
    form: { gap: 16, paddingBottom: 12 },
    invite: { backgroundColor: colors.tag, borderRadius: 6, padding: 18, alignItems: 'center' },
    inviteLabel: { fontSize: 15, color: colors.onTag },
    inviteCode: {
      fontFamily: fonts.display,
      fontSize: 64,
      lineHeight: 70,
      letterSpacing: 4,
      // Compense l'espace ajouté après la dernière lettre.
      paddingLeft: 4,
      color: colors.onTag,
    },
    qrBox: {
      backgroundColor: '#FFFFFF',
      padding: 14,
      borderRadius: 4,
      marginTop: 10,
    },
    person: { minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 14 },
    personName: { fontSize: 17, color: colors.text },
    personDetail: { fontSize: 14, color: colors.textMuted },
    familyOption: { minHeight: 52, flexDirection: 'row', alignItems: 'center', gap: 14 },
  });
