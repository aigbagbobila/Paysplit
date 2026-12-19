import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AuthGuard } from './auth.guard';
import { CLERK_DIRECTORY, TOKEN_VERIFIER, USER_RESOLVER } from './auth.types';
import { HttpClerkDirectory } from './clerk-user-directory';
import { JoseClerkTokenVerifier } from './clerk-token.verifier';
import { UsersService } from './users.service';

@Module({
  providers: [
    UsersService,
    { provide: TOKEN_VERIFIER, useClass: JoseClerkTokenVerifier },
    { provide: CLERK_DIRECTORY, useClass: HttpClerkDirectory },
    { provide: USER_RESOLVER, useExisting: UsersService },
    { provide: APP_GUARD, useClass: AuthGuard },
  ],
  exports: [UsersService, TOKEN_VERIFIER],
})
export class AuthModule {}
