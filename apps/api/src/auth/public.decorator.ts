import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC_KEY = 'paysplit:isPublic';

/** Opts a route out of the global auth guard (health, webhooks, internal tick). */
export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC_KEY, true);
