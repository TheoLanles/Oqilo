package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/gorilla/websocket"
	"oqilo-backend/internal/auth"
	"oqilo-backend/internal/db"
	"oqilo-backend/internal/models"
	"oqilo-backend/internal/ws"
)

type ctxKey string

const userIDKey ctxKey = "userID"

type Server struct {
	db          *sql.DB
	secret      []byte
	hub         *ws.Hub
	mux         *http.ServeMux
	authLimiter *rateLimiter
	createMu    sync.Mutex
	scanLimiter *rateLimiter
	productAPI  string
}

func New(database *sql.DB, jwtSecret string) *Server {
	s := &Server{
		db:          database,
		secret:      []byte(jwtSecret),
		hub:         ws.NewHub(),
		mux:         http.NewServeMux(),
		authLimiter: newRateLimiter(30, time.Minute),
		scanLimiter: newRateLimiter(60, time.Minute),
		productAPI:  defaultProductAPI,
	}
	s.routes()
	return s
}

func (s *Server) Handler() http.Handler {
	return s.cors(s.mux)
}

func (s *Server) routes() {
	s.mux.HandleFunc("GET /api/health", s.handleHealth)

	// Auth & Profile
	s.mux.HandleFunc("POST /api/auth/register", s.authLimiter.middleware(s.handleRegister))
	s.mux.HandleFunc("POST /api/auth/login", s.authLimiter.middleware(s.handleLogin))
	s.mux.HandleFunc("GET /api/auth/me", s.requireAuth(s.handleMe))
	s.mux.HandleFunc("PATCH /api/auth/me", s.requireAuth(s.handleUpdateMe))
	s.mux.HandleFunc("POST /api/auth/password", s.requireAuth(s.handleChangePassword))
	s.mux.HandleFunc("DELETE /api/auth/me", s.requireAuth(s.handleDeleteMe))

	// Families
	s.mux.HandleFunc("GET /api/families", s.requireAuth(s.handleListFamilies))
	s.mux.HandleFunc("POST /api/families", s.requireAuth(s.handleCreateFamily))
	s.mux.HandleFunc("POST /api/families/join", s.requireAuth(s.handleJoinFamily))
	s.mux.HandleFunc("DELETE /api/families/{familyId}/leave", s.requireAuth(s.handleLeaveFamily))
	s.mux.HandleFunc("POST /api/families/{familyId}/invite-code", s.requireAuth(s.handleRegenerateInviteCode))
	s.mux.HandleFunc("GET /api/families/{familyId}/members", s.requireAuth(s.handleListFamilyMembers))
	s.mux.HandleFunc("DELETE /api/families/{familyId}/members/{userId}", s.requireAuth(s.handleRemoveFamilyMember))
	s.mux.HandleFunc("GET /api/families/{familyId}/suggestions", s.requireAuth(s.handleSuggestions))
	s.mux.HandleFunc("GET /api/families/{familyId}/usuals", s.requireAuth(s.handleUsuals))
	s.mux.HandleFunc("GET /api/families/{familyId}/barcodes/{code}", s.scanLimiter.middleware(s.requireAuth(s.handleBarcode)))
	s.mux.HandleFunc("GET /api/families/{familyId}/pantry", s.requireAuth(s.handleListPantry))
	s.mux.HandleFunc("POST /api/families/{familyId}/pantry", s.requireAuth(s.handleChangePantry))
	s.mux.HandleFunc("PATCH /api/pantry/{itemId}", s.requireAuth(s.handleUpdatePantryItem))
	s.mux.HandleFunc("DELETE /api/pantry/{itemId}", s.requireAuth(s.handleDeletePantryItem))
	s.mux.HandleFunc("POST /api/families/{familyId}/photos", s.requireAuth(s.handleSetPhoto))
	s.mux.HandleFunc("GET /api/photos/{photoId}", s.requireAuth(s.handleGetPhoto))
	s.mux.HandleFunc("DELETE /api/photos/{photoId}", s.requireAuth(s.handleDeletePhoto))
	s.mux.HandleFunc("GET /api/families/{familyId}/category-order", s.requireAuth(s.handleGetCategoryOrder))
	s.mux.HandleFunc("PUT /api/families/{familyId}/category-order", s.requireAuth(s.handleSetCategoryOrder))

	// Shopping lists
	s.mux.HandleFunc("GET /api/families/{familyId}/lists", s.requireAuth(s.handleListShoppingLists))
	s.mux.HandleFunc("POST /api/families/{familyId}/lists", s.requireAuth(s.handleCreateShoppingList))
	s.mux.HandleFunc("PATCH /api/lists/{listId}", s.requireAuth(s.handleUpdateShoppingList))
	s.mux.HandleFunc("POST /api/lists/{listId}/duplicate", s.requireAuth(s.handleDuplicateShoppingList))
	s.mux.HandleFunc("POST /api/lists/{listId}/uncheck-all", s.requireAuth(s.handleUncheckAllItems))
	s.mux.HandleFunc("PUT /api/lists/{listId}/trip", s.requireAuth(s.handleStartTrip))
	s.mux.HandleFunc("DELETE /api/lists/{listId}/trip", s.requireAuth(s.handleEndTrip))
	s.mux.HandleFunc("DELETE /api/lists/{listId}", s.requireAuth(s.handleDeleteShoppingList))

	// Shopping items
	s.mux.HandleFunc("GET /api/lists/{listId}/items", s.requireAuth(s.handleListItems))
	s.mux.HandleFunc("POST /api/lists/{listId}/items", s.requireAuth(s.handleCreateItem))
	s.mux.HandleFunc("POST /api/lists/{listId}/items/batch", s.requireAuth(s.handleBatchCreateItems))
	s.mux.HandleFunc("PATCH /api/items/{itemId}", s.requireAuth(s.handleUpdateItem))
	s.mux.HandleFunc("DELETE /api/items/{itemId}", s.requireAuth(s.handleDeleteItem))
	s.mux.HandleFunc("DELETE /api/lists/{listId}/checked", s.requireAuth(s.handleClearCheckedItems))

	// WebSocket
	s.mux.HandleFunc("GET /ws", s.handleWS)
}

func (s *Server) cors(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Access-Control-Allow-Origin", "*")
		w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
		w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PATCH, PUT, DELETE, OPTIONS")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		next.ServeHTTP(w, r)
	})
}

func (s *Server) requireAuth(next http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		header := r.Header.Get("Authorization")
		if !strings.HasPrefix(header, "Bearer ") {
			writeError(w, http.StatusUnauthorized, "Authentification requise")
			return
		}
		tokenStr := strings.TrimSpace(strings.TrimPrefix(header, "Bearer "))
		claims, err := auth.ParseToken(s.secret, tokenStr)
		if err != nil {
			writeError(w, http.StatusUnauthorized, "Token invalide ou expiré")
			return
		}
		ctx := context.WithValue(r.Context(), userIDKey, claims.UserID)
		next(w, r.WithContext(ctx))
	}
}

