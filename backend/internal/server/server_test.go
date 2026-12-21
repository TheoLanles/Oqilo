package server

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"

	"oqilo-backend/internal/db"
)

func newTestServer(t *testing.T) *Server {
	t.Helper()
	dbPath := filepath.Join(t.TempDir(), "test.db")
	database, err := db.Open(dbPath)
	if err != nil {
		t.Fatalf("open db: %v", err)
	}
	t.Cleanup(func() { _ = database.Close() })
	return New(database, "test-secret")
}

func doJSON(t *testing.T, h http.Handler, method, path, token string, body any) *httptest.ResponseRecorder {
	t.Helper()
	var buf bytes.Buffer
	if body != nil {
		if err := json.NewEncoder(&buf).Encode(body); err != nil {
			t.Fatalf("encode body: %v", err)
		}
	}
	req := httptest.NewRequest(method, path, &buf)
	req.Header.Set("Content-Type", "application/json")
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	req.RemoteAddr = "127.0.0.1:12345"
	rr := httptest.NewRecorder()
	h.ServeHTTP(rr, req)
	return rr
}

func TestAuthProfileFamilyAndListFlows(t *testing.T) {
	srv := newTestServer(t)
	h := srv.Handler()

	// Register user A
	rr := doJSON(t, h, "POST", "/api/auth/register", "", map[string]string{
		"name":        "Alice",
		"email":       "alice@example.com",
		"password":    "secret123",
		"avatarColor": "#15803D",
	})
	if rr.Code != http.StatusCreated {
		t.Fatalf("register alice: got %d (%s)", rr.Code, rr.Body.String())
	}
	var authA struct {
		Token string `json:"token"`
		User  struct {
			ID        string `json:"id"`
			AvatarURL string `json:"avatarUrl"`
		} `json:"user"`
	}
	_ = json.Unmarshal(rr.Body.Bytes(), &authA)
	if authA.User.AvatarURL == "" {
		t.Fatalf("expected gravatar URL on user")
	}

	// Update profile & password
	rr = doJSON(t, h, "PATCH", "/api/auth/me", authA.Token, map[string]string{"name": "Alice M."})
	if rr.Code != http.StatusOK {
		t.Fatalf("update me: got %d (%s)", rr.Code, rr.Body.String())
	}
	rr = doJSON(t, h, "POST", "/api/auth/password", authA.Token, map[string]string{
		"currentPassword": "secret123",
		"newPassword":     "newsecret456",
	})
	if rr.Code != http.StatusOK {
		t.Fatalf("change password: got %d (%s)", rr.Code, rr.Body.String())
	}

	// Create family
	rr = doJSON(t, h, "POST", "/api/families", authA.Token, map[string]string{"name": "Famille A"})
	if rr.Code != http.StatusCreated {
		t.Fatalf("create family: got %d (%s)", rr.Code, rr.Body.String())
	}
	var fam struct {
		ID         string `json:"id"`
		InviteCode string `json:"inviteCode"`
	}
	_ = json.Unmarshal(rr.Body.Bytes(), &fam)

	// Regenerate invite code
	rr = doJSON(t, h, "POST", "/api/families/"+fam.ID+"/invite-code", authA.Token, nil)
	if rr.Code != http.StatusOK {
		t.Fatalf("regen code: got %d (%s)", rr.Code, rr.Body.String())
	}
	var regen struct {
		InviteCode string `json:"inviteCode"`
	}
	_ = json.Unmarshal(rr.Body.Bytes(), &regen)
	if regen.InviteCode == "" {
		t.Fatalf("expected regenerated invite code")
	}

	// Register user B and join family
	rr = doJSON(t, h, "POST", "/api/auth/register", "", map[string]string{
		"name":     "Bob",
		"email":    "bob@example.com",
		"password": "password123",
	})
	if rr.Code != http.StatusCreated {
		t.Fatalf("register bob: got %d", rr.Code)
	}
	var authB struct {
		Token string `json:"token"`
		User  struct {
			ID string `json:"id"`
		} `json:"user"`
	}
	_ = json.Unmarshal(rr.Body.Bytes(), &authB)

	rr = doJSON(t, h, "POST", "/api/families/join", authB.Token, map[string]string{"inviteCode": regen.InviteCode})
	if rr.Code != http.StatusOK {
		t.Fatalf("bob join: got %d (%s)", rr.Code, rr.Body.String())
	}

	// Get default list and rename it
	rr = doJSON(t, h, "GET", "/api/families/"+fam.ID+"/lists", authA.Token, nil)
	var lists []struct {
		ID string `json:"id"`
	}
	_ = json.Unmarshal(rr.Body.Bytes(), &lists)
	if len(lists) == 0 {
		t.Fatalf("expected starter list")
	}
	listID := lists[0].ID

	rr = doJSON(t, h, "PATCH", "/api/lists/"+listID, authA.Token, map[string]string{"name": "Semaine", "color": "#2563EB"})
	if rr.Code != http.StatusOK {
		t.Fatalf("rename list: got %d (%s)", rr.Code, rr.Body.String())
	}

	// Add item twice -> verify merge
	rr = doJSON(t, h, "POST", "/api/lists/"+listID+"/items", authA.Token, map[string]string{
		"name": "Tomates", "quantity": "2", "unit": "kg", "category": "Fruits & Légumes", "note": "bio",
	})
	if rr.Code != http.StatusCreated {
		t.Fatalf("create item: got %d (%s)", rr.Code, rr.Body.String())
	}
	rr = doJSON(t, h, "POST", "/api/lists/"+listID+"/items", authB.Token, map[string]string{
		"name": "tomates", "quantity": "1.5", "unit": "kg", "category": "Fruits & Légumes",
	})
	if rr.Code != http.StatusOK {
		t.Fatalf("merge item expected 200, got %d (%s)", rr.Code, rr.Body.String())
	}
	var mergedResp struct {
		Merged   bool   `json:"merged"`
		Quantity string `json:"quantity"`
		ID       string `json:"id"`
	}
	_ = json.Unmarshal(rr.Body.Bytes(), &mergedResp)
	if !mergedResp.Merged || mergedResp.Quantity != "3.5" {
		t.Fatalf("expected merged qty 3.5, got merged=%v qty=%s", mergedResp.Merged, mergedResp.Quantity)
	}

	// Batch add
	rr = doJSON(t, h, "POST", "/api/lists/"+listID+"/items/batch", authA.Token, map[string]any{
		"items": []map[string]string{
			{"name": "Lait", "quantity": "2", "unit": "L", "category": "Frais & Crèmerie"},
			{"name": "Pain", "quantity": "1", "category": "Boulangerie"},
		},
	})
	if rr.Code != http.StatusCreated {
		t.Fatalf("batch create: got %d (%s)", rr.Code, rr.Body.String())
	}

	// Suggestions
	rr = doJSON(t, h, "GET", "/api/families/"+fam.ID+"/suggestions?q=tom", authA.Token, nil)
	if rr.Code != http.StatusOK {
		t.Fatalf("suggestions: got %d", rr.Code)
	}
	var sugs []map[string]string
	_ = json.Unmarshal(rr.Body.Bytes(), &sugs)
	if len(sugs) != 1 {
		t.Fatalf("expected 1 suggestion, got %d", len(sugs))
	}

	// Category order
	rr = doJSON(t, h, "PUT", "/api/families/"+fam.ID+"/category-order", authA.Token, map[string][]string{
		"order": {"Boulangerie", "Frais & Crèmerie"},
	})
	if rr.Code != http.StatusOK {
		t.Fatalf("set order: got %d", rr.Code)
	}
	rr = doJSON(t, h, "GET", "/api/families/"+fam.ID+"/category-order", authB.Token, nil)
	if rr.Code != http.StatusOK {
		t.Fatalf("get order: got %d", rr.Code)
	}

	// Check & uncheck all
	rr = doJSON(t, h, "PATCH", "/api/items/"+mergedResp.ID, authA.Token, map[string]bool{"isChecked": true})
	if rr.Code != http.StatusOK {
		t.Fatalf("check item: got %d", rr.Code)
	}
	rr = doJSON(t, h, "POST", "/api/lists/"+listID+"/uncheck-all", authA.Token, nil)
	if rr.Code != http.StatusOK {
		t.Fatalf("uncheck all: got %d", rr.Code)
	}

	// Duplicate list
	rr = doJSON(t, h, "POST", "/api/lists/"+listID+"/duplicate", authA.Token, map[string]string{"name": "Semaine 2"})
	if rr.Code != http.StatusCreated {
		t.Fatalf("duplicate list: got %d (%s)", rr.Code, rr.Body.String())
	}

	// Admin removes Bob
	rr = doJSON(t, h, "DELETE", "/api/families/"+fam.ID+"/members/"+authB.User.ID, authA.Token, nil)
	if rr.Code != http.StatusOK {
		t.Fatalf("remove member: got %d (%s)", rr.Code, rr.Body.String())
	}

	// Alice deletes her account (re-creates/cleans up empty family)
	rr = doJSON(t, h, "DELETE", "/api/auth/me", authA.Token, nil)
	if rr.Code != http.StatusOK {
		t.Fatalf("delete account: got %d (%s)", rr.Code, rr.Body.String())
	}
}

