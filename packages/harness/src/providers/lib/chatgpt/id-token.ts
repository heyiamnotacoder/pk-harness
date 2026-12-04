// Validating the ID token from a sign-in, as the guide requires: a signature
// by one of OpenAI's published keys, then issuer, audience, expiry and nonce.
// node:crypto is enough for the two algorithms OpenID providers use here.
import { createPublicKey, verify, type JsonWebKey } from "node:crypto";

export interface IdentityClaims {
  readonly subject: string;
  readonly email: string | undefined;
}

export interface Expected {
  readonly issuer: string;
  readonly clientId: string;
  readonly nonce: string;
  readonly keys: readonly JsonWebKey[];
}

/** Clock difference tolerated when checking expiry. */
const LEEWAY_SECONDS = 300;

const ALGORITHMS: Readonly<Record<string, { hash: string; dsaEncoding?: "ieee-p1363" }>> = {
  RS256: { hash: "sha256" },
  ES256: { hash: "sha256", dsaEncoding: "ieee-p1363" },
};

/** Returns the token's identity, or throws saying what is wrong with it. */
export function validateIdToken(token: string, expected: Expected): IdentityClaims {
  const [headerPart, payloadPart, signaturePart, ...rest] = token.split(".");
  if (
    headerPart === undefined ||
    payloadPart === undefined ||
    signaturePart === undefined ||
    rest.length > 0
  ) {
    throw new Error("the ID token is not a signed JWT");
  }
  const header = decode(headerPart);
  const algorithm = typeof header["alg"] === "string" ? ALGORITHMS[header["alg"]] : undefined;
  if (algorithm === undefined) throw new Error("the ID token uses an unsupported signature");

  const candidates = expected.keys.filter(
    (key) => header["kid"] === undefined || (key as { kid?: unknown }).kid === header["kid"],
  );
  const signed = Buffer.from(`${headerPart}.${payloadPart}`);
  const signature = Buffer.from(signaturePart, "base64url");
  const genuine = candidates.some((jwk) => {
    try {
      const key = createPublicKey({ key: jwk, format: "jwk" });
      return verify(
        algorithm.hash,
        signed,
        algorithm.dsaEncoding === undefined ? key : { key, dsaEncoding: algorithm.dsaEncoding },
        signature,
      );
    } catch {
      return false;
    }
  });
  if (!genuine) throw new Error("the ID token is not signed by OpenAI");

  const claims = decode(payloadPart);
  if (claims["iss"] !== expected.issuer) throw new Error("the ID token comes from another issuer");
  const audience = Array.isArray(claims["aud"]) ? (claims["aud"] as unknown[]) : [claims["aud"]];
  if (!audience.includes(expected.clientId)) throw new Error("the ID token is for another client");
  const expiry = claims["exp"];
  if (typeof expiry !== "number" || expiry + LEEWAY_SECONDS < Date.now() / 1000) {
    throw new Error("the ID token has expired");
  }
  if (claims["nonce"] !== expected.nonce)
    throw new Error("the ID token belongs to another sign-in");
  const subject = claims["sub"];
  if (typeof subject !== "string" || subject === "")
    throw new Error("the ID token names no account");
  const email = claims["email"];
  return { subject, email: typeof email === "string" ? email : undefined };
}

function decode(part: string): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(Buffer.from(part, "base64url").toString("utf8"));
    if (typeof value === "object" && value !== null) return value as Record<string, unknown>;
  } catch {
    // Reported below.
  }
  throw new Error("the ID token is not a signed JWT");
}
