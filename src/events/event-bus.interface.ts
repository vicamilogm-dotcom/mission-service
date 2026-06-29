/**
 * Contract for publishing events to the platform-wide message bus.
 *
 * The bus is the spine of the InflightOS architecture (see Part 3):
 * MissionCompleted, MediaIngested, SampleApproved, InvoiceRequested all
 * travel through it. Modules subscribe to the events they care about and
 * react asynchronously.
 *
 * Defining this as an interface (with the EVENT_BUS token) lets us swap
 * implementations without touching the publisher logic. In dev we log to
 * the console; in production we publish to Cloud Pub/Sub (recommended for
 * GCP) or AWS EventBridge.
 */
export const EVENT_BUS = Symbol('EVENT_BUS');

export interface PublishedEvent {
  /** Globally unique event ID (UUID v4). Used by consumers as a dedup key. */
  id: string;

  /** Event type, e.g., 'MissionCompleted'. */
  type: string;

  /** Schema version of the payload. */
  schemaVersion: number;

  /** When the underlying business action happened. */
  occurredAt: Date;

  /** Type-specific payload (already JSON-parsed). */
  payload: Record<string, unknown>;
}

export interface IEventBus {
  /**
   * Publish an event to the bus.
   * Resolves once the bus has acknowledged receipt. Throws if the bus
   * rejected the message (network error, auth failure, schema violation).
   * The outbox publisher catches these and retries with exponential backoff.
   */
  publish(event: PublishedEvent): Promise<void>;
}
