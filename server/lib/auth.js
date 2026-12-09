// Authentication primitives — no external dependencies.
// Passwords: scrypt with a per-user salt, compared in constant time.
// 2FA: RFC 6238 TOTP (HMAC-SHA1, 30s step, 6 digits) with ±1 step tolerance.

import crypto from 'node:crypto';

const SCRYPT_KEYLEN = 64;

/** Hash a password with a fresh random salt. Returns { salt, hash } (hex). */
export function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, SCRYPT_KEYLEN).toString('hex');
  return { salt, hash };
}

/** Constant-time password check. */
export function verifyPassword(password, salt, hash) {
  try {
    const calc = crypto.scryptSync(String(password), String(salt), SCRYPT_KEYLEN);
    const expected = Buffer.from(String(hash), 'hex');
    return calc.length === expected.length && crypto.timingSafeEqual(calc, expected);
  } catch {
    return false;
  }
}

const B32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buf) {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32_ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

export function base32Decode(str) {
  const clean = String(str).replace(/=+$/, '').toUpperCase().replace(/\s+/g, '');
  let bits = 0;
  let value = 0;
  const out = [];
  for (const ch of clean) {
    const idx = B32_ALPHABET.indexOf(ch);
    if (idx === -1) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** Fresh 20-byte TOTP secret, base32-encoded (no padding). */
export function generateTotpSecret() {
  return base32Encode(crypto.randomBytes(20));
}

function totpCode(secretBase32, counter) {
  const key = base32Decode(secretBase32);
  const buf = Buffer.alloc(8);
  buf.writeBigInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', key).update(buf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    ((hmac[offset] & 0x7f) << 24) | ((hmac[offset + 1] & 0xff) << 16) | ((hmac[offset + 2] & 0xff) << 8) | (hmac[offset + 3] & 0xff);
  return String(code % 1_000_000).padStart(6, '0');
}

/** The code an authenticator app would show right now (tests / support). */
export function currentTotpCode(secretBase32, stepSeconds = 30) {
  return totpCode(secretBase32, Math.floor(Date.now() / 1000 / stepSeconds));
}

/** Verify a 6-digit TOTP code against the secret (±1 time step tolerance). */
export function verifyTotp(secretBase32, code, stepSeconds = 30, window = 1) {
  const expected = String(code ?? '').trim();
  if (!/^\d{6}$/.test(expected) || !secretBase32) return false;
  const counter = Math.floor(Date.now() / 1000 / stepSeconds);
  for (let delta = -window; delta <= window; delta += 1) {
    if (totpCode(secretBase32, counter + delta) === expected) return true;
  }
  return false;
}

/** otpauth:// URI for authenticator apps. */
export function totpUri(secretBase32, username, issuer = 'Muso') {
  const label = encodeURIComponent(`${issuer}:${username}`);
  return `otpauth://totp/${label}?secret=${secretBase32}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

/** Shape sent to clients — never leak hashes or secrets. */
export function publicUser(user) {
  if (!user) return null;
  return {
    id: user.id,
    username: user.username,
    role: user.role === 'admin' ? 'admin' : 'user',
    totpEnabled: Boolean(user.totpSecret),
    banned: Boolean(user.banned),
    createdAt: user.createdAt ?? null,
    lastLoginAt: user.lastLoginAt ?? null,
  };
}
