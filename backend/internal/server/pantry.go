package server

import (
	"log"
	"net/http"
	"strings"

	"oqilo-backend/internal/auth"
	"oqilo-backend/internal/models"
)

const maxPantryQuantity = 999

func (s *Server) handleListPantry(w http.ResponseWriter, r *http.Request) {
	familyID := r.PathValue("familyId")
	if !s.isFamilyMember(familyID, currentUserID(r)) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}
	rows, err := s.db.Query(
		`SELECT id, name, category, quantity FROM pantry_items WHERE family_id = ? ORDER BY name_key`, familyID,
	)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur base de données")
		return
	}
	defer rows.Close()
	items := make([]models.PantryItem, 0)
	for rows.Next() {
		var it models.PantryItem
		if err := rows.Scan(&it.ID, &it.Name, &it.Category, &it.Quantity); err != nil {
			continue
		}
		items = append(items, it)
	}
	writeJSON(w, http.StatusOK, items)
}

// handleChangePantry ajoute ou retire des unités d'un produit, créé au besoin. Un écart
// plutôt qu'un total : deux personnes qui rangent en même temps ne s'écrasent pas.
func (s *Server) handleChangePantry(w http.ResponseWriter, r *http.Request) {
	familyID := r.PathValue("familyId")
	if !s.isFamilyMember(familyID, currentUserID(r)) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}
	var req struct {
		Name     string `json:"name"`
		Category string `json:"category"`
		Delta    int    `json:"delta"`
		Barcode  string `json:"barcode"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Données invalides")
		return
	}
	name := strings.TrimSpace(req.Name)
	if name == "" {
		writeError(w, http.StatusBadRequest, "Le nom du produit est requis")
		return
	}
	if req.Delta < -maxPantryQuantity || req.Delta > maxPantryQuantity {
		writeError(w, http.StatusBadRequest, "Quantité invalide")
		return
	}
	category := strings.TrimSpace(req.Category)
	if category == "" {
		category = "Autre"
	}

	var it models.PantryItem
	err := s.db.QueryRow(`
		INSERT INTO pantry_items (id, family_id, name_key, name, category, quantity)
		VALUES (?, ?, ?, ?, ?, MAX(0, ?))
		ON CONFLICT (family_id, name_key) DO UPDATE SET
			quantity = MIN(?, MAX(0, quantity + ?)),
			category = CASE WHEN category = 'Autre' THEN excluded.category ELSE category END
		RETURNING id, name, category, quantity
	`, auth.NewID(), familyID, strings.ToLower(name), name, category, req.Delta,
		maxPantryQuantity, req.Delta,
	).Scan(&it.ID, &it.Name, &it.Category, &it.Quantity)
	if err != nil {
		log.Printf("change pantry: %v", err)
		writeError(w, http.StatusInternalServerError, "Impossible de modifier le placard")
		return
	}
	if req.Barcode != "" {
		s.rememberBarcode(familyID, req.Barcode, it.Name, it.Category)
	}
	s.broadcastPantry(familyID)
	writeJSON(w, http.StatusOK, it)
}

func (s *Server) handleUpdatePantryItem(w http.ResponseWriter, r *http.Request) {
	it, familyID, ok := s.pantryRequest(w, r)
	if !ok {
		return
	}
	var req struct {
		Name     *string `json:"name"`
		Category *string `json:"category"`
		Quantity *int    `json:"quantity"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Données invalides")
		return
	}
	oldName := it.Name
	if req.Name != nil && strings.TrimSpace(*req.Name) != "" {
		it.Name = strings.TrimSpace(*req.Name)
	}
	if req.Category != nil && strings.TrimSpace(*req.Category) != "" {
		it.Category = strings.TrimSpace(*req.Category)
	}
	if req.Quantity != nil {
		it.Quantity = min(maxPantryQuantity, max(0, *req.Quantity))
	}

	key := strings.ToLower(it.Name)
	var taken int
	if err := s.db.QueryRow(
		`SELECT COUNT(*) FROM pantry_items WHERE family_id = ? AND name_key = ? AND id <> ?`, familyID, key, it.ID,
	).Scan(&taken); err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur base de données")
		return
	}
	if taken > 0 {
		writeError(w, http.StatusConflict, "Un produit du placard porte déjà ce nom")
		return
	}
	if _, err := s.db.Exec(
		`UPDATE pantry_items SET name = ?, name_key = ?, category = ?, quantity = ? WHERE id = ?`,
		it.Name, key, it.Category, it.Quantity, it.ID,
	); err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de modifier le placard")
		return
	}
	if req.Name != nil || req.Category != nil {
		s.renameBarcodes(familyID, oldName, it.Name, it.Category)
	}
	s.broadcastPantry(familyID)
	writeJSON(w, http.StatusOK, it)
}

func (s *Server) handleDeletePantryItem(w http.ResponseWriter, r *http.Request) {
	it, familyID, ok := s.pantryRequest(w, r)
	if !ok {
		return
	}
	if _, err := s.db.Exec(`DELETE FROM pantry_items WHERE id = ?`, it.ID); err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de modifier le placard")
		return
	}
	s.broadcastPantry(familyID)
	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) pantryRequest(w http.ResponseWriter, r *http.Request) (it models.PantryItem, familyID string, ok bool) {
	err := s.db.QueryRow(
		`SELECT id, family_id, name, category, quantity FROM pantry_items WHERE id = ?`, r.PathValue("itemId"),
	).Scan(&it.ID, &familyID, &it.Name, &it.Category, &it.Quantity)
	if err != nil {
		writeError(w, http.StatusNotFound, "Produit introuvable")
		return
	}
	if !s.isFamilyMember(familyID, currentUserID(r)) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}
	return it, familyID, true
}

// renamePantryItem garde le placard d'accord avec les codes-barres renommés : sinon le
// prochain scan créerait un second produit. Un nom déjà pris est laissé tel quel.
func (s *Server) renamePantryItem(familyID, oldName, name string) {
	res, err := s.db.Exec(
		`UPDATE OR IGNORE pantry_items SET name = ?, name_key = ? WHERE family_id = ? AND name_key = ?`,
		name, strings.ToLower(name), familyID, strings.ToLower(oldName),
	)
	if err != nil {
		log.Printf("rename pantry item: %v", err)
		return
	}
	if n, _ := res.RowsAffected(); n > 0 {
		s.broadcastPantry(familyID)
	}
}

func (s *Server) broadcastPantry(familyID string) {
	s.hub.Broadcast(models.WSEvent{Type: "pantry_updated", FamilyID: familyID})
}
