import { createRemoteJWKSet, jwtVerify } from 'jose';

export interface VerifiedToken {
  userId: string;
  /** OAuth app the token was issued to. */
  clientId: string;
  expiresAt: number | undefined;
}

export type TokenVerifier = (token: string) => Promise<VerifiedToken | null>;

/**
 * Verifies Supabase Auth access tokens against the project's JWKS (asymmetric keys).
 * Only tokens issued to an OAuth app (client_id claim) are accepted: the MCP endpoint
 * is for connected apps, whose access the admin approves; RLS re-checks that approval.
 */
export function createTokenVerifier(supabaseUrl: string): TokenVerifier {
  const issuer = `${supabaseUrl}/auth/v1`;
  // Cached per isolate; jose refreshes it on unknown key ids.
  const jwks = createRemoteJWKSet(new URL(`${issuer}/.well-known/jwks.json`));

  return async (token) => {
    try {
      const { payload } = await jwtVerify(token, jwks, {
        issuer,
        audience: 'authenticated',
        algorithms: ['ES256', 'RS256'],
      });
      const clientId = payload['client_id'];
      if (typeof payload.sub !== 'string' || payload['role'] !== 'authenticated') return null;
      if (typeof clientId !== 'string' || clientId.length === 0) return null;
      return { userId: payload.sub, clientId, expiresAt: payload.exp };
    } catch {
      return null;
    }
  };
}

export function bearerToken(request: Request): string | null {
  const header = request.headers.get('Authorization') ?? '';
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  return match?.[1] ?? null;
}