func currentUserID(r *http.Request) string {
	id, _ := r.Context().Value(userIDKey).(string)
	return id
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}

func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) error {
	r.Body = http.MaxBytesReader(w, r.Body, 1<<20)
	defer r.Body.Close()
	dec := json.NewDecoder(r.Body)
	return dec.Decode(dst)
}

func (s *Server) handleHealth(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, http.StatusOK, map[string]string{"status": "ok"})
}

func (s *Server) isFamilyMember(familyID, userID string) bool {
	var exists int
	err := s.db.QueryRow(
		`SELECT 1 FROM family_members WHERE family_id = ? AND user_id = ?`,
		familyID, userID,
	).Scan(&exists)
	return err == nil
}

func (s *Server) familyRole(familyID, userID string) string {
	var role string
	if err := s.db.QueryRow(
		`SELECT role FROM family_members WHERE family_id = ? AND user_id = ?`,
		familyID, userID,
	).Scan(&role); err != nil {
		return ""
	}
	return role
}

func (s *Server) listFamilyID(listID string) (string, error) {
	var familyID string
	err := s.db.QueryRow(`SELECT family_id FROM shopping_lists WHERE id = ?`, listID).Scan(&familyID)
	return familyID, err
}

// --- Auth & Profile handlers ---

func (s *Server) handleRegister(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Name        string `json:"name"`
		Email       string `json:"email"`
		Password    string `json:"password"`
		AvatarColor string `json:"avatarColor"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Données invalides")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	req.Email = strings.ToLower(strings.TrimSpace(req.Email))
	req.AvatarColor = strings.TrimSpace(req.AvatarColor)
	if req.AvatarColor == "" {
		req.AvatarColor = "#15803D"
	}
	if req.Name == "" || req.Email == "" || !strings.Contains(req.Email, "@") || len(req.Password) < 6 {
		writeError(w, http.StatusBadRequest, "Nom, email valide et mot de passe de 6 caractères minimum requis")
		return
	}

	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur interne")
		return
	}

	id := auth.NewID()
	now := time.Now().UTC()
	_, err = s.db.Exec(
		`INSERT INTO users (id, name, email, password_hash, avatar_color, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
		id, req.Name, req.Email, hash, req.AvatarColor, now,
	)
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "unique") {
			writeError(w, http.StatusConflict, "Cet email est déjà utilisé")
			return
		}
		writeError(w, http.StatusInternalServerError, "Impossible de créer le compte")
		return
	}

	token, err := auth.GenerateToken(s.secret, id, req.Email)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de générer le token")
		return
	}

	writeJSON(w, http.StatusCreated, models.AuthResponse{
		Token: token,
		User: models.User{
			ID:          id,
			Name:        req.Name,
			Email:       req.Email,
			AvatarColor: req.AvatarColor,
			AvatarURL:   auth.GravatarURL(req.Email),
			CreatedAt:   now,
		},
	})
}

func (s *Server) handleLogin(w http.ResponseWriter, r *http.Request) {
	var req struct {
		Email    string `json:"email"`
		Password string `json:"password"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Données invalides")
		return
	}
	email := strings.ToLower(strings.TrimSpace(req.Email))

	var u models.User
	var hash string
	err := s.db.QueryRow(
		`SELECT id, name, email, password_hash, avatar_color, created_at FROM users WHERE email = ?`,
		email,
	).Scan(&u.ID, &u.Name, &u.Email, &hash, &u.AvatarColor, &u.CreatedAt)
	if err != nil || !auth.CheckPassword(hash, req.Password) {
		writeError(w, http.StatusUnauthorized, "Email ou mot de passe incorrect")
		return
	}

	token, err := auth.GenerateToken(s.secret, u.ID, u.Email)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de générer le token")
		return
	}

	u.AvatarURL = auth.GravatarURL(u.Email)

	writeJSON(w, http.StatusOK, models.AuthResponse{
		Token: token,
		User:  u,
	})
}

func (s *Server) handleMe(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	var u models.User
	err := s.db.QueryRow(
		`SELECT id, name, email, avatar_color, created_at FROM users WHERE id = ?`,
		uid,
	).Scan(&u.ID, &u.Name, &u.Email, &u.AvatarColor, &u.CreatedAt)
	if err != nil {
		writeError(w, http.StatusNotFound, "Utilisateur introuvable")
		return
	}
	u.AvatarURL = auth.GravatarURL(u.Email)
	writeJSON(w, http.StatusOK, u)
}

func (s *Server) handleUpdateMe(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	var req struct {
		Name        *string `json:"name"`
		AvatarColor *string `json:"avatarColor"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Données invalides")
		return
	}

	if req.Name != nil {
		name := strings.TrimSpace(*req.Name)
		if name == "" {
			writeError(w, http.StatusBadRequest, "Le prénom est requis")
			return
		}
		_, _ = s.db.Exec(`UPDATE users SET name = ? WHERE id = ?`, name, uid)
	}
	if req.AvatarColor != nil {
		color := strings.TrimSpace(*req.AvatarColor)
		if color != "" {
			_, _ = s.db.Exec(`UPDATE users SET avatar_color = ? WHERE id = ?`, color, uid)
		}
	}

	// Notify all families the user belongs to
	rows, err := s.db.Query(`SELECT family_id FROM family_members WHERE user_id = ?`, uid)
	if err == nil {
		var famIDs []string
		for rows.Next() {
			var fid string
			if rows.Scan(&fid) == nil {
				famIDs = append(famIDs, fid)
			}
		}
		rows.Close()
		for _, fid := range famIDs {
			s.hub.Broadcast(models.WSEvent{Type: "members_updated", FamilyID: fid})
		}
	}

	s.handleMe(w, r)
}

