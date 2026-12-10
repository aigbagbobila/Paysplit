import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { previewRulesSchema, replaceRulesSchema, scheduleSchema } from './rules.dto';
import type { PreviewRulesInput, ReplaceRulesInput, ScheduleInput } from './rules.dto';
import { RulesService } from './rules.service';
import type { PreviewView, RuleView, ScheduleView } from './rules.service';

@ApiTags('split-rules')
@ApiBearerAuth()
@Controller('split-rules')
export class RulesController {
  constructor(private readonly rules: RulesService) {}

  @Get()
  @ApiOperation({ summary: 'Rules in funding order' })
  list(@CurrentUser() user: AuthenticatedUser): Promise<RuleView[]> {
    return this.rules.list(user.id);
  }

  @Put()
  @ApiOperation({ summary: 'Replace all rules; array order becomes priority' })
  replace(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(replaceRulesSchema)) body: ReplaceRulesInput,
  ): Promise<RuleView[]> {
    return this.rules.replace(user.id, body);
  }

  @Post('preview')
  @HttpCode(200)
  @ApiOperation({ summary: 'Preview an unsaved rule set against a salary' })
  preview(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(previewRulesSchema)) body: PreviewRulesInput,
  ): Promise<PreviewView> {
    return this.rules.preview(user.id, body);
  }
}

@ApiTags('split-schedule')
@ApiBearerAuth()
@Controller('split-schedule')
export class ScheduleController {
  constructor(private readonly rules: RulesService) {}

  @Get()
  @ApiOperation({ summary: 'Current pay schedule, or null when unset' })
  get(@CurrentUser() user: AuthenticatedUser): Promise<ScheduleView | null> {
    return this.rules.getSchedule(user.id);
  }

  @Put()
  @ApiOperation({ summary: 'Set the salary day (1–28, Africa/Lagos)' })
  upsert(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(scheduleSchema)) body: ScheduleInput,
  ): Promise<ScheduleView> {
    return this.rules.upsertSchedule(user.id, body);
  }
}
