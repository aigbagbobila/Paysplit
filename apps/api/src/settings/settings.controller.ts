import { Body, Controller, Get, Patch } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { updateSettingsSchema } from './settings.dto';
import type { UpdateSettingsInput } from './settings.dto';
import { SettingsService } from './settings.service';
import type { SettingsView } from './settings.service';

@ApiTags('settings')
@ApiBearerAuth()
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @ApiOperation({ summary: 'Profile settings' })
  get(@CurrentUser() user: AuthenticatedUser): Promise<SettingsView> {
    return this.settings.get(user.id);
  }

  @Patch()
  @ApiOperation({ summary: 'Update display name and phone' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(updateSettingsSchema)) body: UpdateSettingsInput,
  ): Promise<SettingsView> {
    return this.settings.update(user.id, body);
  }
}
