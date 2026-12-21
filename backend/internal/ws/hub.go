package ws

import (
	"encoding/json"
	"log"
	"sync"

	"github.com/gorilla/websocket"
	"oqilo-backend/internal/models"
)

type Client struct {
	FamilyID string
	UserID   string
	Conn     *websocket.Conn
	mu       sync.Mutex
}

func (c *Client) SendJSON(v any) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.Conn.WriteJSON(v)
}

type Hub struct {
	mu      sync.RWMutex
	clients map[string]map[*Client]struct{}
}

func NewHub() *Hub {
	return &Hub{
		clients: make(map[string]map[*Client]struct{}),
	}
}

func (h *Hub) Register(c *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.clients[c.FamilyID] == nil {
		h.clients[c.FamilyID] = make(map[*Client]struct{})
	}
	h.clients[c.FamilyID][c] = struct{}{}
}

func (h *Hub) Unregister(c *Client) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if room, ok := h.clients[c.FamilyID]; ok {
		delete(room, c)
		if len(room) == 0 {
			delete(h.clients, c.FamilyID)
		}
	}
	_ = c.Conn.Close()
}

func (h *Hub) Broadcast(event models.WSEvent) {
	payload, err := json.Marshal(event)
	if err != nil {
		return
	}

	h.mu.RLock()
	room := h.clients[event.FamilyID]
	targets := make([]*Client, 0, len(room))
	for c := range room {
		targets = append(targets, c)
	}
	h.mu.RUnlock()

	for _, c := range targets {
		c.mu.Lock()
		err := c.Conn.WriteMessage(websocket.TextMessage, payload)
		c.mu.Unlock()
		if err != nil {
			log.Printf("ws broadcast error: %v", err)
			h.Unregister(c)
		}
	}
}
