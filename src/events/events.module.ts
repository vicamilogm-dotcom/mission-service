import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { OutboxEvent } from '../missions/entities/outbox-event.entity';
import { EVENT_BUS } from './event-bus.interface';
import { ConsoleEventBusService } from './console-event-bus.service';
import { OutboxPublisherService } from './outbox-publisher.service';

/**
 * EventsModule owns:
 *   - The EVENT_BUS provider (currently the console implementation).
 *   - The OutboxPublisherService background worker.
 *
 * The outbox table itself is registered here so the publisher can read it.
 * Note that MissionsModule ALSO registers OutboxEvent for writing — TypeORM
 * is fine with the same entity being registered in multiple feature modules.
 *
 * If/when we add more publishers (for example, a dedicated AnalyticsPublisher
 * that pushes a denormalized stream into BigQuery), they live here too.
 */
@Module({
  imports: [TypeOrmModule.forFeature([OutboxEvent])],
  providers: [
    {
      provide: EVENT_BUS,
      useClass: ConsoleEventBusService,
    },
    OutboxPublisherService,
  ],
  exports: [EVENT_BUS],
})
export class EventsModule {}
