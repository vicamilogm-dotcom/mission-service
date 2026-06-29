import {
  Column,
  Entity,
  PrimaryColumn,
  CreateDateColumn,
  UpdateDateColumn,
} from 'typeorm';
import { MissionStatus } from '../../common/enums/mission-status.enum';

/**
 * Mission entity — represents a single drone/flight operation within a project.
 *
 * This is one of the eight core entities defined in Part 4 of the assessment.
 * It is owned by the Flight Operations module: only that module creates and
 * updates Mission rows. Other modules (Project Management, Analytics, etc.)
 * read it through APIs or via the analytics replica, never directly.
 *
 * Key design decisions:
 *
 * 1) UUID primary key (not auto-increment). UUIDs work across modules and
 *    services without collision. They also let us accept the mission_id from
 *    upstream systems without remapping.
 *
 * 2) Status field as a typed enum, not a free-text string. The set of valid
 *    states is closed; allowing arbitrary strings would defeat the whole
 *    point of a controlled lifecycle.
 *
 * 3) Soft-delete columns are intentionally NOT included here for brevity, but
 *    in production this entity would carry `deleted_at` and `deleted_by`
 *    columns. Hard-deleting a Mission would break the audit trail.
 */
@Entity('missions')
export class Mission {
  /**
   * Globally unique identifier (UUID v4).
   * Generated upstream by Project Management or Flight Operations when the
   * mission is first scheduled.
   */
  @PrimaryColumn('uuid')
  id: string;

  /** Reference to the parent Project. In production this would also be a UUID. */
  @Column()
  projectId: string;

  /** Latitude of the flight target (decimal degrees). */
  @Column('real')
  latitude: number;

  /** Longitude of the flight target (decimal degrees). */
  @Column('real')
  longitude: number;

  /** UUID of the pilot user assigned to this mission. */
  @Column()
  pilotId: string;

  /**
   * Current state in the mission lifecycle.
   * Transitions are validated by MissionsService — never write to this column
   * directly from outside the service.
   */
  @Column({
    type: 'simple-enum',
    enum: MissionStatus,
    default: MissionStatus.SCHEDULED,
  })
  status: MissionStatus;

  /** When the mission row was first inserted. Managed automatically by TypeORM. */
  @CreateDateColumn()
  createdAt: Date;

  /** Last update timestamp. Managed automatically by TypeORM. */
  @UpdateDateColumn()
  updatedAt: Date;

  /**
   * When the mission was completed (status transitioned to COMPLETED).
   * Null until completion. We store this separately from `updatedAt` because
   * `updatedAt` changes on any column update — and Finance cares specifically
   * about the completion moment for billing windows.
   */
  @Column({ type: 'datetime', nullable: true })
  completedAt: Date | null;
}
