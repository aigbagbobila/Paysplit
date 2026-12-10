import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { createBeneficiarySchema, updateBeneficiarySchema } from './beneficiaries.dto';
import type { CreateBeneficiaryInput, UpdateBeneficiaryInput } from './beneficiaries.dto';
import { BeneficiariesService } from './beneficiaries.service';
import type { BeneficiaryView } from './beneficiaries.service';

@ApiTags('beneficiaries')
@ApiBearerAuth()
@Controller('beneficiaries')
export class BeneficiariesController {
  constructor(private readonly beneficiaries: BeneficiariesService) {}

  @Get()
  @ApiOperation({ summary: 'Active recipients with masked account numbers' })
  list(@CurrentUser() user: AuthenticatedUser): Promise<BeneficiaryView[]> {
    return this.beneficiaries.list(user.id);
  }

  @Post()
  @HttpCode(201)
  @ApiOperation({ summary: 'Resolve an account name and save it as a recipient' })
  create(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(createBeneficiarySchema)) body: CreateBeneficiaryInput,
  ): Promise<BeneficiaryView> {
    return this.beneficiaries.create(user.id, body);
  }

  @Patch(':id')
  @ApiOperation({ summary: 'Rename a recipient' })
  update(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(updateBeneficiarySchema)) body: UpdateBeneficiaryInput,
  ): Promise<BeneficiaryView> {
    return this.beneficiaries.update(user.id, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Archive an unused recipient' })
  archive(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.beneficiaries.archive(user.id, id);
  }
}