func TestCreateItemRetryIsIdempotent(t *testing.T) {
	h := newTestServer(t).Handler()
	decode := func(rr *httptest.ResponseRecorder, want int, dst any) {
		t.Helper()
		if rr.Code != want {
			t.Fatalf("got %d, want %d (%s)", rr.Code, want, rr.Body.String())
		}
		_ = json.Unmarshal(rr.Body.Bytes(), dst)
	}
	var session struct {
		Token string `json:"token"`
	}
	decode(doJSON(t, h, "POST", "/api/auth/register", "", map[string]string{
		"name": "Zoé", "email": "zoe@example.com", "password": "secret123",
	}), http.StatusCreated, &session)
	var fam, list struct {
		ID string `json:"id"`
	}
	decode(doJSON(t, h, "POST", "/api/families", session.Token, map[string]string{"name": "F"}), http.StatusCreated, &fam)
	decode(doJSON(t, h, "POST", "/api/families/"+fam.ID+"/lists", session.Token, map[string]string{"name": "L"}), http.StatusCreated, &list)

	type created struct {
		ID       string `json:"id"`
		Quantity string `json:"quantity"`
	}
	add := func(requestID string, want int) created {
		t.Helper()
		var c created
		decode(doJSON(t, h, "POST", "/api/lists/"+list.ID+"/items", session.Token, map[string]string{
			"name": "Tomates", "quantity": "1", "unit": "kg", "requestId": requestID,
		}), want, &c)
		return c
	}

	first := add("r1", http.StatusCreated)
	if retry := add("r1", http.StatusCreated); retry != first {
		t.Fatalf("retry changed the item: %+v then %+v", first, retry)
	}
	if merged := add("r2", http.StatusOK); merged.ID != first.ID || merged.Quantity != "2" {
		t.Fatalf("new request should merge to 2: %+v", merged)
	}
	if replay := add("r2", http.StatusCreated); replay.Quantity != "2" {
		t.Fatalf("merge replayed: %+v", replay)
	}

	decode(doJSON(t, h, "DELETE", "/api/items/"+first.ID, session.Token, nil), http.StatusOK, nil)
	add("r1", http.StatusGone)
}

