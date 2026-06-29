import {
  Column,
  Entity,
  PrimaryColumn,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * Outbox event — pending event waiting to be published to the message bus.
 *
 * ============================================================================
 * WHY THIS TABLE EXISTS — THE OUTBOX PATTERN
 * ============================================================================
 *
 * The naive (and wrong) implementation of "save the mission, then publish an
 * event" looks like this:
 *
 *     await missionRepo.save(mission);          // 1. Write to database
 *     await eventBus.publish(missionEvent);     // 2. Publish to bus
 *
 * This has a classic distributed-systems bug: if step 1 succeeds but step 2
 * fails (network blip, bus down, process crashes between the two calls), the
 * database says the mission is COMPLETED but the rest of the platform
 * (Image Ops, Finance, Analytics) never finds out. The system is now
 * inconsistent, and there is no automatic way to recover.
 *
 * The Outbox pattern fixes this by making the event part of the same
 * database transaction as the state change:
 *
 *     await dataSource.transaction(async (tx) => {
 *       await tx.save(mission);                 // 1a. Status update
 *       await tx.save(auditLog);                // 1b. Audit record
 *       await tx.save(outboxEvent);             // 1c. Pending event row
 *     });
 *     // Either all three are committed, or none. No partial state.
 *
 * A separate background worker (OutboxPublisherService) then polls this
 * table, publishes pending events to the real bus, and marks them as
 * dispatched. If the worker crashes, it picks up where it left off.
 * If publishing fails, the row stays pending and gets retried.
 *
 * This is the same pattern Stripe, Shopify, and most serious financial
 * platforms use. It is the difference between a system that loses events
 * a few times a year and one that does not.
 * ============================================================================
 */
@Entity('outbox_events')
@Index(['dispatched', 'createdAt'])
export class OutboxEvent {
  /**
   * UUID of the event itself (NOT of the entity it refers to).
   * Consumers use this as the idempotency key on their side: if they receive
   * the same event UUID twice, they process it only once.
   */
  @PrimaryColumn('uuid')
  id: string;

  /**
   * Event type identifier (e.g., 'MissionCompleted', 'SampleApproved').
   * Matches the event catalog defined in Part 6 of the assessment.
   */
  @Column()
  eventType: string;

  /**
   * Schema version of the event payload.
   * Versioning from day one prevents painful migrations later when the
   * payload shape needs to change. Consumers can branch on this field.
   */
  @Column({ default: 1 })
  schemaVersion: number;

  /**
   * The actual event payload, JSON-serialized.
   * In PostgreSQL this would be JSONB. In SQLite we use text.
   */
  @Column({ type: 'text' })
  payload: string;

  /**
   * Whether the publisher has already dispatched this event to the bus.
   * The publisher sets this to true after a successful publish. The combined
   * index on (dispatched, createdAt) lets the publisher efficiently query
   * "give me the oldest 100 undispatched events".
   */
  @Column({ default: false })
  dispatched: boolean;

  /**
   * When the event was dispatched. Null until dispatched.
   * Useful for debugging and monitoring publish latency.
   */
  @Column({ type: 'datetime', nullable: true })
  dispatchedAt: Date | null;

  /**
   * Number of failed publish attempts. Useful for alerting (e.g., raise an
   * alarm if any row has attempts > 10, that means something is wrong with
   * the bus or with the event itself).
   */
  @Column({ default: 0 })
  attempts: number;

  /** When the event was created (i.e., when the business action happened). */
  @CreateDateColumn()
  createdAt: Date;
}
