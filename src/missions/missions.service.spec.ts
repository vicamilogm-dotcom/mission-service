import { Test, TestingModule } from '@nestjs/testing';
import { getDataSourceToken, getRepositoryToken } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { NotFoundException, ConflictException } from '@nestjs/common';

import { MissionsService } from './missions.service';
import { Mission } from './entities/mission.entity';
import { AuditLog } from './entities/audit-log.entity';
import { OutboxEvent } from './entities/outbox-event.entity';
import { MissionStatus } from '../common/enums/mission-status.enum';
import {
  IMAGE_AUTOMATION,
  IImageAutomation,
} from '../image-automation/image-automation.interface';

/**
 * Unit tests for MissionsService.
 *
 * These tests cover the four behaviors that matter most:
 *
 *   1) Happy path: a mission IN_FLIGHT can be completed; audit + outbox
 *      are written; image automation is triggered.
 *
 *   2) Idempotency: a second call with the same missionId does not
 *      duplicate the audit row and returns alreadyProcessed=true.
 *
 *   3) State machine: a mission in SCHEDULED state cannot be completed
 *      and the service throws ConflictException (409).
 *
 *   4) Not found: an unknown missionId throws NotFoundException (404).
 *
 * We use plain in-memory mocks (no NestJS testing module with real DI)
 * because the service has no framework-specific magic — it is pure
 * orchestration over its injected dependencies. This keeps the tests
 * fast and easy to read.
 */
