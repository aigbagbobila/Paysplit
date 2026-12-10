import {
  Inject,
  Injectable,
  UnauthorizedException,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import type { AuthenticatedUser } from '../auth/auth.types';
import { DISBURSEMENT_GATE } from './disbursement.gate';
import type { DisbursementGate } from './disbursement.gate';

/**
 * Decorate any endpoint that moves money with
 * `@UseGuards(DisbursementGuard)`. The check is server-side and independent of
 * whatever the UI shows.
 */
@Injectable()
export class DisbursementGuard implements CanActivate {
  constructor(@Inject(DISBURSEMENT_GATE) private readonly gate: DisbursementGate) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<{ user?: AuthenticatedUser }>();
    if (!request.user) {
      throw new UnauthorizedException('Authentication required');
    }
    await this.gate.assertCanDisburse(request.user.id);
    return true;
  }
}
