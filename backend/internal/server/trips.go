package server

import (
	"log"
	"net/http"
	"time"

	"oqilo-backend/internal/models"
)

// tripDuration : au-delà, on considère que la personne a oublié de terminer ses courses.
const tripDuration = 3 * time.Hour

func (s *Server) handleStartTrip(w http.ResponseWriter, r *http.Request) {
	uid, listID, familyID, ok := s.tripRequest(w, r)
	if !ok {
		return
	}

	// Une personne n'est que dans un magasin à la fois : sa course précédente est remplacée.
	var previousFamily string
	_ = s.db.QueryRow(`
		SELECT l.family_id FROM shopping_trips t JOIN shopping_lists l ON l.id = t.list_id
		WHERE t.user_id = ?
	`, uid).Scan(&previousFamily)

	now := time.Now()
	// Nouvelles courses : ce qui n'avait pas été trouvé la dernière fois est à rechercher.
	// Si quelqu'un est déjà au magasin avec cette liste, ses signalements restent.
	if _, err := s.db.Exec(`
		UPDATE shopping_items SET missing_by = NULL
		WHERE list_id = ? AND missing_by IS NOT NULL
		AND NOT EXISTS (SELECT 1 FROM shopping_trips WHERE list_id = ? AND started_at > ?)
	`, listID, listID, now.Add(-tripDuration).UnixMilli()); err != nil {
		log.Printf("reset missing items: %v", err)
	}
	// Un départ renvoyé après une coupure garde l'heure du premier.
	if _, err := s.db.Exec(`
		INSERT INTO shopping_trips (user_id, list_id, started_at) VALUES (?, ?, ?)
		ON CONFLICT (user_id) DO UPDATE SET
			started_at = CASE WHEN list_id = excluded.list_id AND started_at > ? THEN started_at ELSE excluded.started_at END,
			list_id = excluded.list_id
	`, uid, listID, now.UnixMilli(), now.Add(-tripDuration).UnixMilli()); err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de démarrer les courses")
		return
	}

	s.hub.Broadcast(models.WSEvent{Type: "lists_updated", FamilyID: familyID, ListID: listID})
	if previousFamily != "" && previousFamily != familyID {
		s.hub.Broadcast(models.WSEvent{Type: "lists_updated", FamilyID: previousFamily})
	}
	writeJSON(w, http.StatusOK, map[string]bool{"shopping": true})
}

func (s *Server) handleEndTrip(w http.ResponseWriter, r *http.Request) {
	uid, listID, familyID, ok := s.tripRequest(w, r)
	if !ok {
		return
	}
	if _, err := s.db.Exec(`DELETE FROM shopping_trips WHERE user_id = ? AND list_id = ?`, uid, listID); err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de terminer les courses")
		return
	}
	s.hub.Broadcast(models.WSEvent{Type: "lists_updated", FamilyID: familyID, ListID: listID})
	writeJSON(w, http.StatusOK, map[string]bool{"shopping": false})
}

func (s *Server) tripRequest(w http.ResponseWriter, r *http.Request) (uid, listID, familyID string, ok bool) {
	uid = currentUserID(r)
	listID = r.PathValue("listId")
	familyID, err := s.listFamilyID(listID)
	if err != nil {
		writeError(w, http.StatusNotFound, "Liste introuvable")
		return
	}
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}
	return uid, listID, familyID, true
}

// familyShoppers renvoie, par liste, les membres de la famille en train de faire les courses.
func (s *Server) familyShoppers(familyID string) map[string][]models.Shopper {
	out := map[string][]models.Shopper{}
	rows, err := s.db.Query(`
		SELECT t.list_id, u.id, u.name, u.avatar_color, t.started_at
		FROM shopping_trips t
		JOIN shopping_lists l ON l.id = t.list_id
		JOIN family_members m ON m.family_id = l.family_id AND m.user_id = t.user_id
		JOIN users u ON u.id = t.user_id
		WHERE l.family_id = ? AND t.started_at > ?
		ORDER BY t.started_at
	`, familyID, time.Now().Add(-tripDuration).UnixMilli())
	if err != nil {
		log.Printf("family shoppers: %v", err)
		return out
	}
	defer rows.Close()
	for rows.Next() {
		var listID string
		var startedAt int64
		var sh models.Shopper
		if err := rows.Scan(&listID, &sh.ID, &sh.Name, &sh.AvatarColor, &startedAt); err != nil {
			continue
		}
		sh.StartedAt = time.UnixMilli(startedAt).UTC()
		out[listID] = append(out[listID], sh)
	}
	return out
}
