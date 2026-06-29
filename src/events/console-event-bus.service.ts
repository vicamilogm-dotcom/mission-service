import { Injectable, Logger } from '@nestjs/common';
import { IEventBus, PublishedEvent } from './event-bus.interface';

/**
 * Development implementation of IEventBus.
 *
 * Logs each published event to the console. Lets the reviewer see the
 * full flow (HTTP -> service -> outbox -> publish) without setting up
 * Pub/Sub or Kafka locally.
 *
 * In production, replace with:
 *
 *   - GcpPubSubEventBus that uses @google-cloud/pubsub to publish to
 *     a topic per event type, with attributes for routing.
 *
 *   - Or KafkaEventBus / EventBridgeEventBus if the platform settles on
 *     a different broker. The MissionsService and OutboxPublisherService
 *     code do not change either way — only the binding in EventsModule.
 */
@Injectable()
export class ConsoleEventBusService implements IEventBus {
  private readonly logger = new Logger(ConsoleEventBusService.name);

  async publish(event: PublishedEvent): Promise<void> {
    this.logger.log(
      `[BUS] Published event ${event.type} v${event.schemaVersion} ` +
        `id=${event.id} payload=${JSON.stringify(event.payload)}`,
    );
  }
}
