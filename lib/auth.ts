// lib/auth.ts

const DEFAULT_SECRET = process.env.SESSION_SECRET || "public-monitor-placeholder-secret";

export const AUTH_CONFIG = {
  // Usuário padrão ou configurado nas variáveis de ambiente
  defaultUser: process.env.AUTH_USER || "monitor",
  // Senha padrão ou configurada nas variáveis de ambiente
  defaultPass: process.env.AUTH_PASS || "change-me",
  cookieName: "trading_session_token",
  // 30 dias em segundos
  maxAge: 30 * 24 * 60 * 60,
};

const cryptoKeyCache = new Map<string, Promise<CryptoKey>>();

function getCryptoKey(secret: string): Promise<CryptoKey> {
  let keyPromise = cryptoKeyCache.get(secret);
  if (!keyPromise) {
    const enc = new TextEncoder();
    keyPromise = crypto.subtle.importKey(
      "raw",
      enc.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign", "verify"]
    );
    cryptoKeyCache.set(secret, keyPromise);
  }
  return keyPromise;
}

function base64UrlEncode(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function base64UrlDecode(str: string): string {
  let base64 = str.replace(/-/g, "+").replace(/_/g, "/");
  while (base64.length % 4) {
    base64 += "=";
  }
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

export interface SessionPayload {
  user: string;
  exp: number; // timestamp em ms
}

/**
 * Cria um token assinado com HMAC-SHA256
 */
export async function createSessionToken(username: string): Promise<string> {
  const secret = process.env.SESSION_SECRET || DEFAULT_SECRET;
  const payload: SessionPayload = {
    user: username,
    exp: Date.now() + AUTH_CONFIG.maxAge * 1000,
  };

  const payloadStr = JSON.stringify(payload);
  const headerStr = JSON.stringify({ alg: "HS256", typ: "JWT" });

  const encodedHeader = base64UrlEncode(headerStr);
  const encodedPayload = base64UrlEncode(payloadStr);
  const dataToSign = `${encodedHeader}.${encodedPayload}`;

  const key = await getCryptoKey(secret);
  const signatureBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(dataToSign)
  );

  let binarySig = "";
  const sigBytes = new Uint8Array(signatureBuffer);
  for (let i = 0; i < sigBytes.byteLength; i++) {
    binarySig += String.fromCharCode(sigBytes[i]);
  }
  const encodedSig = btoa(binarySig)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");

  return `${dataToSign}.${encodedSig}`;
}

/**
 * Verifica se o token assinado é válido e não expirou
 */
export async function verifySessionToken(token: string | undefined | null): Promise<SessionPayload | null> {
  if (!token || typeof token !== "string") return null;

  const parts = token.split(".");
  if (parts.length !== 3) return null;

  const [encodedHeader, encodedPayload, encodedSig] = parts;
  const dataToSign = `${encodedHeader}.${encodedPayload}`;

  const secret = process.env.SESSION_SECRET || DEFAULT_SECRET;

  try {
    const key = await getCryptoKey(secret);

    // Converte assinatura base64url de volta para buffer
    let base64 = encodedSig.replace(/-/g, "+").replace(/_/g, "/");
    while (base64.length % 4) {
      base64 += "=";
    }
    const binary = atob(base64);
    const sigBytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      sigBytes[i] = binary.charCodeAt(i);
    }

    const isValid = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes,
      new TextEncoder().encode(dataToSign)
    );

    if (!isValid) return null;

    const payloadJson = base64UrlDecode(encodedPayload);
    const payload = JSON.parse(payloadJson) as SessionPayload;

    if (!payload.exp || Date.now() > payload.exp) {
      return null;
    }

    return payload;
  } catch {
    return null;
  }
}

/**
 * Valida o usuário e a senha informados
 */
export function validateCredentials(username: string, pass: string): boolean {
  const targetUser = (process.env.AUTH_USER || AUTH_CONFIG.defaultUser).trim();
  const targetPass = (process.env.AUTH_PASS || AUTH_CONFIG.defaultPass).trim();

  const allowedUsers = [
    targetUser.toLowerCase(),
  ];

  const inputUser = username.trim().toLowerCase();
  const userMatches = allowedUsers.includes(inputUser);
  const passMatches = pass.trim() === targetPass;

  return userMatches && passMatches;
}
