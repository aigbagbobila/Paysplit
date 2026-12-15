import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { CurrentUser } from '../auth/current-user.decorator';
import type { AuthenticatedUser } from '../auth/auth.types';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { kycSubmissionSchema } from './kyc.dto';
import type { KycSubmission } from './kyc.dto';
import { KycService } from './kyc.service';
import type { KycSummary } from './kyc.service';

@ApiTags('kyc')
@ApiBearerAuth()
@Controller('kyc')
export class KycController {
  constructor(private readonly kyc: KycService) {}

  @Get('options')
  @ApiOperation({ summary: 'Supported and unsupported identity document options' })
  options() {
    return this.kyc.getOptions();
  }

  @Get('verifications/me')
  @ApiOperation({ summary: 'Current KYC status for the signed-in user' })
  getStatus(@CurrentUser() user: AuthenticatedUser): Promise<KycSummary> {
    return this.kyc.getStatus(user.id);
  }

  @Post('verifications')
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @ApiOperation({ summary: 'Verify a BVN or NIN with a selfie (Dojah sandbox)' })
  submit(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(kycSubmissionSchema)) body: KycSubmission,
  ): Promise<KycSummary> {
    return this.kyc.submit(user.id, body);
  }
}
