import { Injectable, Logger } from '@nestjs/common';
import { IImageAutomation } from './image-automation.interface';

/**
 * Development implementation of IImageAutomation.
 *
 * Logs the call to the console instead of hitting a real Image Automation
 * service. This keeps the project runnable with zero external dependencies
 * for the assessment reviewer.
 *
 * In production, swap this for a real implementation that does one of:
 *
 *   - HTTP POST to the Image Automation API gateway, with retries and
 *     circuit breaker (e.g., using axios-retry or @nestjs/terminus).
 *
 *   - Publish to a Cloud Tasks / Pub/Sub queue that the Image Automation
 *     workers consume. This is the recommended option for the InflightOS
 *     architecture (see Part 3) because it absorbs backpressure naturally.
 *
 * The IMAGE_AUTOMATION DI token in image-automation.module.ts is what binds
 * the interface to the implementation. Switching from mock to real changes
 * one line in that module.
 */
@Injectable()
export class MockImageAutomationService implements IImageAutomation {
  private readonly logger = new Logger(MockImageAutomationService.name);

  async triggerIngestion(input: {
    missionId: string;
    eventId: string;
    completedAt: Date;
  }): Promise<void> {
    // Simulate a small async latency so timing behavior matches a real call.
    await new Promise((resolve) => setTimeout(resolve, 10));

    this.logger.log(
      `[MOCK] Ingestion triggered for mission=${input.missionId} ` +
        `(eventId=${input.eventId}, completedAt=${input.completedAt.toISOString()})`,
    );
  }
}
