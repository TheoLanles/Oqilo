package main

import (
	"log"
	"net/http"
	"os"
	"time"

	"oqilo-backend/internal/db"
	"oqilo-backend/internal/server"
)

func main() {
	port := envOrDefault("PORT", "8080")
	dbPath := envOrDefault("DB_PATH", "oqilo.db")
	jwtSecret := os.Getenv("JWT_SECRET")
	if jwtSecret == "" {
		if os.Getenv("REQUIRE_JWT_SECRET") == "true" {
			log.Fatal("JWT_SECRET is required when REQUIRE_JWT_SECRET=true")
		}
		jwtSecret = "oqilo-dev-secret-change-in-prod"
		log.Println("WARNING: JWT_SECRET not set, using development fallback")
	}

	database, err := db.Open(dbPath)
	if err != nil {
		log.Fatalf("failed to open database: %v", err)
	}
	defer database.Close()

	srv := server.New(database, jwtSecret)

	httpServer := &http.Server{
		Addr:         "0.0.0.0:" + port,
		Handler:      srv.Handler(),
		ReadTimeout:  15 * time.Second,
		WriteTimeout: 15 * time.Second,
		IdleTimeout:  60 * time.Second,
	}

	log.Printf("Oqilo backend listening on http://0.0.0.0:%s (db: %s)", port, dbPath)
	if err := httpServer.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		log.Fatalf("server error: %v", err)
	}
}

func envOrDefault(key, fallback string) string {
	if v := os.Getenv(key); v != "" {
		return v
	}
	return fallback
}
