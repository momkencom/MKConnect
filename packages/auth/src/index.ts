export type AuthPrincipal = { userId: string; sessionId?: string; scopes: readonly string[] };
export type AuthContext = { principal: AuthPrincipal; requestId: string };
/** Persist only token digests; never persist raw API or session tokens. */
export type TokenDigest = { prefix: string; hash: string };
