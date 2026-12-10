import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/current-user.decorator';
import { ZodValidationPipe } from '../common/zod-validation.pipe';
import { provisionCollectionSchema, savingsWalletNameSchema } from './accounts.dto';
import type { ProvisionCollectionInput, SavingsWalletNameInput } from './accounts.dto';
import { AccountsService } from './accounts.service';
import type { CollectionAccountView, SavingsWalletView } from './accounts.service';

@ApiTags('accounts')
@ApiBearerAuth()
@Controller('accounts')
export class AccountsController {
  constructor(private readonly accounts: AccountsService) {}

  @Get('collection')
  @ApiOperation({ summary: 'The dedicated collection account and its ledger balance' })
  async getCollection(@CurrentUser() user: AuthenticatedUser): Promise<CollectionAccountView> {
    const account = await this.accounts.getCollection(user.id);
    if (!account) {
      throw new NotFoundException({
        code: 'NO_COLLECTION_ACCOUNT',
        message: 'Provision a collection account first.',
      });
    }
    return account;
  }

  @Post('collection')
  @HttpCode(201)
  @ApiOperation({ summary: 'Reserve a dedicated account with HePaid (requires VERIFIED KYC)' })
  provision(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(provisionCollectionSchema)) body: ProvisionCollectionInput,
  ): Promise<CollectionAccountView> {
    return this.accounts.provision(user.id, body);
  }

  @Get('savings')
  @ApiOperation({ summary: 'Savings wallets with derived balances' })
  listSavings(@CurrentUser() user: AuthenticatedUser): Promise<SavingsWalletView[]> {
    return this.accounts.listSavings(user.id);
  }

  @Post('savings')
  @HttpCode(201)
  @ApiOperation({ summary: 'Create a savings wallet' })
  createSavings(
    @CurrentUser() user: AuthenticatedUser,
    @Body(new ZodValidationPipe(savingsWalletNameSchema)) body: SavingsWalletNameInput,
  ): Promise<SavingsWalletView> {
    return this.accounts.createSavings(user.id, body.name);
  }

  @Patch('savings/:id')
  @ApiOperation({ summary: 'Rename a savings wallet' })
  renameSavings(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(savingsWalletNameSchema)) body: SavingsWalletNameInput,
  ): Promise<SavingsWalletView> {
    return this.accounts.renameSavings(user.id, id, body.name);
  }

  @Delete('savings/:id')
  @HttpCode(204)
  @ApiOperation({ summary: 'Archive an empty savings wallet' })
  archiveSavings(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id', ParseUUIDPipe) id: string,
  ): Promise<void> {
    return this.accounts.archiveSavings(user.id, id);
  }
}
