package db

import (
	"database/sql"
	"fmt"
	"strings"

	_ "modernc.org/sqlite"
)

func Open(path string) (*sql.DB, error) {
	dsn := fmt.Sprintf("file:%s?_pragma=foreign_keys(1)&_pragma=journal_mode(WAL)&_pragma=busy_timeout(5000)", path)
	database, err := sql.Open("sqlite", dsn)
	if err != nil {
		return nil, err
	}
	database.SetMaxOpenConns(1)

	if err := database.Ping(); err != nil {
		return nil, err
	}

	if err := migrate(database); err != nil {
		return nil, err
	}

	return database, nil
}

func migrate(database *sql.DB) error {
	schema := `
CREATE TABLE IF NOT EXISTS users (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	email TEXT NOT NULL UNIQUE,
	password_hash TEXT NOT NULL,
	avatar_color TEXT NOT NULL DEFAULT '#16A34A',
	created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS families (
	id TEXT PRIMARY KEY,
	name TEXT NOT NULL,
	invite_code TEXT NOT NULL UNIQUE,
	created_by TEXT NOT NULL REFERENCES users(id),
	created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS family_members (
	family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	role TEXT NOT NULL DEFAULT 'member',
	joined_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	PRIMARY KEY (family_id, user_id)
);

CREATE TABLE IF NOT EXISTS shopping_lists (
	id TEXT PRIMARY KEY,
	family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
	name TEXT NOT NULL,
	color TEXT NOT NULL DEFAULT '#16A34A',
	icon TEXT NOT NULL DEFAULT 'cart',
	created_by TEXT NOT NULL REFERENCES users(id),
	created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS shopping_items (
	id TEXT PRIMARY KEY,
	list_id TEXT NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
	name TEXT NOT NULL,
	quantity TEXT NOT NULL DEFAULT '1',
	unit TEXT NOT NULL DEFAULT '',
	category TEXT NOT NULL DEFAULT 'Autre',
	note TEXT NOT NULL DEFAULT '',
	is_checked INTEGER NOT NULL DEFAULT 0,
	added_by TEXT NOT NULL REFERENCES users(id),
	checked_by TEXT REFERENCES users(id),
	missing_by TEXT REFERENCES users(id),
	created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
	updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS family_category_order (
	family_id TEXT PRIMARY KEY REFERENCES families(id) ON DELETE CASCADE,
	order_json TEXT NOT NULL DEFAULT '[]'
);

CREATE TABLE IF NOT EXISTS item_requests (
	user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
	request_id TEXT NOT NULL,
	item_id TEXT NOT NULL,
	created_at DATETIME NOT NULL,
	PRIMARY KEY (user_id, request_id)
);

CREATE TABLE IF NOT EXISTS family_products (
	family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
	name_key TEXT NOT NULL,
	name TEXT NOT NULL,
	category TEXT NOT NULL DEFAULT 'Autre',
	unit TEXT NOT NULL DEFAULT '',
	times INTEGER NOT NULL DEFAULT 1,
	last_day TEXT NOT NULL,
	PRIMARY KEY (family_id, name_key)
);

CREATE TABLE IF NOT EXISTS family_barcodes (
	family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
	code TEXT NOT NULL,
	name TEXT NOT NULL,
	category TEXT NOT NULL DEFAULT 'Autre',
	PRIMARY KEY (family_id, code)
);

CREATE TABLE IF NOT EXISTS pantry_items (
	id TEXT PRIMARY KEY,
	family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
	name_key TEXT NOT NULL,
	name TEXT NOT NULL,
	category TEXT NOT NULL DEFAULT 'Autre',
	quantity INTEGER NOT NULL DEFAULT 0,
	UNIQUE (family_id, name_key)
);

CREATE TABLE IF NOT EXISTS product_photos (
	id TEXT PRIMARY KEY,
	family_id TEXT NOT NULL REFERENCES families(id) ON DELETE CASCADE,
	name_key TEXT NOT NULL,
	data BLOB NOT NULL,
	UNIQUE (family_id, name_key)
);

CREATE TABLE IF NOT EXISTS shopping_trips (
	user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
	list_id TEXT NOT NULL REFERENCES shopping_lists(id) ON DELETE CASCADE,
	started_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_family_members_user ON family_members(user_id);
CREATE INDEX IF NOT EXISTS idx_lists_family ON shopping_lists(family_id);
CREATE INDEX IF NOT EXISTS idx_items_list ON shopping_items(list_id);
`
	if _, err := database.Exec(schema); err != nil {
		return err
	}
	if err := addMissingBy(database); err != nil {
		return err
	}
	return backfillProducts(database)
}

// RememberProduct garde un produit dans l'historique de la famille, même après la suppression
// de l'article. times compte les jours différents où il a été ajouté.
func RememberProduct(database *sql.DB, familyID, name, category, unit, day string) error {
	_, err := database.Exec(`
		INSERT INTO family_products (family_id, name_key, name, category, unit, times, last_day)
		VALUES (?, ?, ?, ?, ?, 1, ?)
		ON CONFLICT (family_id, name_key) DO UPDATE SET
			name = excluded.name,
			category = CASE WHEN excluded.category = 'Autre' THEN category ELSE excluded.category END,
			unit = excluded.unit,
			times = times + (last_day <> excluded.last_day),
			last_day = excluded.last_day
	`, familyID, strings.ToLower(name), name, category, unit, day)
	return err
}

// backfillProducts remplit l'historique avec les articles existants, à la première ouverture.
func backfillProducts(database *sql.DB) error {
	var count int
	if err := database.QueryRow(`SELECT COUNT(*) FROM family_products`).Scan(&count); err != nil || count > 0 {
		return err
	}
	rows, err := database.Query(`
		SELECT l.family_id, i.name, i.category, i.unit, substr(CAST(i.created_at AS TEXT), 1, 10) AS day
		FROM shopping_items i
		JOIN shopping_lists l ON l.id = i.list_id
		ORDER BY day
	`)
	if err != nil {
		return err
	}
	defer rows.Close()
	// La base n'a qu'une connexion : tout lire avant d'écrire.
	var products [][5]string
	for rows.Next() {
		var p [5]string
		if err := rows.Scan(&p[0], &p[1], &p[2], &p[3], &p[4]); err != nil {
			return err
		}
		products = append(products, p)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	rows.Close()
	for _, p := range products {
		if err := RememberProduct(database, p[0], p[1], p[2], p[3], p[4]); err != nil {
			return err
		}
	}
	return nil
}

// addMissingBy ajoute la colonne aux bases créées avant « Pas trouvé ».
func addMissingBy(database *sql.DB) error {
	var count int
	if err := database.QueryRow(
		`SELECT COUNT(*) FROM pragma_table_info('shopping_items') WHERE name = 'missing_by'`,
	).Scan(&count); err != nil || count > 0 {
		return err
	}
	_, err := database.Exec(`ALTER TABLE shopping_items ADD COLUMN missing_by TEXT REFERENCES users(id)`)
	return err
}
