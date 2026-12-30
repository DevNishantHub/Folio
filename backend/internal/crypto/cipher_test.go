package crypto

import (
	"bytes"
	"testing"
)

func TestTokenCipherRoundTrip(t *testing.T) {
	key := bytes.Repeat([]byte{0x42}, 32)
	cipher, err := NewTokenCipher(key)
	if err != nil {
		t.Fatalf("NewTokenCipher: %v", err)
	}

	secret := "1//0g_mock_refresh_token_secret_value"
	ct1, err := cipher.Encrypt(secret)
	if err != nil {
		t.Fatalf("Encrypt #1: %v", err)
	}
	ct2, err := cipher.Encrypt(secret)
	if err != nil {
		t.Fatalf("Encrypt #2: %v", err)
	}
	if bytes.Equal(ct1, ct2) {
		t.Fatal("expected distinct nonces for identical plaintexts")
	}

	plain, err := cipher.Decrypt(ct1)
	if err != nil {
		t.Fatalf("Decrypt: %v", err)
	}
	if plain != secret {
		t.Fatalf("got %q, want %q", plain, secret)
	}

	// Tampered ciphertext must fail authentication.
	tampered := append([]byte(nil), ct1...)
	tampered[len(tampered)-1] ^= 0xff
	if _, err := cipher.Decrypt(tampered); err == nil {
		t.Fatal("expected error decrypting tampered ciphertext")
	}
}

func TestTokenCipherRejectsBadKeyLength(t *testing.T) {
	if _, err := NewTokenCipher([]byte("short")); err == nil {
		t.Fatal("expected error for short key")
	}
}

func TestHashAndRandomToken(t *testing.T) {
	t1, err := RandomToken(32)
	if err != nil {
		t.Fatalf("RandomToken: %v", err)
	}
	t2, err := RandomToken(32)
	if err != nil {
		t.Fatalf("RandomToken #2: %v", err)
	}
	if t1 == t2 {
		t.Fatal("expected unique random tokens")
	}
	if len(HashToken(t1)) != 64 {
		t.Fatalf("expected 64-char hex sha256 digest, got %d", len(HashToken(t1)))
	}
}
