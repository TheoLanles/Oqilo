package server

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"regexp"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"
)

const (
	defaultProductAPI       = "https://world.openfoodfacts.org"
	defaultProductUserAgent = "shopping-list-client/1.0"
)

var barcodePattern = regexp.MustCompile(`^\d{8,14}$`)

// barcodeProduct : Source vaut "family" (déjà nommé par la famille), "catalog"
// (Open Food Facts), "unknown" ou "unavailable" (base injoignable).
type barcodeProduct struct {
	Code     string `json:"code"`
	Name     string `json:"name"`
	Category string `json:"category"`
	Detail   string `json:"detail"`
	Source   string `json:"source"`
}

// normalizeBarcode ramène un code UPC (12 chiffres) à sa forme EAN-13 : selon le
// téléphone, le même paquet est lu sous l'une ou l'autre forme.
func normalizeBarcode(raw string) (string, bool) {
	code := strings.TrimSpace(raw)
	if !barcodePattern.MatchString(code) {
		return "", false
	}
	if len(code) == 12 {
		code = "0" + code
	}
	return code, true
}

// isStoreBarcode reconnaît les étiquettes imprimées en magasin (rayon à la coupe) :
// elles contiennent le poids ou le prix et changent à chaque achat.
func isStoreBarcode(code string) bool {
	return len(code) == 13 && code[0] == '2'
}

func (s *Server) handleBarcode(w http.ResponseWriter, r *http.Request) {
	familyID := r.PathValue("familyId")
	if !s.isFamilyMember(familyID, currentUserID(r)) {
		writeError(w, http.StatusForbidden, "Accès refusé")
		return
	}
	code, ok := normalizeBarcode(r.PathValue("code"))
	if !ok {
		writeError(w, http.StatusBadRequest, "Code-barres invalide")
		return
	}

	product := barcodeProduct{Code: code, Source: "unknown"}
	err := s.db.QueryRow(
		`SELECT name, category FROM family_barcodes WHERE family_id = ? AND code = ?`, familyID, code,
	).Scan(&product.Name, &product.Category)
	switch {
	case err == nil:
		product.Source = "family"
	case !errors.Is(err, sql.ErrNoRows):
		writeError(w, http.StatusInternalServerError, "Erreur base de données")
		return
	case !isStoreBarcode(code):
		found, err := s.lookupCatalog(r.Context(), code)
		if err != nil {
			log.Printf("barcode lookup: %v", err)
			product.Source = "unavailable"
		} else if found != nil {
			product = *found
		}
	}
	writeJSON(w, http.StatusOK, product)
}

