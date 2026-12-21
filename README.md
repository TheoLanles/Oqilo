<p align="center">
  <img src="frontend/assets/logo.svg" alt="Logo Oqilo" width="140">
</p>

<h1 align="center">Oqilo</h1>

<p align="center">Les courses de la famille, sur la même liste.</p>

Application mobile de liste de courses partagée, en français.

- **`frontend/`** : application Expo (React Native, TypeScript), utilisable dans Expo Go.
- **`backend/`** : API en Go avec SQLite, sessions JWT et mises à jour en direct par WebSocket.

## Fonctionnalités

- **Listes partagées** : plusieurs familles et plusieurs listes, articles rangés par rayon, ordre des rayons réglable.
- **Saisie rapide** : « 2 kg tomates » remplit le nom, la quantité et le rayon. Les produits habituels s'ajoutent d'un appui.
- **Je suis au magasin** : la famille voit qui fait les courses, et ses ajouts de dernière minute passent en tête.
- **Pas trouvé** : un article introuvable est signalé à la famille, qui peut proposer un remplacement.
- **Code-barres** : scanner un paquet vide le remet sur la liste. Les noms viennent d'[Open Food Facts](https://world.openfoodfacts.org), puis de la famille.
- **Placard** : ce qui reste à la maison. Un produit fini repart sur les courses.
- **Hors ligne** : les listes restent utilisables sans réseau et se synchronisent au retour de la connexion.

## Lancer le backend

Il faut Go 1.24 ou plus récent.

```powershell
cd backend
go run ./cmd/server
```

Le serveur écoute sur le port 8080 et crée la base `oqilo.db` au premier lancement. Pour qu'il redémarre à chaque modification, installez [air](https://github.com/air-verse/air) et lancez `air` dans `backend`.

| Variable | Défaut | Rôle |
| --- | --- | --- |
| `PORT` | `8080` | Port d'écoute |
| `DB_PATH` | `oqilo.db` | Fichier de la base SQLite |
| `JWT_SECRET` | valeur de développement | Signature des sessions, **à définir en production** |
| `REQUIRE_JWT_SECRET` | | `true` : refuse de démarrer sans `JWT_SECRET` |
| `PRODUCT_API_USER_AGENT` | nom générique | Nom et contact envoyés à Open Food Facts |

## Lancer l'application

```powershell
cd frontend
npm install
npx expo start
```

Scannez le QR code avec Expo Go, sur un téléphone connecté au même Wi-Fi que le PC. L'adresse du serveur est détectée automatiquement et se change depuis l'écran de connexion.

Si le téléphone n'arrive pas à joindre le serveur, autorisez le port 8080 dans le pare-feu Windows.

## Vérifier le code

```powershell
cd backend
go test ./...
```

```powershell
cd frontend
npx tsc --noEmit
node --test "src/utils/*.test.mjs"
```

## Logo

Les icônes et l'écran de démarrage sont générés par `frontend/scripts/make-icons.py` (Python et Pillow).
