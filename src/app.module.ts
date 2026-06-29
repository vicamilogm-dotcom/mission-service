import { Module, OnApplicationBootstrap } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ScheduleModule } from '@nestjs/schedule';

import { Mission } from './missions/entities/mission.entity';
import { AuditLog } from './missions/entities/audit-log.entity';
import { OutboxEvent } from './missions/entities/outbox-event.entity';
import { MissionStatus } from './common/enums/mission-status.enum';

import { MissionsModule } from './missions/missions.module';
import { EventsModule } from './events/events.module';
import { ImageAutomationModule } from './image-automation/image-automation.module';
import { MissionsService } from './missions/missions.service';

/**
 * AppModule — the root composition of the application.
 *
 * Wires up:
 *   - TypeORM with SQLite (file-based, zero-setup for the assessment reviewer).
 *   - @nestjs/schedule (for the outbox publisher cron).
 *   - All feature modules.
 *
 * Production note: the database choice is driven entirely from this file.
 * Switching to PostgreSQL + PostGIS (the recommended production stack from
 * Part 3) means changing the `type` option and adding the connection URL
 * via environment variables. The application code does not change.
 */
@Module({
  imports: [
    // -------------------------------------------------------------------
    // Database
    //
    // SQLite is used here for portability — the reviewer can run the
    // project with `npm install && npm run start:dev` and zero infra.
    // The database file is created on first start and lives at
    // ./mission-service.sqlite. It is git-ignored.
    //
    // In production, replace with:
    //
    //   TypeOrmModule.forRoot({
    //     type: 'postgres',
    //     url: process.env.DATABASE_URL,
    //     entities: [Mission, AuditLog, OutboxEvent],
    //     synchronize: false,           // use migrations instead
    //     migrationsRun: true,
    //     ssl: { rejectUnauthorized: true },
    //   })
    //
    // The `synchronize: true` setting is DEV-ONLY. In production we use
    // explicit migrations so schema changes are reviewed and reversible.
    // -------------------------------------------------------------------
    TypeOrmModule.forRoot({
      type: 'sqlite',
      database: 'mission-service.sqlite',
      entities: [Mission, AuditLog, OutboxEvent],
      synchronize: true,
      logging: false,
    }),

    // -------------------------------------------------------------------
    // Scheduling (for the outbox publisher cron)
    // -------------------------------------------------------------------
    ScheduleModule.forRoot(),

    // -------------------------------------------------------------------
    // Feature modules
    // -------------------------------------------------------------------
    MissionsModule,
    EventsModule,
    ImageAutomationModule,
  ],
})
export class AppModule implements OnApplicationBootstrap {
  constructor(private readonly missionsService: MissionsService) {}

  /**
   * Seed a sample mission so the reviewer can curl the endpoint immediately.
   *
   * This runs ONCE after all modules are initialized. The seed function is
   * idempotent (if the mission already exists, nothing happens), so it is
   * safe to call on every startup during development.
   *
   * The seeded mission ID is fixed so the README can document a working
   * curl command without dynamic UUIDs.
   */
  async onApplicationBootstrap() {
    await this.missionsService.seedDevMission({
      id: '11111111-1111-4111-8111-111111111111',
      projectId: '22222222-2222-4222-8222-222222222222',
      pilotId: '33333333-3333-4333-8333-333333333333',
      latitude: 26.1224,    // Fort Lauderdale, FL (matches the client location)
      longitude: -80.1373,
      status: MissionStatus.IN_FLIGHT,
      completedAt: null,
    });
  }
}
