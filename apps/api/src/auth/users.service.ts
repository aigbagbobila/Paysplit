import { ConflictException, Inject, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { CLERK_DIRECTORY } from './auth.types';
import type { AuthenticatedUser, ClerkDirectory, UserResolver } from './auth.types';

interface UserRow {
  id: string;
  clerkUserId: string;
  email: string;
  fullName: string | null;
}

function toAuthenticatedUser(user: UserRow): AuthenticatedUser {
  return {
    id: user.id,
    clerkUserId: user.clerkUserId,
    email: user.email,
    fullName: user.fullName,
  };
}

@Injectable()
export class UsersService implements UserResolver {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(CLERK_DIRECTORY) private readonly directory: ClerkDirectory,
  ) {}

  async findOrProvision(clerkUserId: string): Promise<AuthenticatedUser> {
    const existing = await this.prisma.user.findUnique({ where: { clerkUserId } });
    if (existing) {
      if (existing.fullName?.trim()) return toAuthenticatedUser(existing);

      const profile = await this.directory.getProfile(clerkUserId).catch(() => null);
      if (profile?.fullName?.trim()) {
        const updated = await this.prisma.user
          .update({
            where: { clerkUserId },
            data: { fullName: profile.fullName.trim() },
          })
          .catch(() => existing);
        return toAuthenticatedUser(updated);
      }
      return toAuthenticatedUser(existing);
    }

    const profile = await this.directory.getProfile(clerkUserId);

    try {
      const created = await this.prisma.user.create({
        data: {
          clerkUserId,
          email: profile.email,
          fullName: profile.fullName,
        },
      });
      return toAuthenticatedUser(created);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        const raced = await this.prisma.user.findUnique({ where: { clerkUserId } });
        if (raced) return toAuthenticatedUser(raced);
        // The email is already attached to another identity: never merge silently.
        throw new ConflictException('An account with this email already exists.');
      }
      throw error;
    }
  }
}
