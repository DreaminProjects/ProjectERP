import { createPrivateKey, createPublicKey } from 'node:crypto';
import { readFileSync } from 'node:fs';

/**
 * Resolve a JWT key from env (PEM text or base64-encoded PEM) or a file path.
 * Env form is preferred on Render/Vercel-style hosts where secret files are
 * awkward. The key value is never logged.
 */
export function decodeKeyMaterial(value: string): string {
  const trimmed = value.trim();
  if (trimmed.includes('-----BEGIN')) {
    return trimmed.replace(/\\n/g, '\n').trimEnd() + '\n';
  }
  const decoded = Buffer.from(trimmed.replace(/\s+/g, ''), 'base64').toString('utf8');
  if (!decoded.includes('-----BEGIN')) {
    throw new Error('JWT key env value is neither PEM text nor base64-encoded PEM');
  }
  return decoded;
}

export function readJwtKey(envName: string, pathEnvName: string): string {
  const fromEnv = process.env[envName];
  if (fromEnv) return assertStrongRsaKey(decodeKeyMaterial(fromEnv));
  const keyPath = process.env[pathEnvName];
  if (keyPath) return assertStrongRsaKey(readFileSync(keyPath, 'utf8'));
  throw new Error(`${envName} (PEM or base64) or ${pathEnvName} (file path) is required`);
}

/** Fail closed on missing/weak signing material; never log key values. */
export function assertStrongRsaKey(pem: string): string {
  let details: { modulusLength?: number } | undefined;
  try {
    details = (pem.includes('PRIVATE KEY') ? createPrivateKey(pem) : createPublicKey(pem)).asymmetricKeyDetails;
  } catch {
    throw new Error('JWT RSA key is invalid');
  }
  if (!details?.modulusLength || details.modulusLength < 2048) {
    throw new Error('JWT RSA key must be at least 2048 bits');
  }
  return pem;
}
