import {
  Column,
  Entity,
  PrimaryGeneratedColumn,
  CreateDateColumn,
  Index,
} from 'typeorm';

/**
 * Audit log entry — immutable record of a meaningful state change.
 *
 * Why this exists:
 *
 * Part 4 of the assessment established as a non-negotiable rule that "every
 * state change is an auditable event". This entity is how that rule is
 * enforced at the database level. Every time MissionsService changes a
 * Mission's status, it writes one row here, inside the same transaction
 * as the status update. No exceptions.
 *
 * Key properties of audit rows:
 *
 * 1) Append-only. Rows are never updated, never deleted. This is enforced
 *    in production by GRANTing only INSERT (no UPDATE/DELETE) on this table
 *    to the application user — a defense-in-depth measure against accidental
 *    or malicious tampering.
 *
 * 2) Self-contained. Each row captures the full context (who, when, from
 *    what state, to what state, with what payload) so that the audit trail
 *    can be reconstructed even if the related entities are archived.
 *
 * 3) Indexed by entity. The `entityType` + `entityId` pair has an index so
 *    we can quickly answer questions like "show me the full history of
 *    mission X" — a common request from operations and compliance.
 */
@Entity('audit_logs')
@Index(['entityType', 'entityId'])
export class AuditLog {
  /** Auto-incremented BIGINT in production; auto-int here for SQLite simplicity. */
  @PrimaryGeneratedColumn()
  id: number;

  /**
   * Type of the entity being audited (e.g., 'Mission', 'Invoice').
   * Stored as a string so this same table can serve multiple entity types,
   * keeping the audit story centralized rather than scattered across
   * per-entity tables.
   */
  @Column()
  entityType: string;

  /** UUID of the specific entity being audited. */
  @Column()
  entityId: string;

  /**
   * Short label describing what happened.
   * Examples: 'MISSION_COMPLETED', 'MISSION_REJECTED', 'INVOICE_ISSUED'.
   * Using a stable vocabulary here makes downstream analytics dashboards
   * much easier to build.
   */
  @Column()
  action: string;

  /**
   * State the entity was in before the action.
   * Null for "create" actions where there was no previous state.
   */
  @Column({ nullable: true })
  fromStatus: string | null;

  /** State the entity is in after the action. */
  @Column({ nullable: true })
  toStatus: string | null;

  /**
   * UUID of the user (or service account) that triggered the action.
   * Mandatory — anonymous state changes are not allowed.
   */
  @Column()
  actorId: string;

  /**
   * Free-form JSON payload with additional context (e.g., the original
   * request body, telemetry from the drone, notes from the pilot).
   * Stored as text in SQLite; would be JSONB in PostgreSQL for indexability.
   */
  @Column({ type: 'text', nullable: true })
  payload: string | null;

  /** When the action happened. Set by the database, never by the application. */
  @CreateDateColumn()
  createdAt: Date;
}
