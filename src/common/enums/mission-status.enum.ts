/**
 * Mission lifecycle states.
 *
 * These states come directly from the data model defined in Part 4 of the
 * assessment. A Mission progresses through these states in a controlled way:
 * not every transition is valid (for example, you cannot go from SCHEDULED
 * directly to COMPLETED — the mission must have been IN_FLIGHT first).
 *
 * The validation of allowed transitions lives in MissionsService.
 * Centralizing the rules in code (instead of relying on convention) prevents
 * the data model from drifting over time as more developers touch it.
 */
export enum MissionStatus {
  /** Mission has been booked with a date and pilot, but not yet briefed. */
  SCHEDULED = 'SCHEDULED',

  /** Pre-flight briefing done, permits verified, ready for takeoff. */
  BRIEFED = 'BRIEFED',

  /** Pilot is currently flying. Media is being captured. */
  IN_FLIGHT = 'IN_FLIGHT',

  /**
   * Mission finished successfully. Media is ready for ingestion.
   * This is the target state for the POST /mission-completed endpoint.
   */
  COMPLETED = 'COMPLETED',

  /**
   * Mission was performed but rejected by QA (poor quality, safety issue).
   * A new mission must be scheduled to redo the work.
   */
  REJECTED = 'REJECTED',

  /** Mission cancelled before takeoff (weather, permits, client request). */
  CANCELLED = 'CANCELLED',
}
