import crypto from "node:crypto";
import { z } from "zod";
import { UserRoleSchema, type UserRole } from "@leetkob/contracts";

const SCRYPT_KEYLEN = 64;
const SCRYPT_COST = 16384;

export interface AccessTokenPayload {
  sub: string;
  email: string;
  fullName: string;
  globalRole: "ADMIN" | "USER";
  role: UserRole;
  iat: number;
  exp: number;
}

const AccessTokenPayloadSchema = z.object({
  sub: z.string().uuid(),
  email: z.string().email(),
  fullName: z.string(),
  globalRole: z.enum(["ADMIN", "USER"]),
  role: UserRoleSchema,
  iat: z.number().int(),
  exp: z.number().int(),
});

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, SCRYPT_KEYLEN, { N: SCRYPT_COST });
  return `scrypt$${salt}$${derived.toString("hex")}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split("$");
  if (parts.length !== 3 || parts[0] !== "scrypt") {
    return false;
  }
  const [, salt, expectedHex] = parts;
  if (!salt || !expectedHex) {
    return false;
  }
  const expectedBuf = Buffer.from(expectedHex, "hex");
  const actualBuf = crypto.scryptSync(password, salt, expectedBuf.length, { N: SCRYPT_COST });
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString("base64")
    .replace(/=/g, "")
    .replace(/\+/g, "-")
    .replace(/\//g, "_");
}

function base64UrlDecode(input: string): string {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const pad = normalized.length % 4 === 0 ? "" : "=".repeat(4 - (normalized.length % 4));
  return Buffer.from(normalized + pad, "base64").toString("utf8");
}

export function signAccessToken(
  claims: Omit<AccessTokenPayload, "iat" | "exp">,
  secret: string,
  opts: { now?: Date; ttlSeconds?: number } = {},
): string {
  const nowSeconds = Math.floor((opts.now ?? new Date()).getTime() / 1000);
  const ttlSeconds = opts.ttlSeconds ?? 24 * 60 * 60;
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      ...claims,
      iat: nowSeconds,
      exp: nowSeconds + ttlSeconds,
    }),
  );
  const signingInput = `${header}.${payload}`;
  const signature = base64UrlEncode(
    crypto.createHmac("sha256", secret).update(signingInput, "utf8").digest(),
  );
  return `${signingInput}.${signature}`;
}

export function verifyAccessToken(
  token: string,
  secret: string,
  now: Date = new Date(),
): AccessTokenPayload | null {
  const parts = token.split(".");
  if (parts.length !== 3) {
    return null;
  }
  const [headerPart, payloadPart, sigPart] = parts;
  if (!headerPart || !payloadPart || !sigPart) {
    return null;
  }

  const signingInput = `${headerPart}.${payloadPart}`;
  const expectedSig = base64UrlEncode(
    crypto.createHmac("sha256", secret).update(signingInput, "utf8").digest(),
  );

  const actualBuf = Buffer.from(sigPart, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (actualBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(actualBuf, expectedBuf)) {
    return null;
  }

  try {
    const header = JSON.parse(base64UrlDecode(headerPart)) as { alg?: string };
    if (header.alg !== "HS256") {
      return null;
    }
    const decoded = AccessTokenPayloadSchema.safeParse(JSON.parse(base64UrlDecode(payloadPart)));
    if (!decoded.success) {
      return null;
    }
    const nowSeconds = Math.floor(now.getTime() / 1000);
    if (decoded.data.exp <= nowSeconds) {
      return null;
    }
    return decoded.data;
  } catch {
    return null;
  }
}

export function resolveJwtSecret(override?: string): string {
  return override ?? process.env.JWT_ACCESS_SECRET ?? "leetkob-dev-jwt-secret-change-in-prod";
}
