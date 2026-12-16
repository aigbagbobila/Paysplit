import {
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from './public.decorator';
import { TOKEN_VERIFIER, USER_RESOLVER } from './auth.types';
import type { AuthenticatedUser, TokenVerifier, UserResolver } from './auth.types';

interface AuthRequest {
  headers: { authorization?: string | string[] };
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
  constructor(
    private readonly reflector: Reflector,
    @Inject(TOKEN_VERIFIER) private readonly verifier: TokenVerifier,
    @Inject(USER_RESOLVER) private readonly users: UserResolver,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<AuthRequest>();
    const header = request.headers.authorization;
    if (typeof header !== 'string' || !header.startsWith('Bearer ')) {
      throw new UnauthorizedException('Authentication required');
    }

    const token = header.slice('Bearer '.length).trim();
    if (!token) {
      throw new UnauthorizedException('Authentication required');
    }

    // Dev-bridge tokens can never authenticate against a production API.
    if (process.env.NODE_ENV === 'production' && isDevToken(token)) {
      throw new UnauthorizedException('Invalid or expired session');
    }

    const claims = await this.verifier.verify(token);
    const user = await this.users.findOrProvision(claims.subject);

    request.user = user;
    request.auth = { sessionId: claims.sessionId };
    return true;
  }
}