describe('MissionsService', () => {
  let service: MissionsService;
  let missionRepo: jest.Mocked<Repository<Mission>>;
  let auditRepo: jest.Mocked<Repository<AuditLog>>;
  let outboxRepo: jest.Mocked<Repository<OutboxEvent>>;
  let imageAutomation: jest.Mocked<IImageAutomation>;
  let dataSource: jest.Mocked<DataSource>;

  // --- Helpers ----------------------------------------------------------

  const MISSION_ID = '11111111-1111-1111-1111-111111111111';
  const ACTOR_ID = '99999999-9999-9999-9999-999999999999';
  const COMPLETED_AT = '2026-01-01T10:00:00.000Z';

  const makeMission = (status: MissionStatus): Mission =>
    ({
      id: MISSION_ID,
      projectId: '22222222-2222-2222-2222-222222222222',
      pilotId: '33333333-3333-3333-3333-333333333333',
      latitude: 26.1224,
      longitude: -80.1373,
      status,
      createdAt: new Date(),
      updatedAt: new Date(),
      completedAt: null,
    }) as Mission;

  /**
   * Build a DataSource mock whose `transaction()` simply invokes the callback
   * with an EntityManager-like object that delegates `getRepository()` to
   * the appropriate mock repo. This lets us test transactional code without
   * a real database.
   */
  const makeDataSourceMock = (): jest.Mocked<DataSource> => {
    const txEntityManager = {
      getRepository: (entity: any) => {
        if (entity === Mission) return missionRepo;
        if (entity === AuditLog) return auditRepo;
        if (entity === OutboxEvent) return outboxRepo;
        throw new Error(`Unexpected entity in transaction: ${entity?.name}`);
      },
    };
    return {
      transaction: jest.fn(async (cb: any) => cb(txEntityManager)),
      getRepository: (entity: any) => {
        if (entity === OutboxEvent) return outboxRepo;
        return undefined;
      },
    } as any;
  };

  beforeEach(async () => {
    missionRepo = {
      findOne: jest.fn(),
      save: jest.fn((m: any) => Promise.resolve(m)),
      create: jest.fn((m: any) => m),
    } as any;

    auditRepo = {
      findOne: jest.fn(),
      save: jest.fn((a: any) => Promise.resolve({ ...a, id: 42 })),
      create: jest.fn((a: any) => a),
    } as any;

    outboxRepo = {
      findOne: jest.fn(),
      save: jest.fn((o: any) => Promise.resolve(o)),
      create: jest.fn((o: any) => o),
    } as any;

    imageAutomation = {
      triggerIngestion: jest.fn().mockResolvedValue(undefined),
    };

    dataSource = makeDataSourceMock();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        MissionsService,
        { provide: getDataSourceToken(), useValue: dataSource },
        { provide: getRepositoryToken(Mission), useValue: missionRepo },
        { provide: getRepositoryToken(AuditLog), useValue: auditRepo },
        { provide: IMAGE_AUTOMATION, useValue: imageAutomation },
      ],
    }).compile();

    service = module.get<MissionsService>(MissionsService);
  });

  // --- Test cases -------------------------------------------------------

  describe('happy path', () => {
    it('transitions IN_FLIGHT -> COMPLETED, writes audit and outbox, triggers image automation', async () => {
      missionRepo.findOne.mockResolvedValue(makeMission(MissionStatus.IN_FLIGHT));

      const result = await service.completeMission({
        missionId: MISSION_ID,
        actorId: ACTOR_ID,
        completedAt: COMPLETED_AT,
      });

      // 1. Mission was saved with COMPLETED status.
      expect(missionRepo.save).toHaveBeenCalledWith(
        expect.objectContaining({ status: MissionStatus.COMPLETED }),
      );

      // 2. An audit row was created with the right fields.
      expect(auditRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'Mission',
          entityId: MISSION_ID,
          action: 'MISSION_COMPLETED',
          fromStatus: MissionStatus.IN_FLIGHT,
          toStatus: MissionStatus.COMPLETED,
          actorId: ACTOR_ID,
        }),
      );

      // 3. An outbox row was created.
      expect(outboxRepo.create).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'MissionCompleted',
          schemaVersion: 1,
          dispatched: false,
        }),
      );

      // 4. Image automation was triggered.
      expect(imageAutomation.triggerIngestion).toHaveBeenCalledWith(
        expect.objectContaining({ missionId: MISSION_ID }),
      );

      // 5. Response shape is correct.
      expect(result.alreadyProcessed).toBe(false);
      expect(result.status).toBe(MissionStatus.COMPLETED);
      expect(result.missionId).toBe(MISSION_ID);
    });
  });

  describe('idempotency', () => {
    it('returns alreadyProcessed=true and does not duplicate writes on replay', async () => {
      // The mission is already COMPLETED.
      const completed = makeMission(MissionStatus.COMPLETED);
      completed.completedAt = new Date(COMPLETED_AT);
      missionRepo.findOne.mockResolvedValue(completed);
      auditRepo.findOne.mockResolvedValue({
        id: 42,
        entityType: 'Mission',
        entityId: MISSION_ID,
        action: 'MISSION_COMPLETED',
      } as AuditLog);
      outboxRepo.findOne.mockResolvedValue({
        id: 'event-uuid',
      } as OutboxEvent);

      const result = await service.completeMission({
        missionId: MISSION_ID,
        actorId: ACTOR_ID,
        completedAt: COMPLETED_AT,
      });

      // No new writes were performed.
      expect(missionRepo.save).not.toHaveBeenCalled();
      expect(auditRepo.create).not.toHaveBeenCalled();
      expect(outboxRepo.create).not.toHaveBeenCalled();
      expect(imageAutomation.triggerIngestion).not.toHaveBeenCalled();

      // Response signals idempotent replay.
      expect(result.alreadyProcessed).toBe(true);
      expect(result.auditLogId).toBe(42);
    });
  });

  describe('state machine validation', () => {
    it.each([
      MissionStatus.SCHEDULED,
      MissionStatus.BRIEFED,
      MissionStatus.REJECTED,
      MissionStatus.CANCELLED,
    ])(
      'throws ConflictException (409) when the mission is in %s',
      async (status) => {
        missionRepo.findOne.mockResolvedValue(makeMission(status));

        await expect(
          service.completeMission({
            missionId: MISSION_ID,
            actorId: ACTOR_ID,
            completedAt: COMPLETED_AT,
          }),
        ).rejects.toBeInstanceOf(ConflictException);

        // No side effects on a rejected transition.
        expect(missionRepo.save).not.toHaveBeenCalled();
        expect(auditRepo.create).not.toHaveBeenCalled();
        expect(outboxRepo.create).not.toHaveBeenCalled();
        expect(imageAutomation.triggerIngestion).not.toHaveBeenCalled();
      },
    );
  });

  describe('not found', () => {
    it('throws NotFoundException (404) when the mission does not exist', async () => {
      missionRepo.findOne.mockResolvedValue(null);

      await expect(
        service.completeMission({
          missionId: MISSION_ID,
          actorId: ACTOR_ID,
          completedAt: COMPLETED_AT,
        }),
      ).rejects.toBeInstanceOf(NotFoundException);
    });
  });
});
