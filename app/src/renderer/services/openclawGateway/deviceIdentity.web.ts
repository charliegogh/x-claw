const STORAGE_KEY = 'openclaw-control-ui:device-identity';

type StoredIdentity = {
  version: 1;
  deviceId: string;
  /** JWK private key (Ed25519) */
  privateJwk: JsonWebKey;
  /** JWK public key (Ed25519) */
  publicJwk: JsonWebKey;
};

function base64UrlEncode(bytes: Uint8Array): string {
  let bin = '';
  bytes.forEach((b) => {
    bin += String.fromCharCode(b);
  });
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

const ED25519_SPKI_PREFIX = new Uint8Array([
  0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00,
]);

function deriveRawPublicKeyFromSpki(spki: ArrayBuffer): Uint8Array {
  const u8 = new Uint8Array(spki);
  if (
    u8.length === ED25519_SPKI_PREFIX.length + 32
    && u8.slice(0, ED25519_SPKI_PREFIX.length).every((b, i) => b === ED25519_SPKI_PREFIX[i])
  ) {
    return u8.slice(ED25519_SPKI_PREFIX.length);
  }
  throw new Error('Unexpected Ed25519 SPKI shape');
}

async function fingerprintDeviceId(publicSpki: ArrayBuffer): Promise<string> {
  const raw = deriveRawPublicKeyFromSpki(publicSpki);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', raw.slice() as BufferSource));
  return Array.from(digest)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export type WebDeviceIdentity = {
  deviceId: string;
  publicKeySpki: ArrayBuffer;
  privateKeyPkcs8: CryptoKey;
  publicKeyCrypto: CryptoKey;
};

export async function loadOrCreateDeviceIdentity(): Promise<WebDeviceIdentity> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as StoredIdentity;
      if (parsed?.version === 1 && parsed.privateJwk && parsed.publicJwk && parsed.deviceId) {
        const privateKey = await crypto.subtle.importKey(
          'jwk',
          parsed.privateJwk,
          { name: 'Ed25519' },
          false,
          ['sign'],
        );
        const publicKey = await crypto.subtle.importKey(
          'jwk',
          parsed.publicJwk,
          { name: 'Ed25519' },
          false,
          ['verify'],
        );
        const publicSpki = await crypto.subtle.exportKey('spki', publicKey);
        const derivedId = await fingerprintDeviceId(publicSpki);
        if (derivedId !== parsed.deviceId) {
          console.warn('[deviceIdentity] stored deviceId mismatch, regenerating');
        } else {
          return {
            deviceId: parsed.deviceId,
            publicKeySpki: publicSpki,
            privateKeyPkcs8: privateKey,
            publicKeyCrypto: publicKey,
          };
        }
      }
    }
  } catch {
    // regenerate
  }

  const keyPair = await crypto.subtle.generateKey({ name: 'Ed25519' }, true, ['sign', 'verify']);
  const publicSpki = await crypto.subtle.exportKey('spki', keyPair.publicKey);
  const privateJwk = await crypto.subtle.exportKey('jwk', keyPair.privateKey);
  const publicJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
  const deviceId = await fingerprintDeviceId(publicSpki);

  const stored: StoredIdentity = {
    version: 1,
    deviceId,
    privateJwk: privateJwk as JsonWebKey,
    publicJwk: publicJwk as JsonWebKey,
  };
  localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));

  return {
    deviceId,
    publicKeySpki: publicSpki,
    privateKeyPkcs8: keyPair.privateKey,
    publicKeyCrypto: keyPair.publicKey,
  };
}

export async function signDevicePayloadUtf8(privateKey: CryptoKey, payload: string): Promise<string> {
  const sig = await crypto.subtle.sign('Ed25519', privateKey, new TextEncoder().encode(payload));
  return base64UrlEncode(new Uint8Array(sig));
}

export function publicKeyRawBase64UrlFromSpki(publicSpki: ArrayBuffer): string {
  const raw = deriveRawPublicKeyFromSpki(publicSpki);
  return base64UrlEncode(raw);
}

