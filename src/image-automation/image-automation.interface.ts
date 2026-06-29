/**
 * Contract for triggering the Image Automation engine.
 *
 * Defining this as an interface (with the IMAGE_AUTOMATION token) means
 * MissionsService depends on the contract, not the concrete implementation.
 *
 * In development we wire up MockImageAutomationService (logs to console).
 * In production we wire up a real HTTP client that calls the Image
 * Automation API or publishes to Cloud Tasks. The MissionsService code
 * does not change.
 *
 * This is the same dependency-inversion pattern that lets us swap SQLite
 * for PostgreSQL without touching the domain logic.
 */
export const IMAGE_AUTOMATION = Symbol('IMAGE_AUTOMATION');

export interface IImageAutomation {
  /**
   * Enqueue the ingestion + processing job for a completed mission's media.
   *
   * This call MUST be safe to retry. If the same missionId is sent twice,
   * Image Automation should detect the duplicate on its side (using the
   * eventId we pass as the dedup key) and process only once.
   *
   * Returns once the job has been ACCEPTED by the queue, not once the job
   * has finished. Image processing can take many minutes; we never block
   * the HTTP request on it.
   */
  triggerIngestion(input: {
    missionId: string;
    eventId: string;
    completedAt: Date;
  }): Promise<void>;
}
