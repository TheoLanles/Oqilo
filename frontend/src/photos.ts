import { api } from './api';
import { cache } from './cache';

/** Place laissée aux photos sur le téléphone, partagée avec les listes hors ligne. */
const MAX_STORED = 2_500_000;
const MAX_IN_MEMORY = 40;

const loading = new Map<string, Promise<string>>();
let saving = Promise.resolve();

async function fetchPhoto(photoId: string): Promise<string> {
  const saved = await cache.getPhoto(photoId);
  if (saved) return saved;
  const { image } = await api.getPhoto(photoId);
  saving = saving.then(() => store(photoId, image)).catch(() => {});
  return image;
}

/** Garde les photos les plus récentes, pour les revoir en magasin sans réseau. */
async function store(photoId: string, image: string): Promise<void> {
  const kept = ((await cache.getPhotoIndex()) ?? []).filter((p) => p.id !== photoId);
  kept.push({ id: photoId, size: image.length });
  let total = kept.reduce((sum, p) => sum + p.size, 0);
  while (total > MAX_STORED) {
    const oldest = kept.shift()!;
    total -= oldest.size;
    cache.removePhoto(oldest.id);
  }
  cache.setPhotoIndex(kept);
  if (kept.length > 0) cache.setPhoto(photoId, image);
}

/** Adresse affichable de la photo. Une photo changée a un nouvel identifiant. */
export function loadPhoto(photoId: string): Promise<string> {
  const known = loading.get(photoId);
  if (known) return known;
  const photo = fetchPhoto(photoId).then((image) => `data:image/jpeg;base64,${image}`);
  loading.set(photoId, photo);
  if (loading.size > MAX_IN_MEMORY) loading.delete(loading.keys().next().value!);
  // Un échec ne doit pas empêcher un nouvel essai.
  photo.catch(() => loading.delete(photoId));
  return photo;
}
