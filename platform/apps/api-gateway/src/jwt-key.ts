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
  if (fromEnv) return decodeKeyMaterial(fromEnv);
  const keyPath = process.env[pathEnvName];
  if (keyPath) return readFileSync(keyPath, 'utf8');
  throw new Error(`${envName} (PEM or base64) or ${pathEnvName} (file path) is required`);
}