func TestUsualsSurviveClearedBasket(t *testing.T) {
	srv := newTestServer(t)
	h := srv.Handler()
	post := func(token, path string, body any) map[string]any {
		t.Helper()
		rr := doJSON(t, h, "POST", path, token, body)
		if rr.Code >= 300 {
			t.Fatalf("%s: got %d (%s)", path, rr.Code, rr.Body.String())
		}
		var out map[string]any
		_ = json.Unmarshal(rr.Body.Bytes(), &out)
		return out
	}
	names := func(token, path string) []string {
		t.Helper()
		rr := doJSON(t, h, "GET", path, token, nil)
		if rr.Code != http.StatusOK {
			t.Fatalf("%s: got %d (%s)", path, rr.Code, rr.Body.String())
		}
		var products []struct {
			Name string `json:"name"`
		}
		_ = json.Unmarshal(rr.Body.Bytes(), &products)
		out := []string{}
		for _, p := range products {
			out = append(out, p.Name)
		}
		return out
	}

	token := post("", "/api/auth/register", map[string]string{
		"name": "Zoé", "email": "zoe@example.com", "password": "secret123",
	})["token"].(string)
	family := "/api/families/" + post(token, "/api/families", map[string]string{"name": "F"})["id"].(string)
	list := "/api/lists/" + post(token, family+"/lists", map[string]string{"name": "L"})["id"].(string)

	post(token, list+"/items", map[string]string{"name": "Éclairs"})
	item := post(token, list+"/items", map[string]string{"name": "éclairs", "unit": "paquet"})["id"].(string)
	if got := names(token, family+"/usuals"); len(got) != 0 {
		t.Fatalf("added twice the same day should not be usual: %v", got)
	}

	// Un autre jour
	if _, err := srv.db.Exec(`UPDATE family_products SET last_day = '2020-01-01'`); err != nil {
		t.Fatal(err)
	}
	post(token, list+"/items", map[string]string{"name": "Éclairs"})
	if rr := doJSON(t, h, "DELETE", "/api/items/"+item, token, nil); rr.Code != http.StatusOK {
		t.Fatalf("delete: %d", rr.Code)
	}
	if got := names(token, family+"/usuals"); len(got) != 1 || got[0] != "Éclairs" {
		t.Fatalf("usuals: %v", got)
	}
	if got := names(token, family+"/suggestions?q=%C3%89CL"); len(got) != 1 {
		t.Fatalf("suggestions: %v", got)
	}
}
