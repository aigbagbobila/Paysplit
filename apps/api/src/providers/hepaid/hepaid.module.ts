import { Global, Module } from '@nestjs/common';
import { HEPAID_CLIENT, HttpHepaidClient } from './hepaid.client';

@Global()
@Module({
  providers: [{ provide: HEPAID_CLIENT, useClass: HttpHepaidClient }],
  exports: [HEPAID_CLIENT],
})
export class HepaidModule {}
