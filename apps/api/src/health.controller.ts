import { Controller, Get } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Public } from './auth/public.decorator';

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
  @Public()
  @Get()
  @ApiOperation({ summary: 'Liveness probe' })
  check(): { status: 'ok'; service: string; time: string } {
    return { status: 'ok', service: 'paysplit-api', time: new Date().toISOString() };
  }
}
