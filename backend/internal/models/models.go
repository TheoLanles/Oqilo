package models

import "time"

type User struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Email       string    `json:"email"`
	AvatarColor string    `json:"avatarColor"`
	AvatarURL   string    `json:"avatarUrl,omitempty"`
	CreatedAt   time.Time `json:"createdAt"`
}

type Family struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	InviteCode  string    `json:"inviteCode"`
	Role        string    `json:"role"`
	MemberCount int       `json:"memberCount"`
	CreatedBy   string    `json:"createdBy"`
	CreatedAt   time.Time `json:"createdAt"`
}

type FamilyMember struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Email       string    `json:"email"`
	AvatarColor string    `json:"avatarColor"`
	AvatarURL   string    `json:"avatarUrl,omitempty"`
	Role        string    `json:"role"`
	JoinedAt    time.Time `json:"joinedAt"`
}

type ShoppingList struct {
	ID           string    `json:"id"`
	FamilyID     string    `json:"familyId"`
	Name         string    `json:"name"`
	Color        string    `json:"color"`
	Icon         string    `json:"icon"`
	TotalItems   int       `json:"totalItems"`
	CheckedItems int       `json:"checkedItems"`
	CreatedBy    string    `json:"createdBy"`
	CreatedAt    time.Time `json:"createdAt"`
	Shoppers     []Shopper `json:"shoppers,omitempty"`
}

// PantryItem est un produit gardé à la maison ; 0 signifie qu'il est à racheter.
type PantryItem struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Category string `json:"category"`
	Quantity int    `json:"quantity"`
}

// Shopper est un membre en train de faire les courses avec une liste.
type Shopper struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	AvatarColor string    `json:"avatarColor"`
	StartedAt   time.Time `json:"startedAt"`
}

type ShoppingItem struct {
	ID            string  `json:"id"`
	ListID        string  `json:"listId"`
	Name          string  `json:"name"`
	Quantity      string  `json:"quantity"`
	Unit          string  `json:"unit"`
	Category      string  `json:"category"`
	Note          string  `json:"note"`
	IsChecked     bool    `json:"isChecked"`
	AddedBy       string  `json:"addedBy"`
	AddedByName   string  `json:"addedByName"`
	AddedByColor  string  `json:"addedByColor"`
	CheckedBy     *string `json:"checkedBy,omitempty"`
	CheckedByName *string `json:"checkedByName,omitempty"`
	// Cherché en magasin sans être trouvé, lors des courses en cours ou des dernières.
	IsMissing     bool      `json:"isMissing"`
	MissingBy     *string   `json:"missingBy,omitempty"`
	MissingByName *string   `json:"missingByName,omitempty"`
	PhotoID       string    `json:"photoId,omitempty"`
	CreatedAt     time.Time `json:"createdAt"`
	UpdatedAt     time.Time `json:"updatedAt"`
}

type AuthResponse struct {
	Token string `json:"token"`
	User  User   `json:"user"`
}

type WSEvent struct {
	Type     string `json:"type"`
	FamilyID string `json:"familyId"`
	ListID   string `json:"listId,omitempty"`
	ItemID   string `json:"itemId,omitempty"`
}

type ItemSuggestion struct {
	Name     string `json:"name"`
	Category string `json:"category"`
	Unit     string `json:"unit"`
}
