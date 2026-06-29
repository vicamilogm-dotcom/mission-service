import {
  IsUUID,
  IsOptional,
  IsString,
  IsNumber,
  Min,
  IsDateString,
  MaxLength,
} from 'class-validator';

/**
 * Request body for POST /mission-completed.
 *
 * NestJS automatically validates this DTO using class-validator decorators
 * before the controller method is invoked. If validation fails, the request
 * is rejected with HTTP 400 and a structured error message — the service
 * layer never sees malformed data.
 *
 * This is the boundary contract between the outside world and our domain
 * logic. Keep it strict: every field should have a clear validator, and
 * unknown fields should be stripped (configured globally via ValidationPipe).
 */
export class MissionCompletedDto {
  /**
   * UUID of the mission being completed.
   * Required. The service uses this to look up the mission and validate
   * the transition.
   */
  @IsUUID('4', { message: 'missionId must be a valid UUID v4' })
  missionId: string;

  /**
   * UUID of the user (pilot, dispatcher, automated system) reporting the
   * completion. Required for audit — we never accept anonymous state changes.
   */
  @IsUUID('4', { message: 'actorId must be a valid UUID v4' })
  actorId: string;

  /**
   * When the mission actually ended (ISO 8601 timestamp).
   * We accept this from the caller because the mobile app may report a
   * completion that happened minutes ago (e.g., offline pilot syncing later).
   * Trusting the server clock here would lose information.
   */
  @IsDateString()
  completedAt: string;

  /**
   * Total flight duration in seconds. Optional but useful for analytics and
   * for the AI layer to detect anomalies (missions that took much longer
   * than expected for a given location).
   */
  @IsOptional()
  @IsNumber()
  @Min(0)
  durationSeconds?: number;

  /**
   * Free-form notes from the pilot or operator (visibility issues, equipment
   * notes, etc.). Capped at 2000 characters to prevent abuse.
   */
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}
