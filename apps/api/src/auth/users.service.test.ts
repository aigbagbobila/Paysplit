import { describe, expect, it, vi } from 'vitest';
import type { PrismaService } from '../prisma/prisma.service';
import type { ClerkDirectory } from './auth.types';
import { UsersService } from './users.service';

function makeService(user: {
  findUnique: ReturnType<typeof vi.fn>;
  create?: ReturnType<typeof vi.fn>;
  update?: ReturnType<typeof vi.fn>;
}, directory: ClerkDirectory) {
  const prisma = {
    user: {
      create: vi.fn(),
      update: vi.fn(),
      ...user,
    },
  } as unknown as PrismaService;
  return new UsersService(prisma, directory);
}

const row = {
  id: 'user_1',
  clerkUserId: 'clerk_1',
  email: 'ada@example.com',
  fullName: null as string | null,
};

describe('UsersService', () => {
  it('backfills a missing display name for an existing user from Clerk', async () => {
    const directory: ClerkDirectory = {
      getProfile: vi.fn().mockResolvedValue({ email: 'ada@example.com', fullName: 'adaobi' }),
    };
    const update = vi.fn().mockResolvedValue({ ...row, fullName: 'adaobi' });
    const service = makeService(
      { findUnique: vi.fn().mockResolvedValue(row), update },
      directory,
    );

    await expect(service.findOrProvision('clerk_1')).resolves.toEqual({
      id: 'user_1',
      clerkUserId: 'clerk_1',
      email: 'ada@example.com',
      fullName: 'adaobi',
    });
    expect(update).toHaveBeenCalledWith({
      where: { clerkUserId: 'clerk_1' },
      data: { fullName: 'adaobi' },
    });
  });

  it('does not call Clerk when the existing user already has a name', async () => {
    const directory: ClerkDirectory = {
      getProfile: vi.fn().mockResolvedValue({ email: 'ada@example.com', fullName: 'Other' }),
    };
    const service = makeService(
      { findUnique: vi.fn().mockResolvedValue({ ...row, fullName: 'Ada Obi' }) },
      directory,
    );

    const user = await service.findOrProvision('clerk_1');
    expect(user.fullName).toBe('Ada Obi');
    expect(directory.getProfile).not.toHaveBeenCalled();
  });

  it('provisions a new user with the Clerk display name', async () => {
    const directory: ClerkDirectory = {
      getProfile: vi.fn().mockResolvedValue({ email: 'ada@example.com', fullName: 'Ada Obi' }),
    };
    const create = vi.fn().mockResolvedValue({ ...row, fullName: 'Ada Obi' });
    const service = makeService(
      { findUnique: vi.fn().mockResolvedValue(null), create },
      directory,
    );

    const user = await service.findOrProvision('clerk_1');
    expect(user.fullName).toBe('Ada Obi');
    expect(create).toHaveBeenCalledWith({
      data: { clerkUserId: 'clerk_1', email: 'ada@example.com', fullName: 'Ada Obi' },
    });
  });
});
