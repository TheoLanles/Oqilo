package server

import (
	"bytes"
	"encoding/json"
	"image"
	"image/jpeg"
	"net/http"
	"testing"

	"oqilo-backend/internal/models"
)

func testJPEG(t *testing.T, side int) []byte {
	t.Helper()
	var buf bytes.Buffer
	if err := jpeg.Encode(&buf, image.NewGray(image.Rect(0, 0, side, side)), nil); err != nil {
		t.Fatal(err)
	}
	return buf.Bytes()
}

func TestProductPhoto(t *testing.T) {
	h := newTestServer(t).Handler()
	var alice, bob, eve models.AuthResponse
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
	refused := func(want int, token, method, path string, body any) {
		t.Helper()
		if rr := doJSON(t, h, method, path, token, body); rr.Code != want {
			t.Fatalf("%s %s: got %d, want %d", method, path, rr.Code, want)
		}
	}
	for name, dst := range map[string]*models.AuthResponse{"alice": &alice, "bob": &bob, "eve": &eve} {
		step("", "POST", "/api/auth/register", map[string]string{"name": name, "email": name + "@example.com", "password": "secret123"}, dst)
	}
	step(alice.Token, "POST", "/api/families", map[string]string{"name": "F"}, &fam)
	step(bob.Token, "POST", "/api/families/join", map[string]string{"inviteCode": fam.InviteCode}, nil)
	step(alice.Token, "POST", "/api/families/"+fam.ID+"/lists", map[string]string{"name": "L"}, &list)
	itemsPath := "/api/lists/" + list.ID + "/items"
	photosPath := "/api/families/" + fam.ID + "/photos"
	step(alice.Token, "POST", itemsPath, map[string]string{"name": "Épeautre"}, &item)

	photo := testJPEG(t, 40)
	refused(http.StatusForbidden, eve.Token, "POST", photosPath, map[string]any{"name": "Épeautre", "image": photo})
	refused(http.StatusBadRequest, alice.Token, "POST", photosPath, map[string]any{"name": "Épeautre", "image": []byte("<svg/>")})
	refused(http.StatusBadRequest, alice.Token, "POST", photosPath, map[string]any{"name": "Épeautre", "image": testJPEG(t, maxPhotoSide+1)})

	var saved struct{ PhotoID string }
	step(alice.Token, "POST", photosPath, map[string]any{"name": "épeautre", "image": photo}, &saved)

	read := func() []models.ShoppingItem {
		t.Helper()
		var items []models.ShoppingItem
		step(bob.Token, "GET", itemsPath, nil, &items)
		return items
	}
	if got := read()[0].PhotoID; got == "" || got != saved.PhotoID {
		t.Fatalf("bob should see the photo, got %q", got)
	}
	var got struct{ Image []byte }
	step(bob.Token, "GET", "/api/photos/"+saved.PhotoID, nil, &got)
	if !bytes.Equal(got.Image, photo) {
		t.Fatalf("photo bytes: %d", len(got.Image))
	}
	refused(http.StatusNotFound, eve.Token, "GET", "/api/photos/"+saved.PhotoID, nil)
	refused(http.StatusNotFound, eve.Token, "DELETE", "/api/photos/"+saved.PhotoID, nil)
	refused(http.StatusUnauthorized, "", "GET", "/api/photos/"+saved.PhotoID, nil)

	// Retiré puis remis sur la liste : la photo revient.
	step(alice.Token, "DELETE", "/api/items/"+item.ID, nil, nil)
	step(alice.Token, "POST", itemsPath, map[string]string{"name": "Épeautre"}, &item)
	if item.PhotoID != saved.PhotoID {
		t.Fatalf("the photo should come back, got %q", item.PhotoID)
	}

	step(alice.Token, "PATCH", "/api/items/"+item.ID, map[string]string{"name": "Petit épeautre"}, &item)
	if item.PhotoID == "" {
		t.Fatal("a renamed item should keep its photo")
	}
	step(bob.Token, "DELETE", "/api/photos/"+item.PhotoID, nil, nil)
	if got := read()[0].PhotoID; got != "" {
		t.Fatalf("photo should be gone, got %q", got)
	}
}