func (s *Server) handleChangePassword(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	var req struct {
		CurrentPassword string `json:"currentPassword"`
		NewPassword     string `json:"newPassword"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Données invalides")
		return
	}
	if len(req.NewPassword) < 6 {
		writeError(w, http.StatusBadRequest, "Le nouveau mot de passe doit contenir au moins 6 caractères")
		return
	}

	var hash string
	err := s.db.QueryRow(`SELECT password_hash FROM users WHERE id = ?`, uid).Scan(&hash)
	if err != nil || !auth.CheckPassword(hash, req.CurrentPassword) {
		writeError(w, http.StatusUnauthorized, "Mot de passe actuel incorrect")
		return
	}

	newHash, err := auth.HashPassword(req.NewPassword)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur interne")
		return
	}
	if _, err := s.db.Exec(`UPDATE users SET password_hash = ? WHERE id = ?`, newHash, uid); err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de modifier le mot de passe")
		return
	}

	writeJSON(w, http.StatusOK, map[string]bool{"updated": true})
}

func (s *Server) handleDeleteMe(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)

	// Find families the user belongs to before modifying membership
	rows, err := s.db.Query(`SELECT family_id FROM family_members WHERE user_id = ?`, uid)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur base de données")
		return
	}
	var familyIDs []string
	for rows.Next() {
		var fid string
		if rows.Scan(&fid) == nil {
			familyIDs = append(familyIDs, fid)
		}
	}
	rows.Close()

	tx, err := s.db.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur interne")
		return
	}
	defer tx.Rollback()

	var deletedFamilies []string
	for _, fid := range familyIDs {
		var otherID string
		err := tx.QueryRow(
			`SELECT user_id FROM family_members WHERE family_id = ? AND user_id != ? ORDER BY joined_at ASC LIMIT 1`,
			fid, uid,
		).Scan(&otherID)
		if errors.Is(err, sql.ErrNoRows) {
			if _, err := tx.Exec(`DELETE FROM families WHERE id = ?`, fid); err != nil {
				writeError(w, http.StatusInternalServerError, "Erreur lors de la suppression de la famille")
				return
			}
			deletedFamilies = append(deletedFamilies, fid)
			continue
		}
		if err != nil {
			writeError(w, http.StatusInternalServerError, "Erreur lors de la réaffectation")
			return
		}
		_, _ = tx.Exec(`UPDATE families SET created_by = ? WHERE id = ? AND created_by = ?`, otherID, fid, uid)
		_, _ = tx.Exec(`UPDATE shopping_lists SET created_by = ? WHERE family_id = ? AND created_by = ?`, otherID, fid, uid)
		_, _ = tx.Exec(`UPDATE shopping_items SET added_by = ? WHERE added_by = ? AND list_id IN (SELECT id FROM shopping_lists WHERE family_id = ?)`, otherID, uid, fid)
		_, _ = tx.Exec(`UPDATE shopping_items SET checked_by = NULL WHERE checked_by = ?`, uid)
		_, _ = tx.Exec(`UPDATE shopping_items SET missing_by = NULL WHERE missing_by = ?`, uid)
		_, _ = tx.Exec(`UPDATE family_members SET role = 'admin' WHERE family_id = ? AND user_id = ?`, fid, otherID)
		_, _ = tx.Exec(`DELETE FROM family_members WHERE family_id = ? AND user_id = ?`, fid, uid)
	}

	if _, err := tx.Exec(`DELETE FROM users WHERE id = ?`, uid); err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de supprimer le compte")
		return
	}

	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur de validation")
		return
	}

	deletedSet := make(map[string]bool, len(deletedFamilies))
	for _, fid := range deletedFamilies {
		deletedSet[fid] = true
	}
	for _, fid := range familyIDs {
		if !deletedSet[fid] {
			s.hub.Broadcast(models.WSEvent{Type: "members_updated", FamilyID: fid})
		}
	}

	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

// --- Family handlers ---

func (s *Server) handleListFamilies(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	rows, err := s.db.Query(`
		SELECT f.id, f.name, f.invite_code, fm.role,
		       (SELECT COUNT(*) FROM family_members WHERE family_id = f.id) AS member_count,
		       f.created_by, f.created_at
		FROM families f
		JOIN family_members fm ON fm.family_id = f.id
		WHERE fm.user_id = ?
		ORDER BY f.created_at ASC
	`, uid)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur base de données")
		return
	}
	defer rows.Close()

	families := make([]models.Family, 0)
	for rows.Next() {
		var f models.Family
		if err := rows.Scan(&f.ID, &f.Name, &f.InviteCode, &f.Role, &f.MemberCount, &f.CreatedBy, &f.CreatedAt); err != nil {
			continue
		}
		families = append(families, f)
	}
	writeJSON(w, http.StatusOK, families)
}

func (s *Server) handleCreateFamily(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	var req struct {
		Name string `json:"name"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Données invalides")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		writeError(w, http.StatusBadRequest, "Le nom de la famille est requis")
		return
	}

	familyID := auth.NewID()
	inviteCode := auth.NewInviteCode()
	now := time.Now().UTC()

	tx, err := s.db.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur interne")
		return
	}
	defer tx.Rollback()

	_, err = tx.Exec(
		`INSERT INTO families (id, name, invite_code, created_by, created_at) VALUES (?, ?, ?, ?, ?)`,
		familyID, req.Name, inviteCode, uid, now,
	)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de créer la famille")
		return
	}

	_, err = tx.Exec(
		`INSERT INTO family_members (family_id, user_id, role, joined_at) VALUES (?, ?, 'admin', ?)`,
		familyID, uid, now,
	)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible d'ajouter le créateur")
		return
	}

	defaultListID := auth.NewID()
	_, err = tx.Exec(
		`INSERT INTO shopping_lists (id, family_id, name, color, icon, created_by, created_at) VALUES (?, ?, 'Courses de la semaine', '#15803D', 'cart', ?, ?)`,
		defaultListID, familyID, uid, now,
	)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de créer la liste par défaut")
		return
	}

	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur de validation")
		return
	}

	writeJSON(w, http.StatusCreated, models.Family{
		ID:          familyID,
		Name:        req.Name,
		InviteCode:  inviteCode,
		Role:        "admin",
		MemberCount: 1,
		CreatedBy:   uid,
		CreatedAt:   now,
	})
}

