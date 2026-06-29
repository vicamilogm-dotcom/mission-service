import { Module } from '@nestjs/common';
import { IMAGE_AUTOMATION } from './image-automation.interface';
import { MockImageAutomationService } from './mock-image-automation.service';

/**
 * ImageAutomationModule wires the IImageAutomation contract to a concrete
 * implementation. Today that implementation is the in-process mock; in
 * production it would be a real HTTP or Pub/Sub client.
 *
 * Note the `useClass` binding pattern: consumers inject IMAGE_AUTOMATION
 * (the symbol), not the concrete class. That decoupling is what makes the
 * code testable (we substitute a fake in unit tests) and production-swap
 * friendly (we change one line here, not every caller).
 */
@Module({
  providers: [
    {
      provide: IMAGE_AUTOMATION,
      useClass: MockImageAutomationService,
    },
  ],
  exports: [IMAGE_AUTOMATION],
})
export class ImageAutomationModule {}