// lookupCatalog renvoie nil si le produit est absent de la base.
func (s *Server) lookupCatalog(ctx context.Context, code string) (*barcodeProduct, error) {
	ctx, cancel := context.WithTimeout(ctx, 6*time.Second)
	defer cancel()
	// product_type=all couvre aussi l'hygiène, l'entretien et les animaux.
	url := fmt.Sprintf(
		"%s/api/v2/product/%s?product_type=all&fields=product_name,product_name_fr,generic_name_fr,brands,quantity,categories_tags,product_type",
		s.productAPI, code,
	)
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, url, nil)
	if err != nil {
		return nil, err
	}
	userAgent := os.Getenv("PRODUCT_API_USER_AGENT")
	if userAgent == "" {
		userAgent = defaultProductUserAgent
	}
	req.Header.Set("User-Agent", userAgent)

	res, err := http.DefaultClient.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusNotFound {
		return nil, nil
	}
	if res.StatusCode != http.StatusOK {
		return nil, fmt.Errorf("catalog status %d", res.StatusCode)
	}

	var body struct {
		Status  int `json:"status"`
		Product struct {
			Name        string   `json:"product_name"`
			NameFr      string   `json:"product_name_fr"`
			GenericFr   string   `json:"generic_name_fr"`
			Brands      string   `json:"brands"`
			Quantity    string   `json:"quantity"`
			Categories  []string `json:"categories_tags"`
			ProductType string   `json:"product_type"`
		} `json:"product"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 1<<20)).Decode(&body); err != nil {
		return nil, err
	}
	p := body.Product
	name := tidyName(p.NameFr, p.Name, p.GenericFr)
	if body.Status != 1 || name == "" {
		return nil, nil
	}

	// La marque et le type aident à reconnaître un produit au nom peu parlant.
	var detail []string
	brand, _, _ := strings.Cut(p.Brands, ",")
	for _, part := range []string{tidyName(p.GenericFr), tidyName(brand), tidyName(p.Quantity)} {
		if part != "" && !strings.EqualFold(part, name) {
			detail = append(detail, part)
		}
	}
	return &barcodeProduct{
		Code:     code,
		Name:     name,
		Category: aisleFor(p.ProductType, p.Categories),
		Detail:   strings.Join(detail, ", "),
		Source:   "catalog",
	}, nil
}

// tidyName garde le premier texte non vide, sans espaces en trop, avec une majuscule.
func tidyName(candidates ...string) string {
	for _, c := range candidates {
		text := strings.Join(strings.Fields(c), " ")
		if text == "" {
			continue
		}
		if runes := []rune(text); len(runes) > 80 {
			text = strings.TrimSpace(string(runes[:80]))
		}
		first, size := utf8.DecodeRuneInString(text)
		return string(unicode.ToUpper(first)) + text[size:]
	}
	return ""
}

// L'ordre compte : une pizza surgelée va aux surgelés, un jus de fruits aux boissons.
var aisleKeywords = []struct {
	aisle string
	tags  []string
}{
	{"Surgelés", []string{"frozen", "ice-cream"}},
	{"Épicerie", []string{
		"canned", "breakfast-cereals", "biscuits", "chocolates", "pastas", "rices", "spreads",
		"condiments", "sauces", "snacks", "coffees", "teas", "dried-", "flours", "sugars", "vegetable-oils",
	}},
	{"Boissons", []string{"beverages", "waters", "wines", "beers", "juices"}},
	{"Frais & Crèmerie", []string{"dairies", "milks", "yogurts", "cheeses", "butters", "creams", "eggs", "fresh-meals", "hams"}},
	{"Boucherie & Poisson", []string{"meats", "poultries", "sausages", "fishes", "seafood"}},
	{"Boulangerie", []string{"breads", "viennoiseries", "pastries"}},
	{"Fruits & Légumes", []string{"fresh-vegetables", "fresh-fruits", "salads"}},
}

// aisleFor renvoie "" si le rayon n'est pas sûr : l'app tente alors avec le nom.
func aisleFor(productType string, tags []string) string {
	switch productType {
	case "beauty":
		return "Hygiène"
	case "product", "petfood":
		return "Maison"
	}
	for _, rule := range aisleKeywords {
		for _, tag := range tags {
			// "plant-based-foods-and-beverages" couvre aussi bien les pâtes que les jus.
			_, tag, _ = strings.Cut(tag, ":")
			if tag == "plant-based-foods-and-beverages" {
				continue
			}
			for _, keyword := range rule.tags {
				if strings.HasPrefix(tag, keyword) || strings.HasSuffix(tag, "-"+keyword) {
					return rule.aisle
				}
			}
		}
	}
	if len(tags) > 0 && productType == "food" {
		return "Épicerie"
	}
	return ""
}

// rememberBarcode associe un code au nom choisi par la famille.
func (s *Server) rememberBarcode(familyID, raw, name, category string) {
	code, ok := normalizeBarcode(raw)
	if !ok || isStoreBarcode(code) {
		return
	}
	if _, err := s.db.Exec(`
		INSERT INTO family_barcodes (family_id, code, name, category) VALUES (?, ?, ?, ?)
		ON CONFLICT (family_id, code) DO UPDATE SET name = excluded.name, category = excluded.category
	`, familyID, code, name, category); err != nil {
		log.Printf("remember barcode: %v", err)
	}
}

// renameBarcodes répercute une correction d'article sur les codes qui y mènent, et
// indique s'il y en avait.
func (s *Server) renameBarcodes(familyID, oldName, name, category string) bool {
	res, err := s.db.Exec(
		`UPDATE family_barcodes SET name = ?, category = ? WHERE family_id = ? AND name = ?`,
		name, category, familyID, oldName,
	)
	if err != nil {
		log.Printf("rename barcodes: %v", err)
		return false
	}
	n, _ := res.RowsAffected()
	return n > 0
}
