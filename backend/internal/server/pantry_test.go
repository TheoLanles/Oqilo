package server

import (
	"encoding/json"
	"net/http"
	"testing"

	"oqilo-backend/internal/models"
)

func TestPantry(t *testing.T) {
	srv := newTestServer(t)
	h := srv.Handler()
	call := func(token, method, path string, body any, want int, dst any) {
		t.Helper()
		rr := doJSON(t, h, method, path, token, body)
		if rr.Code != want {
			t.Fatalf("%s %s: got %d, want %d (%s)", method, path, rr.Code, want, rr.Body.String())
		}
		if dst != nil {
			_ = json.Unmarshal(rr.Body.Bytes(), dst)
		}
	}
	register := func(name string) string {
		var auth models.AuthResponse
		call("", "POST", "/api/auth/register", map[string]string{
			"name": name, "email": name + "@example.com", "password": "secret123",
		}, http.StatusCreated, &auth)
		return auth.Token
	}
	alice, eve := register("alice"), register("eve")
	var fam models.Family
	call(alice, "POST", "/api/families", map[string]string{"name": "F"}, http.StatusCreated, &fam)
	pantry := "/api/families/" + fam.ID + "/pantry"
	change := func(name string, delta int, barcode string) (it models.PantryItem) {
		t.Helper()
		call(alice, "POST", pantry, map[string]any{
			"name": name, "category": "Épicerie", "delta": delta, "barcode": barcode,
		}, http.StatusOK, &it)
		return it
	}

	call(eve, "GET", pantry, nil, http.StatusForbidden, nil)
	call(eve, "POST", pantry, map[string]any{"name": "x", "delta": 1}, http.StatusForbidden, nil)
	call(alice, "POST", pantry, map[string]any{"name": " ", "delta": 1}, http.StatusBadRequest, nil)

	first := change("Pâtes", 1, "3270000000001")
	// Même produit écrit autrement, y compris avec une majuscule accentuée.
	if it := change("PÂTES", 2, ""); it.ID != first.ID || it.Quantity != 3 || it.Name != "Pâtes" {
		t.Fatalf("same product should be reused: %+v", it)
	}
	if it := change("Pâtes", -5, ""); it.Quantity != 0 {
		t.Fatalf("quantity must not go below zero: %+v", it)
	}
	if it := change("Huile", -1, ""); it.Quantity != 0 {
		t.Fatalf("a finished unknown product starts at zero: %+v", it)
	}

	call(eve, "PATCH", "/api/pantry/"+first.ID, map[string]any{"quantity": 9}, http.StatusForbidden, nil)
	call(alice, "PATCH", "/api/pantry/"+first.ID, map[string]any{"name": "huile"}, http.StatusConflict, nil)
	var renamed models.PantryItem
	call(alice, "PATCH", "/api/pantry/"+first.ID, map[string]any{"name": "Coquillettes", "quantity": 4}, http.StatusOK, &renamed)
	if renamed.Name != "Coquillettes" || renamed.Quantity != 4 || renamed.Category != "Épicerie" {
		t.Fatalf("renamed: %+v", renamed)
	}
	var scanned barcodeProduct
	call(alice, "GET", "/api/families/"+fam.ID+"/barcodes/3270000000001", nil, http.StatusOK, &scanned)
	if scanned.Source != "family" || scanned.Name != "Coquillettes" {
		t.Fatalf("barcode should follow the pantry name: %+v", scanned)
	}

	call(eve, "DELETE", "/api/pantry/"+first.ID, nil, http.StatusForbidden, nil)
	call(alice, "DELETE", "/api/pantry/"+first.ID, nil, http.StatusOK, nil)
	var items []models.PantryItem
	call(alice, "GET", pantry, nil, http.StatusOK, &items)
	if len(items) != 1 || items[0].Name != "Huile" {
		t.Fatalf("pantry: %+v", items)
	}
}

// Renommer un article sur la liste doit garder le code-barres et le placard d'accord.
func TestRenamingItemKeepsPantryInStep(t *testing.T) {
	srv := newTestServer(t)
	h := srv.Handler()
	var auth models.AuthResponse
	var fam models.Family
	var list models.ShoppingList
	var item models.ShoppingItem
	step := func(method, path string, body any, dst any) {
		t.Helper()
		rr := doJSON(t, h, method, path, auth.Token, body)
		if rr.Code >= 300 {
			t.Fatalf("%s %s: %d %s", method, path, rr.Code, rr.Body.String())
		}
		_ = json.Unmarshal(rr.Body.Bytes(), dst)
	}
	step("POST", "/api/auth/register", map[string]string{"name": "a", "email": "a@example.com", "password": "secret123"}, &auth)
	step("POST", "/api/families", map[string]string{"name": "F"}, &fam)
	step("POST", "/api/families/"+fam.ID+"/lists", map[string]string{"name": "L"}, &list)
	pantry := "/api/families/" + fam.ID + "/pantry"
	var stocked models.PantryItem
	step("POST", pantry, map[string]any{"name": "Isabelle", "delta": 2, "barcode": "3274080005003"}, &stocked)
	step("POST", pantry, map[string]any{"name": "Riz", "delta": 1}, &stocked)
	for _, name := range []string{"Isabelle", "Riz"} {
		step("POST", "/api/lists/"+list.ID+"/items", map[string]string{"name": name}, &item)
		step("PATCH", "/api/items/"+item.ID, map[string]string{"name": name + " bis"}, &item)
	}
	var items []models.PantryItem
	step("GET", pantry, nil, &items)
	// Riz n'a pas de code-barres : renommer un article ponctuel ne touche pas au placard.
	if len(items) != 2 || items[0].Name != "Isabelle bis" || items[1].Name != "Riz" {
		t.Fatalf("pantry: %+v", items)
	}
}