func (s *Server) handleJoinFamily(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	var req struct {
		InviteCode string `json:"inviteCode"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Données invalides")
		return
	}
	code := strings.ToUpper(strings.TrimSpace(req.InviteCode))
	if code == "" {
		writeError(w, http.StatusBadRequest, "Code d'invitation requis")
		return
	}

	var f models.Family
	err := s.db.QueryRow(
		`SELECT id, name, invite_code, created_by, created_at FROM families WHERE invite_code = ?`,
		code,
	).Scan(&f.ID, &f.Name, &f.InviteCode, &f.CreatedBy, &f.CreatedAt)
	if err != nil {
		writeError(w, http.StatusNotFound, "Aucune famille trouvée avec ce code")
		return
	}

	_, _ = s.db.Exec(
		`INSERT OR IGNORE INTO family_members (family_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)`,
		f.ID, uid, time.Now().UTC(),
	)

	var count int
	_ = s.db.QueryRow(`SELECT COUNT(*) FROM family_members WHERE family_id = ?`, f.ID).Scan(&count)
	_ = s.db.QueryRow(`SELECT role FROM family_members WHERE family_id = ? AND user_id = ?`, f.ID, uid).Scan(&f.Role)
	f.MemberCount = count

	s.hub.Broadcast(models.WSEvent{
		Type:     "members_updated",
		FamilyID: f.ID,
	})

	writeJSON(w, http.StatusOK, f)
}

func (s *Server) handleLeaveFamily(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	familyID := r.PathValue("familyId")
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}

	tx, err := s.db.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur interne")
		return
	}
	defer tx.Rollback()

	var otherID string
	err = tx.QueryRow(
		`SELECT user_id FROM family_members WHERE family_id = ? AND user_id != ? ORDER BY joined_at ASC LIMIT 1`,
		familyID, uid,
	).Scan(&otherID)
	if errors.Is(err, sql.ErrNoRows) {
		if _, err := tx.Exec(`DELETE FROM families WHERE id = ?`, familyID); err != nil {
			writeError(w, http.StatusInternalServerError, "Impossible de supprimer la famille")
			return
		}
		if err := tx.Commit(); err != nil {
			writeError(w, http.StatusInternalServerError, "Erreur de validation")
			return
		}
		writeJSON(w, http.StatusOK, map[string]bool{"left": true, "familyDeleted": true})
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur base de données")
		return
	}

	// Ensure at least one admin remains
	var adminCount int
	_ = tx.QueryRow(`SELECT COUNT(*) FROM family_members WHERE family_id = ? AND user_id != ? AND role = 'admin'`, familyID, uid).Scan(&adminCount)
	if adminCount == 0 {
		_, _ = tx.Exec(`UPDATE family_members SET role = 'admin' WHERE family_id = ? AND user_id = ?`, familyID, otherID)
	}
	_, _ = tx.Exec(`DELETE FROM family_members WHERE family_id = ? AND user_id = ?`, familyID, uid)

	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur de validation")
		return
	}

	s.hub.Broadcast(models.WSEvent{Type: "members_updated", FamilyID: familyID})
	writeJSON(w, http.StatusOK, map[string]bool{"left": true})
}

func (s *Server) handleRemoveFamilyMember(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	familyID := r.PathValue("familyId")
	targetID := r.PathValue("userId")
	if s.familyRole(familyID, uid) != "admin" {
		writeError(w, http.StatusForbidden, "Seul un administrateur peut retirer un membre")
		return
	}
	if targetID == uid {
		writeError(w, http.StatusBadRequest, "Utilisez l'action quitter pour vous retirer")
		return
	}

	res, err := s.db.Exec(`DELETE FROM family_members WHERE family_id = ? AND user_id = ?`, familyID, targetID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de retirer le membre")
		return
	}
	affected, _ := res.RowsAffected()
	if affected == 0 {
		writeError(w, http.StatusNotFound, "Membre introuvable")
		return
	}

	s.hub.Broadcast(models.WSEvent{Type: "members_updated", FamilyID: familyID})
	writeJSON(w, http.StatusOK, map[string]bool{"removed": true})
}

func (s *Server) handleRegenerateInviteCode(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	familyID := r.PathValue("familyId")
	if s.familyRole(familyID, uid) != "admin" {
		writeError(w, http.StatusForbidden, "Seul un administrateur peut régénérer le code")
		return
	}

	var newCode string
	for i := 0; i < 5; i++ {
		candidate := auth.NewInviteCode()
		_, err := s.db.Exec(`UPDATE families SET invite_code = ? WHERE id = ?`, candidate, familyID)
		if err == nil {
			newCode = candidate
			break
		}
	}
	if newCode == "" {
		writeError(w, http.StatusInternalServerError, "Impossible de régénérer le code")
		return
	}

	s.hub.Broadcast(models.WSEvent{Type: "members_updated", FamilyID: familyID})
	writeJSON(w, http.StatusOK, map[string]string{"inviteCode": newCode})
}

func (s *Server) handleListFamilyMembers(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	familyID := r.PathValue("familyId")
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}

	rows, err := s.db.Query(`
		SELECT u.id, u.name, u.email, u.avatar_color, fm.role, fm.joined_at
		FROM family_members fm
		JOIN users u ON u.id = fm.user_id
		WHERE fm.family_id = ?
		ORDER BY fm.joined_at ASC
	`, familyID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur base de données")
		return
	}
	defer rows.Close()

	members := make([]models.FamilyMember, 0)
	for rows.Next() {
		var m models.FamilyMember
		if err := rows.Scan(&m.ID, &m.Name, &m.Email, &m.AvatarColor, &m.Role, &m.JoinedAt); err != nil {
			continue
		}
		m.AvatarURL = auth.GravatarURL(m.Email)
		members = append(members, m)
	}
	writeJSON(w, http.StatusOK, members)
}

func (s *Server) handleSuggestions(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	familyID := r.PathValue("familyId")
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}
	q := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("q")))
	s.writeProducts(w, `
		SELECT name, category, unit FROM family_products
		WHERE family_id = ? AND instr(name_key, ?) > 0
		ORDER BY times DESC, last_day DESC
		LIMIT 12
	`, familyID, q)
}

// handleUsuals renvoie les produits ajoutés au moins deux jours différents.
func (s *Server) handleUsuals(w http.ResponseWriter, r *http.Request) {
	familyID := r.PathValue("familyId")
	if !s.isFamilyMember(familyID, currentUserID(r)) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}
	s.writeProducts(w, `
		SELECT name, category, unit FROM family_products
		WHERE family_id = ? AND times >= 2
		ORDER BY times DESC, last_day DESC
		LIMIT 30
	`, familyID)
}

func (s *Server) writeProducts(w http.ResponseWriter, query string, args ...any) {
	rows, err := s.db.Query(query, args...)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur base de données")
		return
	}
	defer rows.Close()

	out := make([]models.ItemSuggestion, 0)
	for rows.Next() {
		var sug models.ItemSuggestion
		if err := rows.Scan(&sug.Name, &sug.Category, &sug.Unit); err != nil {
			continue
		}
		out = append(out, sug)
	}
	writeJSON(w, http.StatusOK, out)
}

func (s *Server) rememberProduct(familyID, name, category, unit string) {
	day := time.Now().UTC().Format(time.DateOnly)
	if err := db.RememberProduct(s.db, familyID, name, category, unit, day); err != nil {
		log.Printf("remember product: %v", err)
	}
}

func (s *Server) handleGetCategoryOrder(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	familyID := r.PathValue("familyId")
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}

	var raw string
	err := s.db.QueryRow(`SELECT order_json FROM family_category_order WHERE family_id = ?`, familyID).Scan(&raw)
	if err != nil {
		writeJSON(w, http.StatusOK, map[string][]string{"order": {}})
		return
	}
	var order []string
	if err := json.Unmarshal([]byte(raw), &order); err != nil {
		order = []string{}
	}
	writeJSON(w, http.StatusOK, map[string][]string{"order": order})
}

func (s *Server) handleSetCategoryOrder(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	familyID := r.PathValue("familyId")
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}

	var req struct {
		Order []string `json:"order"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Données invalides")
		return
	}
	b, _ := json.Marshal(req.Order)
	_, err := s.db.Exec(
		`INSERT INTO family_category_order (family_id, order_json) VALUES (?, ?)
		 ON CONFLICT(family_id) DO UPDATE SET order_json = excluded.order_json`,
		familyID, string(b),
	)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible d'enregistrer l'ordre")
		return
	}

	s.hub.Broadcast(models.WSEvent{Type: "lists_updated", FamilyID: familyID})
	writeJSON(w, http.StatusOK, map[string][]string{"order": req.Order})
}

