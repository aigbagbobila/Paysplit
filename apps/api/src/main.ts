import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { EnvValidationError, loadEnv, type Env } from './config/env';

function loadEnvOrExit(logger: Logger): Env | null {
  try {
    return loadEnv();
  } catch (error) {
    if (error instanceof EnvValidationError) {
      for (const issue of error.issues) {
        logger.error(`${issue.path}: ${issue.message}`);
      }
    } else {
      logger.error('Failed to load environment');
    }
    process.exitCode = 1;
    return null;
  }
}

async function bootstrap(): Promise<void> {
  const logger = new Logger('Bootstrap');
  const env = loadEnvOrExit(logger);
  if (!env) return;

  // rawBody keeps the exact bytes the HePaid webhook signature covers.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    bodyParser: false,
  });
  // Selfies arrive as base64 JSON; the default 100kb parser limit rejects normal photos.
  app.useBodyParser('json', { limit: '8mb' });
  app.useBodyParser('urlencoded', { limit: '1mb', extended: true });
  app.set('trust proxy', 1);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'none'"],
          scriptSrc: ["'self'", "'unsafe-inline'"],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:'],
          connectSrc: ["'self'"],
          frameAncestors: ["'none'"],
        },
      },
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.enableCors({
    origin: [env.WEB_ORIGIN.replace(/\/+$/, '')],
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type', 'Idempotency-Key'],
    optionsSuccessStatus: 204,
  });

  app.enableShutdownHooks();

  const document = SwaggerModule.createDocument(
    app,
    new DocumentBuilder()
      .setTitle('PaySplit API')
      .setDescription('Salary splitting, ledger and payouts. Test mode only.')
      .setVersion('0.1.0')
      .addBearerAuth()
      .build(),
  );
  SwaggerModule.setup('docs', app, document);

  // Render/Fly inject PORT; local development uses API_PORT.
  const port = Number.parseInt(process.env.PORT ?? '', 10) || env.API_PORT;
  await app.listen(port, '0.0.0.0');
  logger.log(`API listening on port ${port} (${env.NODE_ENV})`);
}

void bootstrap();
