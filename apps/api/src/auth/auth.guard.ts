import {
  Inject,
  Injectable,
  Logger,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from './public.decorator';
import { TOKEN_VERIFIER, USER_RESOLVER } from './auth.types';
import {
  AuthenticationFailure,
  type AuthenticatedUser,
  type ClerkClaims,
  type TokenVerifier,
  type UserResolver,
} from './auth.types';

interface AuthRequest {
  headers: { authorization?: string | string[] };
  method?: string;
  user?: AuthenticatedUser;
  auth?: { sessionId?: string };
}

/** Local dev-bridge tokens use this prefix and are never valid in production. */
export const DEV_TOKEN_PREFIX = 'dev_';

export function isDevToken(token: string): boolean {
  return token.startsWith(DEV_TOKEN_PREFIX);
}

@Injectable()
export class AuthGuard implements CanActivate {
  private readonly logger = new Logger(AuthGuard.name);

  constructor(
    private readonly reflector: Reflector,
    @Inject(TOKEN_VERIFIER) private readonly verifier: TokenVerifier,
    @Inject(USER_RESOLVER) private readonly users: UserResolver,
  ) {}

  private reject(
    request: AuthRequest,
    reasonCode: string,
    message: string,
    diagnosticCode = reasonCode,
  ): never {
    // Temporary diagnostic: remove after the production auth failure is resolved.
    // Log only safe reason codes and method; never log headers, tokens, or keys.
    this.logger.warn(
      `401 reason=${reasonCode} detail=${diagnosticCode} method=${request.method ?? 'unknown'}`,
    );
    throw new UnauthorizedException({
      statusCode: 401,
      error: 'Unauthorized',
      code: reasonCode,
      message,
    });
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthRequest>();
    const header = request.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
      this.reject(request, 'AUTH_BEARER_MISSING', 'Authentication required');
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      this.reject(request, 'AUTH_BEARER_EMPTY', 'Authentication required');
    }

    // Dev-bridge tokens can never authenticate against a production API.
    if (process.env.NODE_ENV === 'production' && isDevToken(token)) {
      this.reject(request, 'AUTH_DEV_TOKEN_REJECTED', 'Invalid or expired session');
    }

    let claims: ClerkClaims;
    try {
      claims = await this.verifier.verify(token);
    } catch (error) {
      if (error instanceof AuthenticationFailure) {
        this.reject(request, error.reasonCode, 'Invalid or expired session', error.diagnosticCode);
      }
      throw error;
    }
    const user = await this.users.findOrProvision(claims.subject);

    request.user = user;
    request.auth = { sessionId: claims.sessionId };
    return true;
  }
}
