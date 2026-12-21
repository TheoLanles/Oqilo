import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';

const MAX_SIDE = 1200;

export type PhotoOrigin = 'camera' | 'library';

/**
 * Photo réduite, en JPEG base64, ou null si la personne a renoncé. La réécrire
 * retire aussi la position GPS que le téléphone peut y avoir mise.
 */
export async function pickPhoto(origin: PhotoOrigin): Promise<string | null> {
  if (origin === 'camera') {
    const { granted } = await ImagePicker.requestCameraPermissionsAsync();
    if (!granted) {
      throw new Error('Autorisez la caméra dans les réglages du téléphone pour prendre une photo.');
    }
  }
  const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.9 };
  const result =
    origin === 'camera'
      ? await ImagePicker.launchCameraAsync(options)
      : await ImagePicker.launchImageLibraryAsync(options);
  if (result.canceled) return null;

  const { uri, width, height } = result.assets[0];
  const edit = ImageManipulator.manipulate(uri);
  if (Math.max(width, height) > MAX_SIDE) {
    edit.resize(width >= height ? { width: MAX_SIDE } : { height: MAX_SIDE });
  }
  const image = await edit.renderAsync();
  const { base64 } = await image.saveAsync({
    base64: true,
    compress: 0.7,
    format: SaveFormat.JPEG,
  });
  if (!base64) throw new Error('Cette photo ne peut pas être lue.');
  return base64;
}
