import { Linking } from 'react-native';
import { Alert } from './components/dialog';

export const PRIVACY_URL = 'https://theolanles.github.io/oqilo-confidentialite/';

export function openPrivacy() {
  Linking.openURL(PRIVACY_URL).catch(() =>
    Alert.alert('Lien impossible à ouvrir', `Vous pouvez le consulter ici :\n${PRIVACY_URL}`),
  );
}
