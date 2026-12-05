import * as argon2 from 'argon2';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import { AppModule } from '../../src/app.module';
import { DomainExceptionFilter } from '../../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../../src/common/filters/validation-exception.filter';
import { User } from '../../src/users/entities/user.entity';
import { UsersService } from '../../src/users/users.service';
import { bodyOf } from './response-body';

/** Boots AppModule with the same global pipes/filters as `main.ts`. */
export async function createTestApp(): Promise<INestApplication<App>> {
  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleFixture.createNestApplication<INestApplication<App>>();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(
    new DomainExceptionFilter(),
    new ValidationExceptionFilter(),
  );
  await app.init();
  return app;
}

export interface LoggedUser {
  userId: string;
  accessToken: string;
}

/**
 * Creates a confirmed user (with its channel) and logs in through the real
 * `POST /auth/login` endpoint — email confirmation is covered by auth e2e.
 */
export async function createLoggedUser(
  app: INestApplication<App>,
  email: string,
  password = 'password123',
): Promise<LoggedUser> {
  const user = await app
    .get(UsersService)
    .createUserWithChannel(email, await argon2.hash(password));
  await app
    .get(DataSource)
    .getRepository(User)
    .update(user.id, { is_confirmed: true });

  // Setup helper, not the subject of the test: keep the auth rate limit
  // (10 req/min, phase-02-auth/TD-08) from tripping across test cases.
  app.get<ThrottlerStorageService>(ThrottlerStorage).storage.clear();

  const res = await request(app.getHttpServer())
    .post('/auth/login')
    .send({ email, password })
    .expect(200);
  return {
    userId: user.id,
    accessToken: bodyOf<{ access_token: string }>(res).access_token,
  };
}