// --- Shopping list handlers ---

func (s *Server) handleListShoppingLists(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	familyID := r.PathValue("familyId")
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}

	rows, err := s.db.Query(`
		SELECT l.id, l.family_id, l.name, l.color, l.icon,
		       COUNT(i.id) AS total_items,
		       COALESCE(SUM(CASE WHEN i.is_checked = 1 THEN 1 ELSE 0 END), 0) AS checked_items,
		       l.created_by, l.created_at
		FROM shopping_lists l
		LEFT JOIN shopping_items i ON i.list_id = l.id
		WHERE l.family_id = ?
		GROUP BY l.id
		ORDER BY l.created_at ASC
	`, familyID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur base de données")
		return
	}
	defer rows.Close()

	lists := make([]models.ShoppingList, 0)
	for rows.Next() {
		var l models.ShoppingList
		if err := rows.Scan(&l.ID, &l.FamilyID, &l.Name, &l.Color, &l.Icon, &l.TotalItems, &l.CheckedItems, &l.CreatedBy, &l.CreatedAt); err != nil {
			continue
		}
		lists = append(lists, l)
	}
	// La base n'a qu'une connexion : libérer celle-ci avant la requête suivante.
	rows.Close()
	shoppers := s.familyShoppers(familyID)
	for i := range lists {
		lists[i].Shoppers = shoppers[lists[i].ID]
	}
	writeJSON(w, http.StatusOK, lists)
}

func (s *Server) handleCreateShoppingList(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	familyID := r.PathValue("familyId")
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}

	var req struct {
		Name  string `json:"name"`
		Color string `json:"color"`
		Icon  string `json:"icon"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Données invalides")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		writeError(w, http.StatusBadRequest, "Le nom de la liste est requis")
		return
	}
	if strings.TrimSpace(req.Color) == "" {
		req.Color = "#15803D"
	}
	if strings.TrimSpace(req.Icon) == "" {
		req.Icon = "cart"
	}

	id := auth.NewID()
	now := time.Now().UTC()
	_, err := s.db.Exec(
		`INSERT INTO shopping_lists (id, family_id, name, color, icon, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		id, familyID, req.Name, req.Color, req.Icon, uid, now,
	)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de créer la liste")
		return
	}

	s.hub.Broadcast(models.WSEvent{
		Type:     "lists_updated",
		FamilyID: familyID,
		ListID:   id,
	})

	writeJSON(w, http.StatusCreated, models.ShoppingList{
		ID:        id,
		FamilyID:  familyID,
		Name:      req.Name,
		Color:     req.Color,
		Icon:      req.Icon,
		CreatedBy: uid,
		CreatedAt: now,
	})
}

