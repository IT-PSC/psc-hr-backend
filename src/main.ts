import { ValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import {
  assertProductionConfig,
  assertProductionRedis,
} from './common/production-guards';
import { buildSwaggerConfig } from './common/swagger/document';
import {
  filterDocumentForRole,
  SWAGGER_ROLES,
} from './common/swagger/role-docs';

const SWAGGER_UI_OPTIONS = {
  persistAuthorization: true,
  operationsSorter: 'alpha' as const,
  docExpansion: 'list' as const,
  filter: true,
  displayRequestDuration: true,
};

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  const config = app.get(ConfigService);

  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  const corsOrigin = config.get<string>('CORS_ORIGIN') ?? 'http://localhost:5173';
  app.enableCors({
    origin: corsOrigin.split(',').map((o) => o.trim()),
    credentials: true,
  });

  assertProductionConfig({
    ...process.env,
    NODE_ENV: config.get<string>('NODE_ENV') ?? process.env.NODE_ENV,
    JWT_SECRET: config.get<string>('JWT_SECRET') ?? process.env.JWT_SECRET,
    DATABASE_URL: config.get<string>('DATABASE_URL') ?? process.env.DATABASE_URL,
    AUTH_DEMO_2FA: config.get<string>('AUTH_DEMO_2FA') ?? process.env.AUTH_DEMO_2FA,
    REDIS_ENABLED: config.get<string>('REDIS_ENABLED') ?? process.env.REDIS_ENABLED,
    ALLOW_DEMO_SEED:
      config.get<string>('ALLOW_DEMO_SEED') ?? process.env.ALLOW_DEMO_SEED,
  });
  await assertProductionRedis({
    ...process.env,
    NODE_ENV: config.get<string>('NODE_ENV') ?? process.env.NODE_ENV,
    REDIS_ENABLED: config.get<string>('REDIS_ENABLED') ?? process.env.REDIS_ENABLED,
    REDIS_HOST: config.get<string>('REDIS_HOST') ?? process.env.REDIS_HOST,
    REDIS_PORT: config.get<string>('REDIS_PORT') ?? process.env.REDIS_PORT,
    REDIS_PASSWORD:
      config.get<string>('REDIS_PASSWORD') ?? process.env.REDIS_PASSWORD,
  });
  const isProduction =
    (config.get<string>('NODE_ENV') ?? process.env.NODE_ENV) === 'production';

  const swaggerEnabled =
    (config.get<string>('SWAGGER_ENABLED') ?? 'true').toLowerCase() === 'true' &&
    !isProduction;
  if (swaggerEnabled) {
    const swagger = buildSwaggerConfig();
    const document = SwaggerModule.createDocument(app, swagger);

    SwaggerModule.setup('api/docs', app, document, {
      jsonDocumentUrl: 'api/docs-json',
      swaggerOptions: SWAGGER_UI_OPTIONS,
    });

    for (const role of SWAGGER_ROLES) {
      const roleDoc = filterDocumentForRole(document, role);
      SwaggerModule.setup(`api/docs/${role}`, app, roleDoc, {
        jsonDocumentUrl: `api/docs/${role}-json`,
        swaggerOptions: SWAGGER_UI_OPTIONS,
      });
    }
  }

  const port = Number(config.get('PORT') ?? 3001);
  await app.listen(port);
  console.log(`PSC HR Backend listening on http://localhost:${port}/api`);
  if (swaggerEnabled) {
    console.log(`Swagger docs: http://localhost:${port}/api/docs`);
    for (const role of SWAGGER_ROLES) {
      console.log(`  role ${role}: http://localhost:${port}/api/docs/${role}`);
    }
  }
}
bootstrap();


