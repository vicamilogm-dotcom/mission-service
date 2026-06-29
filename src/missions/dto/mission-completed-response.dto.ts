/**
 * Response body returned by POST /mission-completed.
 *
 * We return a small, explicit shape rather than the raw Mission entity for
 * two reasons:
 *
 *  1) Decoupling. The internal entity may grow new columns over time; the
 *     API contract should not change every time it does.
 *
 *  2) Idempotency signal. The `alreadyProcessed` flag tells the caller
 *     whether THIS call actually changed anything, or whether the mission
 *     was already COMPLETED from a previous successful call. This is
 *     useful for clients that want to differentiate between "I just won
 *     the race" and "the race was already won".
 */
export class MissionCompletedResponseDto {
  /** Mission UUID that was completed. */
  missionId: string;

  /** Current status (always COMPLETED if the call succeeded). */
  status: string;

  /** When the mission was completed (server-recorded). */
  completedAt: string;

  /** ID of the audit log row created for this completion. */
  auditLogId: number;

  /** UUID of the outbox event that will be published downstream. */
  eventId: string;

  /**
   * False if this call performed the transition.
   * True if the mission was already COMPLETED and we returned the existing
   * audit record (idempotent replay).
   */
  alreadyProcessed: boolean;
}
