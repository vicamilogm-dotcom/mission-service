import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Mission } from './entities/mission.entity';
import { AuditLog } from './entities/audit-log.entity';
import { OutboxEvent } from './entities/outbox-event.entity';
import { MissionsController } from './missions.controller';
import { MissionsService } from './missions.service';
import { ImageAutomationModule } from '../image-automation/image-automation.module';

/**
 * MissionsModule — the feature module that owns the mission domain.
 *
 * It registers the three entities it persists (Mission, AuditLog,
 * OutboxEvent) with TypeORM, and imports ImageAutomationModule for the
 * downstream trigger.
 *
 * Note that we do NOT import EventsModule here. The reason: MissionsService
 * does not publish events directly; it writes them to the outbox table,
 * which IS a Mission-module concern (it lives in the missions/entities
 * directory). The publisher lives in EventsModule and reads from the
 * same table. This separation is intentional: it lets us evolve the
 * publish mechanism (Pub/Sub today, Kafka tomorrow) without touching
 * the mission domain.
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Mission, AuditLog, OutboxEvent]),
    ImageAutomationModule,
  ],
  controllers: [MissionsController],
  providers: [MissionsService],
  exports: [MissionsService],
})
export class MissionsModule {}
