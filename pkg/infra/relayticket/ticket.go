package relayticket

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"errors"
	"strings"
	"time"
)

// Ticket is the stateless HMAC-SHA256 signed data-plane authorization token verified by relay-server.
type Ticket struct {
	LeaseUID        string `json:"lid"`
	Tenant          string `json:"ten"`
	GatewayName     string `json:"gw,omitempty"`
	EdgeNodeUID     string `json:"euid,omitempty"`
	Protocol        string `json:"proto"`
	PublicPort      int    `json:"port"`
	MaxBandwidthBps int64  `json:"bw,omitempty"`
	MaxConnections  int    `json:"mc,omitempty"`
	ExpiresAtUnix   int64  `json:"exp"`
}

// Sign signs a Ticket using HMAC-SHA256 into a compact base64url "<payload>.<sig>" string.
func Sign(secret []byte, t Ticket) (string, error) {
	if len(secret) == 0 {
		return "", errors.New("relay signing secret is empty")
	}
	raw, err := json.Marshal(t)
	if err != nil {
		return "", err
	}
	payload := base64.RawURLEncoding.EncodeToString(raw)
	mac := hmac.New(sha256.New, secret)
	_, _ = mac.Write([]byte(payload))
	sig := base64.RawURLEncoding.EncodeToString(mac.Sum(nil))
	return payload + "." + sig, nil
}

// Verify validates the HMAC-SHA256 signature and expiration of a raw tunnel token.
func Verify(secret []byte, raw string, now time.Time) (Ticket, error) {
	if len(secret) == 0 {
		return Ticket{}, errors.New("relay signing secret is empty")
	}
	payload, sigStr, ok := strings.Cut(strings.TrimSpace(raw), ".")
	if !ok || payload == "" || sigStr == "" {
		return Ticket{}, errors.New("malformed relay tunnel token")
	}
	gotSig, err := base64.RawURLEncoding.DecodeString(sigStr)
	if err != nil {
		return Ticket{}, errors.New("invalid relay token signature encoding")
	}
	mac := hmac.New(sha256.New, secret)
	_, _ = mac.Write([]byte(payload))
	if !hmac.Equal(gotSig, mac.Sum(nil)) {
		return Ticket{}, errors.New("invalid relay token signature")
	}
	decoded, err := base64.RawURLEncoding.DecodeString(payload)
	if err != nil {
		return Ticket{}, errors.New("invalid relay token payload encoding")
	}
	var ticket Ticket
	if err = json.Unmarshal(decoded, &ticket); err != nil {
		return Ticket{}, errors.New("invalid relay token payload")
	}
	if ticket.ExpiresAtUnix <= now.UTC().Unix() {
		return Ticket{}, errors.New("relay tunnel token expired")
	}
	if ticket.PublicPort < 1 || ticket.PublicPort > 65535 {
		return Ticket{}, errors.New("relay token port out of range")
	}
	return ticket, nil
}
