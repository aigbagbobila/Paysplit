import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { HEPAID_CLIENT, HepaidError } from '../providers/hepaid/hepaid.client';
import type { HepaidBank, HepaidClient } from '../providers/hepaid/hepaid.client';

const CACHE_TTL_MS = 60 * 60 * 1000;

@Injectable()
export class BanksService {
  private cache: { fetchedAt: number; banks: HepaidBank[] } | null = null;

  constructor(@Inject(HEPAID_CLIENT) private readonly hepaid: HepaidClient) {}

  async list(): Promise<HepaidBank[]> {
    if (this.cache && Date.now() - this.cache.fetchedAt < CACHE_TTL_MS) {
      return this.cache.banks;
    }

    try {
      const banks = await this.hepaid.listBanks('NGN');
      this.cache = { fetchedAt: Date.now(), banks };
      return banks;
    } catch (error) {
      if (this.cache) return this.cache.banks;
      if (error instanceof HepaidError) {
        throw new ServiceUnavailableException({
          code: 'BANK_LIST_UNAVAILABLE',
          message: 'The bank list is temporarily unavailable.',
        });
      }
      throw error;
    }
  }
}
