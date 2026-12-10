import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface AuditEntry {
  userId: string | null;
  actorType: 'USER' | 'SYSTEM';
  action: string;
  entityType: string;
  entityId?: string | null;
  /** Never pass secrets, BVN/NIN, full account numbers or raw provider payloads. */
  after?: Prisma.InputJsonValue;
  ipHash?: string | null;
}

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  async record(entry: AuditEntry): Promise<void> {
    await this.prisma.auditLog.create({
      data: {
        userId: entry.userId,
        actorType: entry.actorType,
        action: entry.action,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        after: entry.after,
        ipHash: entry.ipHash ?? null,
      },
    });
  }
}
