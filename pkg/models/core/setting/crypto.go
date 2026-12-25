package setting

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/hkdf"
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
	"strings"

	"github.com/smartcat999/game-panel-cloud/pkg/config"
)

const (
	secretCipherPrefix = "enc:v1:"
	hkdfSalt           = "gamepanel-platform-setting-v1"
	hkdfInfo           = "aes-256-gcm-secret"
)

func resolveMasterKey(authCfg *config.AuthConfig) string {
	if authCfg == nil {
		authCfg = &config.Get().Auth
	}
	if key := strings.TrimSpace(authCfg.ConfigEncryptionKey); key != "" {
		return key
	}
	return strings.TrimSpace(authCfg.JWTSecret)
}

func deriveAESKey(master string) ([]byte, error) {
	if strings.TrimSpace(master) == "" {
		return nil, errors.New("master encryption key is empty")
	}
	return hkdf.Key(sha256.New, []byte(master), []byte(hkdfSalt), hkdfInfo, 32)
}

func encryptSecret(plaintext, master string) (string, error) {
	if plaintext == "" {
		return "", nil
	}
	key, err := deriveAESKey(master)
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return "", err
	}
	sealed := gcm.Seal(nonce, nonce, []byte(plaintext), nil)
	return secretCipherPrefix + base64.StdEncoding.EncodeToString(sealed), nil
}

func decryptSecret(encoded, master string) (string, error) {
	if strings.TrimSpace(encoded) == "" {
		return "", nil
	}
	if !strings.HasPrefix(encoded, secretCipherPrefix) {
		return "", errors.New("unsupported secret ciphertext format")
	}
	raw, err := base64.StdEncoding.DecodeString(strings.TrimPrefix(encoded, secretCipherPrefix))
	if err != nil {
		return "", fmt.Errorf("decode secret ciphertext: %w", err)
	}
	key, err := deriveAESKey(master)
	if err != nil {
		return "", err
	}
	block, err := aes.NewCipher(key)
	if err != nil {
		return "", err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return "", err
	}
	if len(raw) < gcm.NonceSize() {
		return "", errors.New("secret ciphertext is truncated")
	}
	plain, err := gcm.Open(nil, raw[:gcm.NonceSize()], raw[gcm.NonceSize():], nil)
	if err != nil {
		return "", fmt.Errorf("decrypt secret: %w", err)
	}
	return string(plain), nil
}

func maskSecretHint(secret string) string {
	trimmed := strings.TrimSpace(secret)
	if trimmed == "" {
		return ""
	}
	if len(trimmed) <= 4 {
		return "****"
	}
	return "****" + trimmed[len(trimmed)-4:]
}
