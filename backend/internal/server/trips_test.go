package server

import (
	"encoding/json"
	"net/http"
	"testing"
	"time"

	"oqilo-backend/internal/models"
)

func TestShoppingTrip(t *testing.T) {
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
	alice, bob, eve := register("alice"), register("bob"), register("eve")

	var fam models.Family
	call(alice, "POST", "/api/families", map[string]string{"name": "F"}, http.StatusCreated, &fam)
	call(bob, "POST", "/api/families/join", map[string]string{"inviteCode": fam.InviteCode}, http.StatusOK, nil)
	var l1, l2 models.ShoppingList
	call(alice, "POST", "/api/families/"+fam.ID+"/lists", map[string]string{"name": "L1"}, http.StatusCreated, &l1)
	call(alice, "POST", "/api/families/"+fam.ID+"/lists", map[string]string{"name": "L2"}, http.StatusCreated, &l2)

	shoppers := func() map[string][]models.Shopper {
		t.Helper()
		var lists []models.ShoppingList
		call(bob, "GET", "/api/families/"+fam.ID+"/lists", nil, http.StatusOK, &lists)
		out := map[string][]models.Shopper{}
		for _, l := range lists {
			out[l.ID] = l.Shoppers
		}
		return out
	}

	call(eve, "PUT", "/api/lists/"+l1.ID+"/trip", nil, http.StatusForbidden, nil)
	call(alice, "PUT", "/api/lists/"+l1.ID+"/trip", nil, http.StatusOK, nil)
	first := shoppers()[l1.ID]
	if len(first) != 1 || first[0].Name != "alice" {
		t.Fatalf("bob should see alice shopping: %+v", first)
	}
	call(alice, "PUT", "/api/lists/"+l1.ID+"/trip", nil, http.StatusOK, nil)
	if again := shoppers()[l1.ID]; !again[0].StartedAt.Equal(first[0].StartedAt) {
		t.Fatalf("a retried start must keep its time")
	}

	call(alice, "PUT", "/api/lists/"+l2.ID+"/trip", nil, http.StatusOK, nil)
	if got := shoppers(); len(got[l1.ID]) != 0 || len(got[l2.ID]) != 1 {
		t.Fatalf("a new trip should replace the previous one: %+v", got)
	}

	call(alice, "DELETE", "/api/lists/"+l2.ID+"/trip", nil, http.StatusOK, nil)
	if got := shoppers(); len(got[l2.ID]) != 0 {
		t.Fatalf("trip should have ended: %+v", got)
	}

	call(alice, "PUT", "/api/lists/"+l1.ID+"/trip", nil, http.StatusOK, nil)
	old := time.Now().Add(-tripDuration - time.Minute).UnixMilli()
	if _, err := srv.db.Exec(`UPDATE shopping_trips SET started_at = ?`, old); err != nil {
		t.Fatal(err)
	}
	if got := shoppers(); len(got[l1.ID]) != 0 {
		t.Fatalf("a forgotten trip should expire: %+v", got)
	}
}

func TestMissingItem(t *testing.T) {
	srv := newTestServer(t)
	h := srv.Handler()
	var alice, bob models.AuthResponse
	var fam models.Family
	var list models.ShoppingList
	var item models.ShoppingItem
	step := func(token, method, path string, body, dst any) {
		t.Helper()
		rr := doJSON(t, h, method, path, token, body)
		if rr.Code >= 300 {
			t.Fatalf("%s %s: %d %s", method, path, rr.Code, rr.Body.String())
		}
		if dst != nil {
			_ = json.Unmarshal(rr.Body.Bytes(), dst)
		}
	}
	step("", "POST", "/api/auth/register", map[string]string{"name": "alice", "email": "a@example.com", "password": "secret123"}, &alice)
	step("", "POST", "/api/auth/register", map[string]string{"name": "bob", "email": "b@example.com", "password": "secret123"}, &bob)
	step(alice.Token, "POST", "/api/families", map[string]string{"name": "F"}, &fam)
	step(bob.Token, "POST", "/api/families/join", map[string]string{"inviteCode": fam.InviteCode}, nil)
	step(alice.Token, "POST", "/api/families/"+fam.ID+"/lists", map[string]string{"name": "L"}, &list)
	step(alice.Token, "POST", "/api/lists/"+list.ID+"/items", map[string]string{"name": "Comté"}, &item)

	read := func() models.ShoppingItem {
		t.Helper()
		var items []models.ShoppingItem
		step(bob.Token, "GET", "/api/lists/"+list.ID+"/items", nil, &items)
		return items[0]
	}
	patch := func(body map[string]any) { step(alice.Token, "PATCH", "/api/items/"+item.ID, body, nil) }
	trip := "/api/lists/" + list.ID + "/trip"

	step(alice.Token, "PUT", trip, nil, nil)
	patch(map[string]any{"isMissing": true})
	if it := read(); !it.IsMissing || it.MissingByName == nil || *it.MissingByName != "alice" || it.IsChecked {
		t.Fatalf("bob should see the missing item: %+v", it)
	}

	// Finalement trouvé, puis annulé : le signalement revient.
	patch(map[string]any{"isChecked": true})
	if it := read(); it.IsMissing || !it.IsChecked {
		t.Fatalf("a found item is no longer missing: %+v", it)
	}
	patch(map[string]any{"isChecked": false, "isMissing": true})
	if it := read(); !it.IsMissing || it.IsChecked {
		t.Fatalf("undo should restore the flag: %+v", it)
	}

	step(bob.Token, "PUT", trip, nil, nil)
	if !read().IsMissing {
		t.Fatal("a second shopper must not clear the flags of the first")
	}
	step(alice.Token, "DELETE", trip, nil, nil)
	step(bob.Token, "DELETE", trip, nil, nil)
	if !read().IsMissing {
		t.Fatal("the flag should stay visible after the trip")
	}
	step(alice.Token, "PUT", trip, nil, nil)
	if read().IsMissing {
		t.Fatal("a new trip should look for the item again")
	}
}
