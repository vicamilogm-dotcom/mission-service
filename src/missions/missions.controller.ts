import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { MissionsService } from './missions.service';
import { MissionCompletedDto } from './dto/mission-completed.dto';
import { MissionCompletedResponseDto } from './dto/mission-completed-response.dto';

/**
 * MissionsController — HTTP boundary for mission-related operations.
 *
 * Controllers in this project are intentionally THIN. Their job is to:
 *
 *   - Accept the HTTP request.
 *   - Let NestJS validate the DTO (handled automatically by the global
 *     ValidationPipe configured in main.ts).
 *   - Delegate to the service.
 *   - Return the result.
 *
 * They contain no business logic, no transaction management, no logging
 * of domain events. That separation makes the service unit-testable
 * without HTTP, and the controller easy to read.
 *
 * If you ever need to add a second transport (gRPC, message consumer,
 * scheduled batch) for the same business action, you reuse the service
 * unchanged and add another adapter alongside this controller.
 */
@Controller()
export class MissionsController {
  constructor(private readonly missionsService: MissionsService) {}

  /**
   * POST /mission-completed
   *
   * Marks a mission as completed and triggers the downstream flow
   * (audit, event, image automation).
   *
   * Response codes:
   *   200 OK         — Mission transitioned to COMPLETED, OR was already
   *                    COMPLETED (idempotent replay).
   *   400 Bad Request — DTO validation failed (handled by ValidationPipe).
   *   404 Not Found  — Mission UUID does not exist.
   *   409 Conflict   — Mission is in a state that cannot transition to
   *                    COMPLETED (e.g., SCHEDULED, CANCELLED, REJECTED).
   *
   * We return 200, not 201, on success because we are not creating a new
   * Mission resource — we are mutating an existing one. The new audit log
   * row is a side effect, not the resource being addressed.
   */
  @Post('mission-completed')
  @HttpCode(HttpStatus.OK)
  async missionCompleted(
    @Body() dto: MissionCompletedDto,
  ): Promise<MissionCompletedResponseDto> {
    return this.missionsService.completeMission(dto);
  }
}
