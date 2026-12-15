import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { updateProfileSchema } from './profile.dto';
import type { UpdateProfileInput } from './profile.dto';
import { ProfileService } from './profile.service';
import type { OnboardingChecklistView, ProfileView } from './profile.service';

@ApiTags('profile')
@ApiBearerAuth()
@Controller('profile')
export class ProfileController {
  constructor(private readonly profile: ProfileService) {}

  @Get()
  @ApiOperation({ summary: 'Personal, employment, onboarding and verification profile' })
  get(@CurrentUser() user: AuthenticatedUser): Promise<ProfileView> {
    return this.profile.get(user.id);
  }

  @Patch()
  @ApiOperation({
    summary: 'Update profile and onboarding stage 2 fields',
    description:
      'Setting expectedPayday also creates/updates the split schedule for that day (1–28, Africa/Lagos).',
  })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(updateProfileSchema)) body: UpdateProfileInput,
  ): Promise<ProfileView> {
    return this.profile.update(user.id, body);
  }
}

@ApiTags('onboarding')
@ApiBearerAuth()
@Controller('onboarding')
export class OnboardingController {
  constructor(private readonly profile: ProfileService) {}

  @Get('checklist')
  @ApiOperation({ summary: 'Persistent first-time setup checklist and onboarding progress' })
  checklist(@CurrentUser() user: AuthenticatedUser): Promise<OnboardingChecklistView> {
    return this.profile.checklist(user.id);
  }
}
