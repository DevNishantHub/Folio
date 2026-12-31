const VERIFIER_KEY = 'folio_oauth_verifier';

const toHex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

/** Creates a verifier kept in this tab and returns its SHA-256 challenge. */
export async function createChallenge(): Promise<string> {
  const verifier = toHex(crypto.getRandomValues(new Uint8Array(32)));
  sessionStorage.setItem(VERIFIER_KEY, verifier);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return toHex(new Uint8Array(digest));
}

export function readVerifier(): string {
  return sessionStorage.getItem(VERIFIER_KEY) ?? '';
}

export function clearVerifier(): void {
  sessionStorage.removeItem(VERIFIER_KEY);
}
