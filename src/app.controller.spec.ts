import { Test, TestingModule } from '@nestjs/testing';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { PrismaService } from './common/prisma/prisma.service';

describe('AppController', () => {
  let appController: AppController;
  const previousRedis = process.env.REDIS_ENABLED;

  beforeEach(async () => {
    process.env.REDIS_ENABLED = 'false';
    const app: TestingModule = await Test.createTestingModule({
      controllers: [AppController],
      providers: [
        AppService,
        {
          provide: PrismaService,
          useValue: { $queryRaw: jest.fn().mockResolvedValue([{ '?column?': 1 }]) },
        },
      ],
    }).compile();

    appController = app.get<AppController>(AppController);
  });

  afterEach(() => {
    process.env.REDIS_ENABLED = previousRedis;
  });

  describe('health', () => {
    it('should return ok status when the database responds', async () => {
      await expect(appController.health()).resolves.toEqual(
        expect.objectContaining({ status: 'ok', database: 'up', redis: 'disabled' }),
      );
    });
  });
});