func (s *Server) handleUpdateShoppingList(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	listID := r.PathValue("listId")
	familyID, err := s.listFamilyID(listID)
	if err != nil {
		writeError(w, http.StatusNotFound, "Liste introuvable")
		return
	}
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}

	var req struct {
		Name  *string `json:"name"`
		Color *string `json:"color"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Données invalides")
		return
	}
	if req.Name != nil {
		name := strings.TrimSpace(*req.Name)
		if name == "" {
			writeError(w, http.StatusBadRequest, "Le nom est requis")
			return
		}
		_, _ = s.db.Exec(`UPDATE shopping_lists SET name = ? WHERE id = ?`, name, listID)
	}
	if req.Color != nil {
		color := strings.TrimSpace(*req.Color)
		if color != "" {
			_, _ = s.db.Exec(`UPDATE shopping_lists SET color = ? WHERE id = ?`, color, listID)
		}
	}

	var l models.ShoppingList
	err = s.db.QueryRow(`
		SELECT l.id, l.family_id, l.name, l.color, l.icon,
		       COUNT(i.id),
		       COALESCE(SUM(CASE WHEN i.is_checked = 1 THEN 1 ELSE 0 END), 0),
		       l.created_by, l.created_at
		FROM shopping_lists l
		LEFT JOIN shopping_items i ON i.list_id = l.id
		WHERE l.id = ?
		GROUP BY l.id
	`, listID).Scan(&l.ID, &l.FamilyID, &l.Name, &l.Color, &l.Icon, &l.TotalItems, &l.CheckedItems, &l.CreatedBy, &l.CreatedAt)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur de lecture")
		return
	}

	s.hub.Broadcast(models.WSEvent{Type: "lists_updated", FamilyID: familyID, ListID: listID})
	writeJSON(w, http.StatusOK, l)
}

func (s *Server) handleDuplicateShoppingList(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	listID := r.PathValue("listId")
	familyID, err := s.listFamilyID(listID)
	if err != nil {
		writeError(w, http.StatusNotFound, "Liste introuvable")
		return
	}
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}

	var srcName, srcColor, srcIcon string
	err = s.db.QueryRow(`SELECT name, color, icon FROM shopping_lists WHERE id = ?`, listID).Scan(&srcName, &srcColor, &srcIcon)
	if err != nil {
		writeError(w, http.StatusNotFound, "Liste introuvable")
		return
	}

	var req struct {
		Name string `json:"name"`
	}
	_ = decodeJSON(w, r, &req)
	newName := strings.TrimSpace(req.Name)
	if newName == "" {
		newName = srcName + " (copie)"
	}

	newID := auth.NewID()
	now := time.Now().UTC()

	tx, err := s.db.Begin()
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur interne")
		return
	}
	defer tx.Rollback()

	_, err = tx.Exec(
		`INSERT INTO shopping_lists (id, family_id, name, color, icon, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
		newID, familyID, newName, srcColor, srcIcon, uid, now,
	)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de dupliquer la liste")
		return
	}

	rows, err := tx.Query(`SELECT name, quantity, unit, category, note FROM shopping_items WHERE list_id = ?`, listID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de lire les articles")
		return
	}
	type copyItem struct {
		name, qty, unit, cat, note string
	}
	var toCopy []copyItem
	for rows.Next() {
		var ci copyItem
		if rows.Scan(&ci.name, &ci.qty, &ci.unit, &ci.cat, &ci.note) == nil {
			toCopy = append(toCopy, ci)
		}
	}
	rows.Close()

	for _, ci := range toCopy {
		_, _ = tx.Exec(
			`INSERT INTO shopping_items (id, list_id, name, quantity, unit, category, note, is_checked, added_by, created_at, updated_at)
			 VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
			auth.NewID(), newID, ci.name, ci.qty, ci.unit, ci.cat, ci.note, uid, now, now,
		)
	}

	if err := tx.Commit(); err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur de validation")
		return
	}

	s.hub.Broadcast(models.WSEvent{Type: "lists_updated", FamilyID: familyID, ListID: newID})
	writeJSON(w, http.StatusCreated, models.ShoppingList{
		ID:         newID,
		FamilyID:   familyID,
		Name:       newName,
		Color:      srcColor,
		Icon:       srcIcon,
		TotalItems: len(toCopy),
		CreatedBy:  uid,
		CreatedAt:  now,
	})
}

func (s *Server) handleUncheckAllItems(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	listID := r.PathValue("listId")
	familyID, err := s.listFamilyID(listID)
	if err != nil {
		writeError(w, http.StatusNotFound, "Liste introuvable")
		return
	}
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}

	now := time.Now().UTC()
	_, err = s.db.Exec(
		`UPDATE shopping_items SET is_checked = 0, checked_by = NULL, missing_by = NULL, updated_at = ? WHERE list_id = ?`,
		now, listID,
	)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de décocher les articles")
		return
	}

	s.hub.Broadcast(models.WSEvent{Type: "items_updated", FamilyID: familyID, ListID: listID})
	writeJSON(w, http.StatusOK, map[string]bool{"unchecked": true})
}

func (s *Server) handleDeleteShoppingList(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	listID := r.PathValue("listId")
	familyID, err := s.listFamilyID(listID)
	if err != nil {
		writeError(w, http.StatusNotFound, "Liste introuvable")
		return
	}
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}

	if _, err := s.db.Exec(`DELETE FROM shopping_lists WHERE id = ?`, listID); err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de supprimer la liste")
		return
	}

	s.hub.Broadcast(models.WSEvent{
		Type:     "lists_updated",
		FamilyID: familyID,
		ListID:   listID,
	})

	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

// --- Shopping items handlers ---

func (s *Server) handleListItems(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	listID := r.PathValue("listId")
	familyID, err := s.listFamilyID(listID)
	if err != nil {
		writeError(w, http.StatusNotFound, "Liste introuvable")
		return
	}
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}

	rows, err := s.db.Query(`
		SELECT i.id, i.list_id, i.name, i.quantity, i.unit, i.category, i.note, i.is_checked,
		       i.added_by, au.name, au.avatar_color,
		       i.checked_by, cu.name, i.missing_by, mu.name,
		       i.created_at, i.updated_at
		FROM shopping_items i
		JOIN users au ON au.id = i.added_by
		LEFT JOIN users cu ON cu.id = i.checked_by
		LEFT JOIN users mu ON mu.id = i.missing_by
		WHERE i.list_id = ?
		ORDER BY i.is_checked ASC, i.category ASC, i.created_at DESC
	`, listID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur base de données")
		return
	}
	defer rows.Close()

	items := make([]models.ShoppingItem, 0)
	for rows.Next() {
		var it models.ShoppingItem
		var isChecked int
		if err := rows.Scan(
			&it.ID, &it.ListID, &it.Name, &it.Quantity, &it.Unit, &it.Category, &it.Note, &isChecked,
			&it.AddedBy, &it.AddedByName, &it.AddedByColor,
			&it.CheckedBy, &it.CheckedByName, &it.MissingBy, &it.MissingByName,
			&it.CreatedAt, &it.UpdatedAt,
		); err != nil {
			continue
		}
		it.IsChecked = isChecked == 1
		it.IsMissing = it.MissingBy != nil
		items = append(items, it)
	}
	rows.Close()
	s.fillPhotos(familyID, items)
	writeJSON(w, http.StatusOK, items)
}

func formatQty(v float64) string {
	if v == float64(int64(v)) {
		return strconv.FormatInt(int64(v), 10)
	}
	return strconv.FormatFloat(v, 'f', -1, 64)
}

func (s *Server) insertOrMergeItem(listID, uid, name, quantity, unit, category, note string, allowDuplicate bool) (itemID string, merged bool, err error) {
	if familyID, err := s.listFamilyID(listID); err == nil {
		s.rememberProduct(familyID, name, category, unit)
	}
	now := time.Now().UTC()
	if !allowDuplicate {
		var existingID, existingQty, existingNote string
		qErr := s.db.QueryRow(
			`SELECT id, quantity, note FROM shopping_items
			 WHERE list_id = ? AND is_checked = 0 AND LOWER(name) = LOWER(?) AND LOWER(unit) = LOWER(?)
			 LIMIT 1`,
			listID, name, unit,
		).Scan(&existingID, &existingQty, &existingNote)
		if qErr == nil {
			a, errA := strconv.ParseFloat(strings.ReplaceAll(existingQty, ",", "."), 64)
			b, errB := strconv.ParseFloat(strings.ReplaceAll(quantity, ",", "."), 64)
			newQty := existingQty
			if errA == nil && errB == nil {
				newQty = formatQty(a + b)
			}
			newNote := existingNote
			if note != "" && !strings.Contains(existingNote, note) {
				if newNote == "" {
					newNote = note
				} else {
					newNote = newNote + ", " + note
				}
			}
			if _, err := s.db.Exec(
				`UPDATE shopping_items SET quantity = ?, note = ?, updated_at = ? WHERE id = ?`,
				newQty, newNote, now, existingID,
			); err != nil {
				return "", false, err
			}
			return existingID, true, nil
		}
	}

	id := auth.NewID()
	_, err = s.db.Exec(
		`INSERT INTO shopping_items (id, list_id, name, quantity, unit, category, note, is_checked, added_by, created_at, updated_at)
		 VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
		id, listID, name, quantity, unit, category, note, uid, now, now,
	)
	if err != nil {
		return "", false, err
	}
	return id, false, nil
}

