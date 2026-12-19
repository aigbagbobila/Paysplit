import { Controller, Get, Inject } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from './auth/public.decorator';
import { TOKEN_VERIFIER, type ClerkDiagnostics, type TokenVerifier } from './auth/auth.types';

@ApiTags('health')
@Controller()
export class RootController {
  @Public()
  @Get()
  @ApiOperation({ summary: 'Service index' })
  index(): { service: string; status: 'ok'; health: string; docs: string } {
    return { service: 'paysplit-api', status: 'ok', health: '/health', docs: '/docs' };
  }
}

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(@Inject(TOKEN_VERIFIER) private readonly verifier: TokenVerifier) {}

  @Public()
  @Get()
  @ApiOperation({ summary: 'Liveness probe' })
  check(): { status: 'ok'; service: string; time: string } {
    return { status: 'ok', service: 'paysplit-api', time: new Date().toISOString() };
  }

  @Public()
  @Get('auth')
  @ApiOperation({ summary: 'Clerk token verification diagnostics (no secrets)' })
  async auth(): Promise<ClerkDiagnostics> {
    if (!this.verifier.diagnostics) {
      return { ok: false, issuers: [], authorizedParties: [], jwks: [] };
    }
    return this.verifier.diagnostics();
  }
}
