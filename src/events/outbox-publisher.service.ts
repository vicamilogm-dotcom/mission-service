import { Injectable, Logger, Inject } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository, LessThan } from 'typeorm';
import { Cron, CronExpression } from '@nestjs/schedule';
import { OutboxEvent } from '../missions/entities/outbox-event.entity';
import { EVENT_BUS, IEventBus } from './event-bus.interface';

/**
 * OutboxPublisherService — drains pending events from the outbox table
 * and publishes them to the real message bus.
 *
 * ============================================================================
 * WHY THIS SERVICE EXISTS
 * ============================================================================
 *
 * MissionsService writes pending events to the `outbox_events` table inside
 * the same transaction as the mission status update. That guarantees
 * consistency (no event without a corresponding state change, no state
 * change without a pending event) but it does NOT publish to the bus.
 *
 * This service is the other half: it runs on a schedule, picks up
 * undispatched rows, publishes them, and marks them as dispatched.
 *
 * Key properties:
 *
 *   1) Idempotent publish. Each event carries its own UUID. If we publish
 *      the same event twice (because we crashed after the publish but
 *      before marking it dispatched), the consumer dedupes on the event UUID.
 *
 *   2) Resilient to bus outages. If publishing fails, we increment
 *      `attempts` and leave the row pending. The next cron tick retries.
 *      Production should add exponential backoff and a dead-letter
 *      threshold (e.g., move to a manual-review table after 20 attempts).
 *
 *   3) Bounded batch size. We process at most BATCH_SIZE per tick to avoid
 *      monopolizing the database connection or overwhelming the bus.
 *
 * ============================================================================
 * SCALING NOTE
 * ============================================================================
 *
 * For higher throughput (>1000 events/sec) the recommended evolution path is:
 *
 *   - Switch from a cron poll to a Postgres LISTEN/NOTIFY trigger that
 *     wakes the publisher the instant a new row is inserted.
 *
 *   - Or use Debezium / change-data-capture (CDC) to stream the outbox
 *     table directly into Kafka. This is the same approach Shopify and
 *     Airbnb document publicly.
 *
 * For an MVP, cron polling at 1 Hz is plenty. We start simple and graduate
 * when the metrics demand it.
 * ============================================================================
 */
@Injectable()
export class OutboxPublisherService {
  private readonly logger = new Logger(OutboxPublisherService.name);

  /**
   * Maximum events drained per cron tick. Tunable; the right value depends
   * on average event size and bus throughput. 100 is a safe default.
   */
  private static readonly BATCH_SIZE = 100;

  constructor(
    @InjectRepository(OutboxEvent)
    private readonly outboxRepo: Repository<OutboxEvent>,

    @Inject(EVENT_BUS)
    private readonly eventBus: IEventBus,
  ) {}

  /**
   * Runs every 5 seconds in dev. In production this would be 1s or driven
   * by a Postgres LISTEN/NOTIFY signal for lower latency.
   *
   * @Cron is provided by @nestjs/schedule and runs the method on a schedule
   * inside the NestJS lifecycle, with proper graceful shutdown handling.
   */
  @Cron(CronExpression.EVERY_5_SECONDS)
  async drain(): Promise<void> {
    // Pick the oldest undispatched events. Ordering by createdAt preserves
    // causal order across events of the same type (within a single publisher
    // instance — multi-instance ordering requires partition keys, which is
    // why most production outboxes use a single publisher per partition).
    const pending = await this.outboxRepo.find({
      where: { dispatched: false },
      order: { createdAt: 'ASC' },
      take: OutboxPublisherService.BATCH_SIZE,
    });

    if (pending.length === 0) return;

    this.logger.debug(`Draining ${pending.length} pending event(s)`);

    for (const row of pending) {
      try {
        await this.eventBus.publish({
          id: row.id,
          type: row.eventType,
          schemaVersion: row.schemaVersion,
          occurredAt: row.createdAt,
          payload: JSON.parse(row.payload),
        });

        // Only mark as dispatched AFTER a successful publish. If the publish
        // throws, we leave `dispatched=false` and the next tick retries.
        row.dispatched = true;
        row.dispatchedAt = new Date();
        await this.outboxRepo.save(row);
      } catch (err) {
        // Increment the attempt counter and leave the row pending.
        // The next tick will try again. Production should add backoff
        // (skip rows whose `attempts` puts them in cool-down) and DLQ
        // (move rows with attempts >= N to a manual-review table).
        row.attempts += 1;
        await this.outboxRepo.save(row);
        this.logger.error(
          `Failed to publish outbox event id=${row.id} type=${row.eventType} ` +
            `attempts=${row.attempts}: ${err.message}`,
        );
      }
    }
  }
}