// createItemOnce ajoute un article une seule fois par requestID : une app qui renvoie
// un ajout dont la réponse s'est perdue ne double pas la quantité.
func (s *Server) createItemOnce(requestID, listID, uid, name, quantity, unit, category, note string, allowDuplicate bool) (itemID string, merged bool, err error) {
	if requestID == "" {
		return s.insertOrMergeItem(listID, uid, name, quantity, unit, category, note, allowDuplicate)
	}
	s.createMu.Lock()
	defer s.createMu.Unlock()

	err = s.db.QueryRow(
		`SELECT item_id FROM item_requests WHERE user_id = ? AND request_id = ?`, uid, requestID,
	).Scan(&itemID)
	if err == nil {
		return itemID, false, nil
	}
	if !errors.Is(err, sql.ErrNoRows) {
		return "", false, err
	}

	itemID, merged, err = s.insertOrMergeItem(listID, uid, name, quantity, unit, category, note, allowDuplicate)
	if err != nil {
		return "", false, err
	}
	now := time.Now().UTC()
	if _, err := s.db.Exec(
		`INSERT INTO item_requests (user_id, request_id, item_id, created_at) VALUES (?, ?, ?, ?)`,
		uid, requestID, itemID, now,
	); err != nil {
		log.Printf("item_requests insert: %v", err)
	}
	_, _ = s.db.Exec(`DELETE FROM item_requests WHERE created_at < ?`, now.AddDate(0, 0, -30))
	return itemID, merged, nil
}

func (s *Server) handleCreateItem(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	listID := r.PathValue("listId")
	familyID, err := s.listFamilyID(listID)
	if err != nil {
		writeError(w, http.StatusNotFound, "Liste introuvable")
		return
	}
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}

	var req struct {
		Name           string `json:"name"`
		Quantity       string `json:"quantity"`
		Unit           string `json:"unit"`
		Category       string `json:"category"`
		Note           string `json:"note"`
		AllowDuplicate bool   `json:"allowDuplicate"`
		RequestID      string `json:"requestId"`
		Barcode        string `json:"barcode"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Données invalides")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if req.Name == "" {
		writeError(w, http.StatusBadRequest, "Le nom de l'article est requis")
		return
	}
	if strings.TrimSpace(req.Quantity) == "" {
		req.Quantity = "1"
	}
	if strings.TrimSpace(req.Category) == "" {
		req.Category = "Autre"
	}

	id, merged, err := s.createItemOnce(
		strings.TrimSpace(req.RequestID), listID, uid, req.Name, strings.TrimSpace(req.Quantity),
		strings.TrimSpace(req.Unit), strings.TrimSpace(req.Category),
		strings.TrimSpace(req.Note), req.AllowDuplicate,
	)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible d'ajouter l'article")
		return
	}
	if req.Barcode != "" {
		s.rememberBarcode(familyID, req.Barcode, req.Name, strings.TrimSpace(req.Category))
	}

	item, err := s.getItemByID(id)
	if errors.Is(err, sql.ErrNoRows) {
		// Ajout déjà traité, puis article supprimé entre-temps.
		writeError(w, http.StatusGone, "Article supprimé depuis")
		return
	}
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Impossible de relire l'article")
		return
	}

	s.hub.Broadcast(models.WSEvent{
		Type:     "items_updated",
		FamilyID: familyID,
		ListID:   listID,
		ItemID:   id,
	})

	status := http.StatusCreated
	if merged {
		status = http.StatusOK
	}
	writeJSON(w, status, map[string]any{
		"item":   item,
		"merged": merged,
		// Flatten core fields for backwards compatibility
		"id":            item.ID,
		"listId":        item.ListID,
		"name":          item.Name,
		"quantity":      item.Quantity,
		"unit":          item.Unit,
		"category":      item.Category,
		"note":          item.Note,
		"isChecked":     item.IsChecked,
		"addedBy":       item.AddedBy,
		"addedByName":   item.AddedByName,
		"addedByColor":  item.AddedByColor,
		"checkedBy":     item.CheckedBy,
		"checkedByName": item.CheckedByName,
		"isMissing":     item.IsMissing,
		"missingBy":     item.MissingBy,
		"missingByName": item.MissingByName,
		"photoId":       item.PhotoID,
		"createdAt":     item.CreatedAt,
		"updatedAt":     item.UpdatedAt,
	})
}

func (s *Server) handleBatchCreateItems(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	listID := r.PathValue("listId")
	familyID, err := s.listFamilyID(listID)
	if err != nil {
		writeError(w, http.StatusNotFound, "Liste introuvable")
		return
	}
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}

	var req struct {
		Items []struct {
			Name     string `json:"name"`
			Quantity string `json:"quantity"`
			Unit     string `json:"unit"`
			Category string `json:"category"`
			Note     string `json:"note"`
		} `json:"items"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Données invalides")
		return
	}

	added := 0
	merged := 0
	for _, it := range req.Items {
		name := strings.TrimSpace(it.Name)
		if name == "" {
			continue
		}
		qty := strings.TrimSpace(it.Quantity)
		if qty == "" {
			qty = "1"
		}
		cat := strings.TrimSpace(it.Category)
		if cat == "" {
			cat = "Autre"
		}
		_, wasMerged, err := s.insertOrMergeItem(listID, uid, name, qty, strings.TrimSpace(it.Unit), cat, strings.TrimSpace(it.Note), false)
		if err != nil {
			continue
		}
		if wasMerged {
			merged++
		} else {
			added++
		}
	}

	s.hub.Broadcast(models.WSEvent{Type: "items_updated", FamilyID: familyID, ListID: listID})
	writeJSON(w, http.StatusCreated, map[string]int{"added": added, "merged": merged})
}

