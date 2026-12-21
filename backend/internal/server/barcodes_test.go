package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"oqilo-backend/internal/models"
)

func TestBarcodeLookup(t *testing.T) {
	calls := 0
	catalog := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		calls++
		switch {
		case strings.Contains(r.URL.Path, "3274080005003"):
			_, _ = w.Write([]byte(`{"status":1,"product":{"product_name_fr":"isabelle","generic_name_fr":"Eau De Source","brands":"Cristaline,Autre","quantity":"1500 ml","product_type":"food","categories_tags":["en:beverages","en:waters"]}}`))
		case strings.Contains(r.URL.Path, "5000000000000"):
			w.WriteHeader(http.StatusBadGateway)
		default:
			w.WriteHeader(http.StatusNotFound)
		}
	}))
	defer catalog.Close()

	srv := newTestServer(t)
	srv.productAPI = catalog.URL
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
	var list models.ShoppingList
	call(alice, "POST", "/api/families/"+fam.ID+"/lists", map[string]string{"name": "L"}, http.StatusCreated, &list)

	scan := func(code string) (p barcodeProduct) {
		t.Helper()
		call(alice, "GET", "/api/families/"+fam.ID+"/barcodes/"+code, nil, http.StatusOK, &p)
		return p
	}

	call(eve, "GET", "/api/families/"+fam.ID+"/barcodes/3274080005003", nil, http.StatusForbidden, nil)
	call(alice, "GET", "/api/families/"+fam.ID+"/barcodes/12ab", nil, http.StatusBadRequest, nil)
	if calls != 0 {
		t.Fatal("refused requests must not reach the catalog")
	}

	if p := scan("3274080005003"); p.Source != "catalog" || p.Name != "Isabelle" ||
		p.Category != "Boissons" || p.Detail != "Eau De Source, Cristaline, 1500 ml" {
		t.Fatalf("catalog product: %+v", p)
	}
	if p := scan("4000000000000"); p.Source != "unknown" || p.Name != "" {
		t.Fatalf("unknown product: %+v", p)
	}
	if p := scan("5000000000000"); p.Source != "unavailable" {
		t.Fatalf("catalog down: %+v", p)
	}

	// La famille corrige le nom : le scan suivant n'interroge plus la base.
	var item models.ShoppingItem
	call(alice, "POST", "/api/lists/"+list.ID+"/items", map[string]string{
		"name": "Eau plate", "category": "Boissons", "barcode": "3274080005003",
	}, http.StatusCreated, &item)
	before := calls
	if p := scan("3274080005003"); p.Source != "family" || p.Name != "Eau plate" || calls != before {
		t.Fatalf("family product: %+v (%d calls)", p, calls-before)
	}
	call(alice, "PATCH", "/api/items/"+item.ID, map[string]string{"name": "Eau de source"}, http.StatusOK, nil)
	if p := scan("3274080005003"); p.Name != "Eau de source" || p.Category != "Boissons" {
		t.Fatalf("renamed product: %+v", p)
	}

	// Un code UPC à 12 chiffres et sa forme à 13 chiffres désignent le même paquet.
	call(alice, "POST", "/api/lists/"+list.ID+"/items", map[string]string{
		"name": "Ketchup", "barcode": "012345678905",
	}, http.StatusCreated, nil)
	if p := scan("0012345678905"); p.Name != "Ketchup" {
		t.Fatalf("upc product: %+v", p)
	}

	// Étiquette au poids : jamais mémorisée ni cherchée.
	before = calls
	call(alice, "POST", "/api/lists/"+list.ID+"/items", map[string]string{
		"name": "Jambon", "barcode": "2123456012345",
	}, http.StatusCreated, nil)
	if p := scan("2123456012345"); p.Source != "unknown" || calls != before {
		t.Fatalf("store label: %+v", p)
	}
}

func TestAisleFor(t *testing.T) {
	cases := []struct {
		productType, tags, want string
	}{
		{"food", "en:plant-based-foods-and-beverages en:plant-based-foods en:pastas", "Épicerie"},
		{"food", "en:beverages en:fruit-juices", "Boissons"},
		{"food", "en:meals en:frozen-foods en:frozen-pizzas", "Surgelés"},
		{"food", "en:dairies en:yogurts", "Frais & Crèmerie"},
		{"food", "en:canned-foods en:fishes en:canned-fishes", "Épicerie"},
		{"food", "en:meats en:chickens", "Boucherie & Poisson"},
		{"food", "en:beverages-and-beverages-preparations en:coffees", "Épicerie"},
		{"beauty", "en:shampoos", "Hygiène"},
		{"product", "", "Maison"},
		{"food", "", ""},
	}
	for _, c := range cases {
		if got := aisleFor(c.productType, strings.Fields(c.tags)); got != c.want {
			t.Errorf("%s: got %q, want %q", c.tags, got, c.want)
		}
	}
}
