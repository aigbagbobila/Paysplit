export interface ClerkClaims {
  /** Clerk user id (`sub`). */
  subject: string;
  sessionId?: string;
}

export interface JwksCandidateReport {
  url: string;
  reachable: boolean;
  keys?: number;
  error?: string;
}

export interface ClerkDiagnostics {
  ok: boolean;
  issuers: string[];
  authorizedParties: string[];
  jwks: JwksCandidateReport[];
}

export interface TokenVerifier {
  verify(token: string): Promise<ClerkClaims>;
  diagnostics?(): Promise<ClerkDiagnostics>;
}

/** Safe-to-log authentication failure. Never include the bearer token or key. */
export class AuthenticationFailure extends Error {
  constructor(readonly reasonCode: string, readonly diagnosticCode = reasonCode) {
    super(reasonCode);
    this.name = 'AuthenticationFailure';
  }
}

export interface ClerkProfile {
  email: string;
  fullName: string | null;
}

export interface ClerkDirectory {
  getProfile(clerkUserId: string): Promise<ClerkProfile>;
}

/** The local user attached to the request by the auth guard. */
export interface AuthenticatedUser {
  id: string;
  clerkUserId: string;
  email: string;
  fullName: string | null;
}

export interface UserResolver {
  findOrProvision(clerkUserId: string): Promise<AuthenticatedUser>;
}

export const TOKEN_VERIFIER = Symbol('TOKEN_VERIFIER');
export const CLERK_DIRECTORY = Symbol('CLERK_DIRECTORY');
export const USER_RESOLVER = Symbol('USER_RESOLVER');