func (s *Server) handleUpdateItem(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	itemID := r.PathValue("itemId")

	var listID, familyID, oldName string
	err := s.db.QueryRow(`
		SELECT i.list_id, l.family_id, i.name
		FROM shopping_items i
		JOIN shopping_lists l ON l.id = i.list_id
		WHERE i.id = ?
	`, itemID).Scan(&listID, &familyID, &oldName)
	if err != nil {
		writeError(w, http.StatusNotFound, "Article introuvable")
		return
	}
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}

	var req struct {
		Name      *string `json:"name"`
		Quantity  *string `json:"quantity"`
		Unit      *string `json:"unit"`
		Category  *string `json:"category"`
		Note      *string `json:"note"`
		IsChecked *bool   `json:"isChecked"`
		IsMissing *bool   `json:"isMissing"`
	}
	if err := decodeJSON(w, r, &req); err != nil {
		writeError(w, http.StatusBadRequest, "Données invalides")
		return
	}

	now := time.Now().UTC()
	if req.Name != nil {
		name := strings.TrimSpace(*req.Name)
		if name != "" {
			_, _ = s.db.Exec(`UPDATE shopping_items SET name = ?, updated_at = ? WHERE id = ?`, name, now, itemID)
			if !strings.EqualFold(name, oldName) {
				s.copyPhoto(familyID, oldName, name)
			}
		}
	}
	if req.Quantity != nil {
		_, _ = s.db.Exec(`UPDATE shopping_items SET quantity = ?, updated_at = ? WHERE id = ?`, strings.TrimSpace(*req.Quantity), now, itemID)
	}
	if req.Unit != nil {
		_, _ = s.db.Exec(`UPDATE shopping_items SET unit = ?, updated_at = ? WHERE id = ?`, strings.TrimSpace(*req.Unit), now, itemID)
	}
	if req.Category != nil {
		_, _ = s.db.Exec(`UPDATE shopping_items SET category = ?, updated_at = ? WHERE id = ?`, strings.TrimSpace(*req.Category), now, itemID)
	}
	if req.Note != nil {
		_, _ = s.db.Exec(`UPDATE shopping_items SET note = ?, updated_at = ? WHERE id = ?`, strings.TrimSpace(*req.Note), now, itemID)
	}
	if req.IsChecked != nil {
		if *req.IsChecked {
			_, _ = s.db.Exec(`UPDATE shopping_items SET is_checked = 1, checked_by = ?, missing_by = NULL, updated_at = ? WHERE id = ?`, uid, now, itemID)
		} else {
			_, _ = s.db.Exec(`UPDATE shopping_items SET is_checked = 0, checked_by = NULL, updated_at = ? WHERE id = ?`, now, itemID)
		}
	}
	if req.IsMissing != nil {
		if *req.IsMissing {
			_, _ = s.db.Exec(`UPDATE shopping_items SET missing_by = ?, is_checked = 0, checked_by = NULL, updated_at = ? WHERE id = ?`, uid, now, itemID)
		} else {
			_, _ = s.db.Exec(`UPDATE shopping_items SET missing_by = NULL, updated_at = ? WHERE id = ?`, now, itemID)
		}
	}

	item, err := s.getItemByID(itemID)
	if err != nil {
		writeError(w, http.StatusInternalServerError, "Erreur de lecture")
		return
	}
	if req.Name != nil || req.Category != nil {
		s.rememberProduct(familyID, item.Name, item.Category, item.Unit)
		if s.renameBarcodes(familyID, oldName, item.Name, item.Category) {
			s.renamePantryItem(familyID, oldName, item.Name)
		}
	}

	s.hub.Broadcast(models.WSEvent{
		Type:     "items_updated",
		FamilyID: familyID,
		ListID:   listID,
		ItemID:   itemID,
	})

	writeJSON(w, http.StatusOK, item)
}

func (s *Server) handleDeleteItem(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	itemID := r.PathValue("itemId")

	var listID, familyID string
	err := s.db.QueryRow(`
		SELECT i.list_id, l.family_id
		FROM shopping_items i
		JOIN shopping_lists l ON l.id = i.list_id
		WHERE i.id = ?
	`, itemID).Scan(&listID, &familyID)
	if err != nil {
		writeError(w, http.StatusNotFound, "Article introuvable")
		return
	}
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}

	_, _ = s.db.Exec(`DELETE FROM shopping_items WHERE id = ?`, itemID)

	s.hub.Broadcast(models.WSEvent{
		Type:     "items_updated",
		FamilyID: familyID,
		ListID:   listID,
		ItemID:   itemID,
	})

	writeJSON(w, http.StatusOK, map[string]bool{"deleted": true})
}

func (s *Server) handleClearCheckedItems(w http.ResponseWriter, r *http.Request) {
	uid := currentUserID(r)
	listID := r.PathValue("listId")
	familyID, err := s.listFamilyID(listID)
	if err != nil {
		writeError(w, http.StatusNotFound, "Liste introuvable")
		return
	}
	if !s.isFamilyMember(familyID, uid) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}

	_, _ = s.db.Exec(`DELETE FROM shopping_items WHERE list_id = ? AND is_checked = 1`, listID)

	s.hub.Broadcast(models.WSEvent{
		Type:     "items_updated",
		FamilyID: familyID,
		ListID:   listID,
	})

	writeJSON(w, http.StatusOK, map[string]bool{"cleared": true})
}

func (s *Server) getItemByID(itemID string) (*models.ShoppingItem, error) {
	var it models.ShoppingItem
	var isChecked int
	err := s.db.QueryRow(`
		SELECT i.id, i.list_id, i.name, i.quantity, i.unit, i.category, i.note, i.is_checked,
		       i.added_by, au.name, au.avatar_color,
		       i.checked_by, cu.name, i.missing_by, mu.name,
		       i.created_at, i.updated_at
		FROM shopping_items i
		JOIN users au ON au.id = i.added_by
		LEFT JOIN users cu ON cu.id = i.checked_by
		LEFT JOIN users mu ON mu.id = i.missing_by
		WHERE i.id = ?
	`, itemID).Scan(
		&it.ID, &it.ListID, &it.Name, &it.Quantity, &it.Unit, &it.Category, &it.Note, &isChecked,
		&it.AddedBy, &it.AddedByName, &it.AddedByColor,
		&it.CheckedBy, &it.CheckedByName, &it.MissingBy, &it.MissingByName,
		&it.CreatedAt, &it.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, sql.ErrNoRows) {
			return nil, err
		}
		return nil, err
	}
	it.IsChecked = isChecked == 1
	it.IsMissing = it.MissingBy != nil
	if familyID, err := s.listFamilyID(it.ListID); err == nil {
		one := []models.ShoppingItem{it}
		s.fillPhotos(familyID, one)
		it = one[0]
	}
	return &it, nil
}

// --- WebSocket ---

var upgrader = websocket.Upgrader{
	CheckOrigin: func(r *http.Request) bool { return true },
}

func (s *Server) handleWS(w http.ResponseWriter, r *http.Request) {
	tokenStr := r.URL.Query().Get("token")
	familyID := r.URL.Query().Get("familyId")
	if tokenStr == "" || familyID == "" {
		writeError(w, http.StatusBadRequest, "token et familyId requis")
		return
	}

	claims, err := auth.ParseToken(s.secret, tokenStr)
	if err != nil {
		writeError(w, http.StatusUnauthorized, "Token invalide")
		return
	}
	if !s.isFamilyMember(familyID, claims.UserID) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}

	conn, err := upgrader.Upgrade(w, r, nil)
	if err != nil {
		return
	}

	client := &ws.Client{
		FamilyID: familyID,
		UserID:   claims.UserID,
		Conn:     conn,
	}
	s.hub.Register(client)
	defer s.hub.Unregister(client)

	for {
		if _, _, err := conn.ReadMessage(); err != nil {
			break
		}
	}
}
