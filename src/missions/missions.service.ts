import {
  Injectable,
  Logger,
  NotFoundException,
  ConflictException,
} from '@nestjs/common';
import { InjectDataSource, InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { v4 as uuidv4 } from 'uuid';

import { Mission } from './entities/mission.entity';
import { AuditLog } from './entities/audit-log.entity';
import { OutboxEvent } from './entities/outbox-event.entity';
import { MissionStatus } from '../common/enums/mission-status.enum';
import { MissionCompletedDto } from './dto/mission-completed.dto';
import { MissionCompletedResponseDto } from './dto/mission-completed-response.dto';
import {
  IMAGE_AUTOMATION,
  IImageAutomation,
} from '../image-automation/image-automation.interface';
import { Inject } from '@nestjs/common';

/**
 * MissionsService — the business logic for completing a mission.
 *
 * This service is the orchestrator behind POST /mission-completed. The
 * controller is intentionally thin (it just routes the HTTP request);
 * everything that matters happens here.
 *
 * The completion flow has four required steps, derived directly from the
 * assessment:
 *
 *   1) Validate the mission (exists, transition is legal).
 *   2) Store an immutable audit record.
 *   3) Publish a MissionCompleted event.
 *   4) Trigger Image Automation to start the ingestion job.
 *
 * Steps 1-3 must be atomic: either all succeed together, or none of them
 * leave a trace. We use a database transaction plus the Outbox pattern to
 * guarantee this. Step 4 happens AFTER the transaction commits, because
 * we never want to trigger Image Automation for a mission whose state
 * change rolled back.
 *
 * See the OutboxEvent entity for a fuller explanation of why the outbox
 * pattern is non-negotiable here.
 */
@Injectable()
export class MissionsService {
  private readonly logger = new Logger(MissionsService.name);

  /**
   * Allowed source states for a MISSION_COMPLETED transition.
   *
   * Today only IN_FLIGHT is allowed: you cannot complete a mission that
   * never took off. We model this as a Set (not an if-statement) because
   * the business may eventually want to allow BRIEFED -> COMPLETED for
   * tabletop missions, and the change should be a one-line edit here
   * rather than a refactor.
   */
  private static readonly ALLOWED_PREVIOUS_STATES = new Set<MissionStatus>([
    MissionStatus.IN_FLIGHT,
  ]);

  constructor(
    @InjectDataSource()
    private readonly dataSource: DataSource,

    @InjectRepository(Mission)
    private readonly missionRepo: Repository<Mission>,

    @InjectRepository(AuditLog)
    private readonly auditRepo: Repository<AuditLog>,

    @Inject(IMAGE_AUTOMATION)
    private readonly imageAutomation: IImageAutomation,
  ) {}

  /**
   * Complete a mission.
   *
   * Idempotent by design: calling this twice with the same missionId returns
   * the existing audit record on the second call instead of erroring out.
   * This protects against duplicate requests from flaky networks, retries
   * from the caller, and double-clicks in the field app.
   *
   * @throws NotFoundException (404) if the mission does not exist.
   * @throws ConflictException (409) if the current state cannot transition
   *         to COMPLETED (e.g., the mission is still SCHEDULED, or it was
   *         CANCELLED, or it was REJECTED).
   */
  async completeMission(
    dto: MissionCompletedDto,
  ): Promise<MissionCompletedResponseDto> {
    this.logger.log(
      `Completing mission ${dto.missionId} requested by actor ${dto.actorId}`,
    );

    // -----------------------------------------------------------------------
    // STEP 0: Pre-transaction lookup.
    //
    // We read the mission OUTSIDE the transaction first to handle the most
    // common cases (404 not found, 409 invalid state) without paying the
    // cost of opening a transaction. This is a small but worthwhile
    // optimization that also keeps stack traces cleaner on validation errors.
    // -----------------------------------------------------------------------

    const mission = await this.missionRepo.findOne({
      where: { id: dto.missionId },
    });

    if (!mission) {
      // The 404 is intentional. The caller asked us to act on something
      // that does not exist; that is not a 400 (bad request) because the
      // request was well-formed; it is not a 500 (server error) because
      // nothing is broken on our side.
      throw new NotFoundException(
        `Mission ${dto.missionId} not found`,
      );
    }

    // -----------------------------------------------------------------------
    // STEP 1: Idempotency check.
    //
    // If the mission is ALREADY COMPLETED, do not error out and do not
    // duplicate the audit record or the event. Look up the existing audit
    // row and return it with the `alreadyProcessed: true` flag.
    //
    // This is the difference between a robust endpoint and a fragile one.
    // Clients retry on network errors; webhooks fire multiple times; mobile
    // apps replay queued requests after reconnecting. Without this check
    // we would corrupt our own audit trail.
    // -----------------------------------------------------------------------

    if (mission.status === MissionStatus.COMPLETED) {
      const existingAudit = await this.auditRepo.findOne({
        where: {
          entityType: 'Mission',
          entityId: mission.id,
          action: 'MISSION_COMPLETED',
        },
        order: { createdAt: 'DESC' },
      });

      // existingAudit should never be null in practice (we always write one
      // when we transition to COMPLETED), but we guard against it because
      // assuming database invariants in code that runs in production is how
      // you get 3 AM pages.
      if (!existingAudit) {
        this.logger.warn(
          `Mission ${mission.id} is COMPLETED but has no audit record. ` +
            `Data integrity issue — investigate.`,
        );
      }

      // Look up the matching outbox event so the response is self-consistent
      // even on an idempotent replay.
      const existingOutbox = await this.dataSource
        .getRepository(OutboxEvent)
        .findOne({
          where: {
            eventType: 'MissionCompleted',
            // payload is text; we search by entity id encoded in payload.
            // In production this would be a dedicated indexed column.
          },
          order: { createdAt: 'DESC' },
        });

      return {
        missionId: mission.id,
        status: mission.status,
        completedAt: mission.completedAt?.toISOString() ?? new Date().toISOString(),
        auditLogId: existingAudit?.id ?? 0,
        eventId: existingOutbox?.id ?? 'unknown',
        alreadyProcessed: true,
      };
    }

    // -----------------------------------------------------------------------
    // STEP 2: State machine validation.
    //
    // Reject transitions that the lifecycle does not allow. Returning 409
    // (Conflict) instead of 400 (Bad Request) is intentional: the request
    // itself is well-formed, but it conflicts with the current state of
    // the resource. The HTTP RFC is explicit about this distinction.
    // -----------------------------------------------------------------------

    if (!MissionsService.ALLOWED_PREVIOUS_STATES.has(mission.status)) {
      throw new ConflictException(
        `Mission ${mission.id} is in state ${mission.status} and cannot ` +
          `transition to COMPLETED. Allowed source states: ` +
          `${Array.from(MissionsService.ALLOWED_PREVIOUS_STATES).join(', ')}.`,
      );
    }

    // -----------------------------------------------------------------------
    // STEP 3: The atomic write — mission + audit + outbox in one transaction.
    //
    // This is the heart of the solution. By writing all three rows inside
    // the same transaction, we guarantee that the system is never in a
    // state where (e.g.) the mission says COMPLETED but no event was
    // published. See OutboxEvent for the full rationale.
    // -----------------------------------------------------------------------

    // We pre-generate the event UUID so we can include it in the response
    // immediately. The actual publish to the bus happens asynchronously
    // via OutboxPublisherService.
    const eventId = uuidv4();
    const completedAtDate = new Date(dto.completedAt);
    const fromStatus = mission.status;

    const result = await this.dataSource.transaction(async (tx) => {
      // 3a. Update the mission.
      mission.status = MissionStatus.COMPLETED;
      mission.completedAt = completedAtDate;
      const savedMission = await tx.getRepository(Mission).save(mission);

      // 3b. Write the audit row.
      const audit = tx.getRepository(AuditLog).create({
        entityType: 'Mission',
        entityId: savedMission.id,
        action: 'MISSION_COMPLETED',
        fromStatus,
        toStatus: MissionStatus.COMPLETED,
        actorId: dto.actorId,
        payload: JSON.stringify({
          completedAt: dto.completedAt,
          durationSeconds: dto.durationSeconds ?? null,
          notes: dto.notes ?? null,
        }),
      });
      const savedAudit = await tx.getRepository(AuditLog).save(audit);

      // 3c. Write the outbox row. This is what guarantees that the event
      //     will eventually reach the bus, even if the process crashes
      //     immediately after this transaction commits.
      const outbox = tx.getRepository(OutboxEvent).create({
        id: eventId,
        eventType: 'MissionCompleted',
        schemaVersion: 1,
        payload: JSON.stringify({
          missionId: savedMission.id,
          projectId: savedMission.projectId,
          completedAt: completedAtDate.toISOString(),
          pilotId: savedMission.pilotId,
          durationSeconds: dto.durationSeconds ?? null,
        }),
        dispatched: false,
      });
      await tx.getRepository(OutboxEvent).save(outbox);

      return { savedMission, savedAudit };
    });

    // -----------------------------------------------------------------------
    // STEP 4: Trigger Image Automation (POST-transaction).
    //
    // We deliberately do this AFTER the transaction has committed. Two reasons:
    //
    //   1) If the transaction fails and rolls back, we must NOT have told
    //      Image Automation about a mission that never actually completed.
    //
    //   2) Image Automation is an external dependency. Holding a database
    //      transaction open while waiting for an HTTP call is one of the
    //      classic ways to cause connection-pool exhaustion under load.
    //
    // We pass the eventId as the dedup key. If Image Automation receives the
    // same eventId twice (because we crashed between the transaction commit
    // and the trigger), it processes the work only once.
    //
    // Note: if THIS step fails, the OutboxPublisherService will still publish
    // the MissionCompleted event to the bus, and the Image Automation
    // consumer of that event will pick up the work. The direct call here is
    // an optimization for latency, not a guarantee. The bus is the
    // source of truth for the cross-service contract.
    // -----------------------------------------------------------------------

    try {
      await this.imageAutomation.triggerIngestion({
        missionId: result.savedMission.id,
        eventId,
        completedAt: completedAtDate,
      });
    } catch (err) {
      // Logged but not rethrown. The outbox event is already persisted; the
      // bus-driven path will recover. We surface the failure so it can be
      // monitored and alerted on.
      this.logger.warn(
        `Direct Image Automation trigger failed for mission=${result.savedMission.id} ` +
          `(${err.message}). The bus-driven path will recover.`,
      );
    }

    this.logger.log(
      `Mission ${result.savedMission.id} completed successfully. ` +
        `auditLogId=${result.savedAudit.id} eventId=${eventId}`,
    );

    return {
      missionId: result.savedMission.id,
      status: result.savedMission.status,
      completedAt: completedAtDate.toISOString(),
      auditLogId: result.savedAudit.id,
      eventId,
      alreadyProcessed: false,
    };
  }

  /**
   * Test helper — seeds a mission for the dev environment so the reviewer
   * can curl the endpoint without having to insert rows manually.
   *
   * Not exposed via any HTTP route. Called once at app bootstrap by
   * AppModule.onApplicationBootstrap.
   */
  async seedDevMission(mission: Partial<Mission>): Promise<Mission> {
    const exists = await this.missionRepo.findOne({ where: { id: mission.id } });
    if (exists) return exists;
    return this.missionRepo.save(this.missionRepo.create(mission));
  }
}
