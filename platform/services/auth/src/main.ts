import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import { Logger, ValidationPipe } from '@nestjs/common';
import { json } from 'express';
import { AppModule } from './app.module';

export async function bootstrap(port = Number(process.env.PORT ?? 3004), host = process.env.HOST ?? '0.0.0.0'): Promise<void> {
  const app = await NestFactory.create(AppModule, { bodyParser: false });
  app.use(json({ limit: '7mb' }));
  app.use(cookieParser());
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
      forbidUnknownValues: true,
    }),
  );
  app.enableShutdownHooks();

  await app.listen(port, host);
}

if (require.main === module) void bootstrap().catch((error: unknown) => {
  const logger = new Logger('AuthBootstrap');
  logger.error('Auth service failed to start', error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
