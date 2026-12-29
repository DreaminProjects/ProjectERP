import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

export async function bootstrap(port = Number(process.env.PORT ?? 3003), host = process.env.HOST ?? '0.0.0.0'): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();

  await app.listen(port, host);
}

if (require.main === module) void bootstrap();
