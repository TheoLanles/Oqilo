package server

import (
	"bytes"
	"encoding/json"
	"image"
	_ "image/jpeg"
	"log"
	"net/http"
	"strings"

	"oqilo-backend/internal/auth"
	"oqilo-backend/internal/models"
)

const (
	maxPhotoBytes = 1 << 20
	maxPhotoSide  = 2000
)

// Une photo montre un produit de la famille, retrouvé par son nom : prise une fois,
// elle revient chaque fois que le produit est remis sur une liste.
func (s *Server) handleSetPhoto(w http.ResponseWriter, r *http.Request) {
	familyID := r.PathValue("familyId")
	if !s.isFamilyMember(familyID, currentUserID(r)) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}
	var req struct {
		Name  string `json:"name"`
		Image []byte `json:"image"` // JPEG en base64
	}
	// Le base64 prend un tiers de place en plus.
	r.Body = http.MaxBytesReader(w, r.Body, 2*maxPhotoBytes)
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		writeError(w, http.StatusBadRequest, "Photo illisible ou trop lourde")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		writeError(w, http.StatusBadRequest, "Le nom de l'article est requis")
		return
	}
	config, format, err := image.DecodeConfig(bytes.NewReader(req.Image))
	if err != nil || format != "jpeg" || len(req.Image) > maxPhotoBytes ||
		config.Width > maxPhotoSide || config.Height > maxPhotoSide {
		writeError(w, http.StatusBadRequest, "Photo illisible ou trop lourde")
		return
	}

	// Nouvel identifiant à chaque photo : les téléphones peuvent garder l'image en cache.
	id := auth.NewID()
	if _, err := s.db.Exec(`
		INSERT INTO product_photos (id, family_id, name_key, data) VALUES (?, ?, ?, ?)
		ON CONFLICT (family_id, name_key) DO UPDATE SET id = excluded.id, data = excluded.data
	`, id, familyID, strings.ToLower(name), req.Image); err != nil {
		log.Printf("save photo: %v", err)
		writeError(w, http.StatusInternalServerError, "Impossible d'enregistrer la photo")
		return
	}
	s.broadcastPhoto(familyID, strings.ToLower(name))
	writeJSON(w, http.StatusOK, map[string]string{"photoId": id})
}

// photoRequest retrouve la famille et le produit d'une photo que l'utilisateur peut voir.
func (s *Server) photoRequest(w http.ResponseWriter, r *http.Request) (familyID, key string, ok bool) {
	err := s.db.QueryRow(
		`SELECT family_id, name_key FROM product_photos WHERE id = ?`, r.PathValue("photoId"),
	).Scan(&familyID, &key)
	if err != nil || !s.isFamilyMember(familyID, currentUserID(r)) {
		writeError(w, http.StatusNotFound, "Photo introuvable")
		return "", "", false
	}
	return familyID, key, true
}

func (s *Server) handleGetPhoto(w http.ResponseWriter, r *http.Request) {
	if _, _, ok := s.photoRequest(w, r); !ok {
		return
	}
	var data []byte
	if err := s.db.QueryRow(
		`SELECT data FROM product_photos WHERE id = ?`, r.PathValue("photoId"),
	).Scan(&data); err != nil {
		writeError(w, http.StatusNotFound, "Photo introuvable")
		return
	}
	// En JSON : l'app la lit comme le reste, sans dépendre du chargeur d'images du téléphone.
	writeJSON(w, http.StatusOK, map[string][]byte{"image": data})
}

func (s *Server) handleDeletePhoto(w http.ResponseWriter, r *http.Request) {
	familyID, key, ok := s.photoRequest(w, r)
	if !ok {
		return
	}
	if _, err := s.db.Exec(`DELETE FROM product_photos WHERE id = ?`, r.PathValue("photoId")); err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de retirer la photo")
		return
	}
	s.broadcastPhoto(familyID, key)
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

// fillPhotos indique la photo de chaque article. LOWER de SQLite ignore les accents :
// la comparaison des noms se fait donc ici.
func (s *Server) fillPhotos(familyID string, items []models.ShoppingItem) {
	rows, err := s.db.Query(`SELECT name_key, id FROM product_photos WHERE family_id = ?`, familyID)
	if err != nil {
		log.Printf("list photos: %v", err)
		return
	}
	defer rows.Close()
	photos := map[string]string{}
	for rows.Next() {
		var key, id string
		if rows.Scan(&key, &id) == nil {
			photos[key] = id
		}
	}
	for i := range items {
		items[i].PhotoID = photos[strings.ToLower(items[i].Name)]
	}
}

// copyPhoto garde la photo d'un article renommé, sauf si le nouveau nom a déjà la sienne.
func (s *Server) copyPhoto(familyID, oldName, name string) {
	if _, err := s.db.Exec(`
		INSERT OR IGNORE INTO product_photos (id, family_id, name_key, data)
		SELECT ?, family_id, ?, data FROM product_photos WHERE family_id = ? AND name_key = ?
	`, auth.NewID(), strings.ToLower(name), familyID, strings.ToLower(oldName)); err != nil {
		log.Printf("copy photo: %v", err)
	}
}

// broadcastPhoto prévient les listes de la famille où figure le produit.
func (s *Server) broadcastPhoto(familyID, key string) {
	rows, err := s.db.Query(`
		SELECT i.list_id, i.name FROM shopping_items i
		JOIN shopping_lists l ON l.id = i.list_id
		WHERE l.family_id = ?
	`, familyID)
	if err != nil {
		log.Printf("photo lists: %v", err)
		return
	}
	defer rows.Close()
	lists := map[string]bool{}
	for rows.Next() {
		var listID, name string
		if rows.Scan(&listID, &name) == nil && strings.ToLower(name) == key {
			lists[listID] = true
		}
	}
	for listID := range lists {
		s.hub.Broadcast(models.WSEvent{Type: "items_updated", FamilyID: familyID, ListID: listID})
	}
}
