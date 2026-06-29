import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { AppModule } from './app.module';

/**
 * Application bootstrap.
 *
 * The two pieces worth highlighting:
 *
 *   1) Global ValidationPipe with strict settings.
 *      - whitelist: true     -> strips properties not declared in the DTO.
 *                              Defends against attribute-injection attacks
 *                              and accidental over-posting.
 *      - forbidNonWhitelisted: true -> rejects requests that carry extra
 *                              properties, rather than silently ignoring
 *                              them. Useful in development to catch
 *                              client/server contract drift early.
 *      - transform: true     -> coerces payloads to the DTO classes so
 *                              decorators on derived getters work and
 *                              numeric/boolean fields are typed correctly.
 *
 *   2) Default exception handling.
 *      NestJS already maps NotFoundException -> 404, ConflictException -> 409,
 *      validation errors -> 400, and unknown errors -> 500 with a clean JSON
 *      body. No custom filter needed for this scope.
 */
async function bootstrap() {
  const app = await NestFactory.create(AppModule, {
    logger: ['log', 'error', 'warn', 'debug', 'verbose'],
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const port = process.env.PORT ?? 3000;
  await app.listen(port);

  Logger.log(
    `Mission service is listening on http://localhost:${port}`,
    'Bootstrap',
  );
  Logger.log(
    `Try: curl -X POST http://localhost:${port}/mission-completed -H "Content-Type: application/json" -d @sample-request.json`,
    'Bootstrap',
  );
}

bootstrap();
