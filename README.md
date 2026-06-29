# InflightOS — Mission Service

> Assessment Part 5: NestJS implementation of `POST /mission-completed`
> Author: **Victor Camilo Grajales Muñoz** — Tech Lead · Data & AI

This service implements the endpoint described in Part 5 of the InflightOS ERP Platform Lead assessment. It marks a mission as completed and orchestrates the four required side effects: validation, audit, event publication, and Image Automation trigger.

The implementation is the concrete expression of the architecture described in Parts 1–4 of the assessment: events as the spine of the platform, single owner per entity, controlled lifecycle transitions, immutable audit, idempotency by design.

---

## Quick start

```bash
# 1. Install dependencies (Node.js 20+ required)
npm install

# 2. Run in dev mode (auto-creates SQLite DB and seeds a test mission)
npm run start:dev

# 3. In another terminal, hit the endpoint
curl -X POST http://localhost:3000/mission-completed \
  -H "Content-Type: application/json" \
  -d @sample-request.json
```

You should see a `200 OK` response with the audit log ID and event ID, and the application log will show the published `MissionCompleted` event being drained from the outbox.

---

## Run the tests

```bash
npm test
```

Seven unit tests covering the happy path, idempotency, state machine validation, and not-found behavior.

---

## What the endpoint does

`POST /mission-completed` performs the four steps required by the assessment, in order:

1. **Validate the mission.**
   The mission UUID must exist, and its current state must allow a transition to `COMPLETED`. Today the only legal source state is `IN_FLIGHT`; everything else returns `409 Conflict`.

2. **Store an immutable audit record.**
   A row is written to `audit_logs` capturing who completed the mission, when, the previous state, and the request payload. Audit rows are append-only.

3. **Publish the `MissionCompleted` event.**
   The event is written to the `outbox_events` table inside the same database transaction as the mission update and the audit row. A background publisher then drains the outbox and publishes to the message bus.

4. **Trigger Image Automation.**
   The completion is signaled to the Image Automation engine so that ingestion of the captured media can begin immediately.

---

## Design decisions (and why they matter)

### 1. The Outbox pattern

The naive implementation of "update the database, then publish an event" has a classic distributed-systems bug: if the database write succeeds but the publish fails (network blip, bus down, crash between the two), the system ends up inconsistent and there is no automatic way to recover.

This service writes the mission update, the audit row, **and** the pending event to the database in a single transaction. A separate worker (`OutboxPublisherService`) polls the outbox table and publishes events to the bus. Either everything commits together, or nothing does — no partial state is ever visible.

This is the same pattern Stripe, Shopify, and most serious financial platforms use. It is non-negotiable for an ERP that handles billing.

### 2. Idempotency by design

Calling the endpoint twice with the same `missionId` does not produce two audit rows, two events, or two Image Automation triggers. The second call detects that the mission is already `COMPLETED`, returns the existing audit record, and signals the replay with `alreadyProcessed: true`.

This protects against flaky networks, client retries, duplicate webhooks, and double-tapped buttons in the field app.

### 3. Image Automation is triggered after the transaction commits

We never call an external service inside an open transaction. Two reasons: (a) if the transaction rolls back, we must not have told Image Automation about a mission that never happened; (b) holding a database connection open while waiting for HTTP is one of the classic ways to exhaust the connection pool under load.

If the direct trigger fails, the outbox-driven path (Image Automation as a bus consumer) will pick up the work. The direct call is a latency optimization, not a guarantee.

### 4. State machine logic lives in the service, not in the database

The set of legal transitions (`IN_FLIGHT → COMPLETED` and so on) is defined in code, in `MissionsService.ALLOWED_PREVIOUS_STATES`. This puts the rule in version control, makes it reviewable as a code change, and keeps it testable. Encoding lifecycle rules as database triggers is harder to audit and harder to evolve.

### 5. Dependencies are injected via interfaces, not concrete classes

`MissionsService` depends on `IImageAutomation` and the outbox table — not on a specific HTTP client or a specific message bus. In dev we wire up a mock. In production we swap in the real Pub/Sub or HTTP adapter without touching the service.

The same applies to the database: SQLite today (zero setup for the reviewer), PostgreSQL + PostGIS in production (matching the architecture from Part 3). Change one block in `AppModule`, the rest of the code stays untouched.

### 6. Thin controller, fat service

The controller does nothing except route the HTTP request and let NestJS validate the DTO. All business logic lives in the service. This separation means the service is unit-testable without HTTP, and a second transport (gRPC, message consumer, scheduled batch) could be added later without rewriting anything.

---

## HTTP contract

### Request

```http
POST /mission-completed
Content-Type: application/json

{
  "missionId": "11111111-1111-1111-1111-111111111111",
  "actorId":   "99999999-9999-9999-9999-999999999999",
  "completedAt": "2026-01-01T10:00:00.000Z",
  "durationSeconds": 1830,
  "notes": "Clear weather, full coverage achieved"
}
```

`missionId`, `actorId`, and `completedAt` are required. `durationSeconds` and `notes` are optional.

### Responses

| Code | Meaning |
|------|---------|
| `200 OK` | Mission completed successfully, or already completed (idempotent replay). |
| `400 Bad Request` | DTO validation failed (missing fields, wrong types, unknown fields). |
| `404 Not Found` | The `missionId` does not exist. |
| `409 Conflict` | The mission is in a state that cannot transition to `COMPLETED`. |

### Success body

```json
{
  "missionId": "11111111-1111-1111-1111-111111111111",
  "status": "COMPLETED",
  "completedAt": "2026-01-01T10:00:00.000Z",
  "auditLogId": 1,
  "eventId": "f47ac10b-58cc-4372-a567-0e02b2c3d479",
  "alreadyProcessed": false
}
```

`alreadyProcessed: true` indicates an idempotent replay — the mission was already `COMPLETED` from a previous successful call.

---

## Project structure

```
src/
├── main.ts                          Bootstrap, global validation pipe.
├── app.module.ts                    Root composition; database wiring; seed.
├── common/
│   └── enums/
│       └── mission-status.enum.ts   Lifecycle states from Part 4.
├── missions/
│   ├── missions.module.ts
│   ├── missions.controller.ts       Thin HTTP boundary.
│   ├── missions.service.ts          The core orchestration logic.
│   ├── dto/
│   │   ├── mission-completed.dto.ts            Request validation.
│   │   └── mission-completed-response.dto.ts   Response shape.
│   └── entities/
│       ├── mission.entity.ts        Mission table.
│       ├── audit-log.entity.ts      Immutable audit trail.
│       └── outbox-event.entity.ts   Pending events (Outbox pattern).
├── events/
│   ├── events.module.ts
│   ├── event-bus.interface.ts       IEventBus contract + EVENT_BUS token.
│   ├── console-event-bus.service.ts Dev implementation (logs to console).
│   └── outbox-publisher.service.ts  Background worker that drains the outbox.
└── image-automation/
    ├── image-automation.module.ts
    ├── image-automation.interface.ts            IImageAutomation contract.
    └── mock-image-automation.service.ts         Dev implementation.
```

---

## From dev to production

The only files that change when moving to production are `app.module.ts` (database wiring), `events.module.ts` (event bus binding), and `image-automation.module.ts` (image automation binding). The mission domain code does not change at all.

| Concern | Dev (this repo) | Production (target) |
|---------|-----------------|---------------------|
| Database | SQLite, auto-synchronize | PostgreSQL + PostGIS, explicit migrations |
| Event bus | Console logger | GCP Pub/Sub (via `@google-cloud/pubsub`) |
| Image Automation | In-process mock | HTTP client with retry + circuit breaker, OR Cloud Tasks publisher |
| Outbox publisher trigger | `@Cron` every 5 seconds | Postgres `LISTEN/NOTIFY` for low-latency wake-up, or Debezium CDC for very high throughput |

---

## What was deliberately left out (and why)

For an MVP-scoped assessment exercise, the following were out of scope on purpose:

- **Authentication/authorization.** The endpoint trusts the `actorId` in the body. In production this would come from a verified JWT (signed by the identity provider defined in Part 4 as a transversal service) and the `actorId` would be cross-checked.
- **Rate limiting.** Should live at the API Gateway layer (per Part 3), not in this service.
- **Dead-letter queue for the outbox.** A row that fails to publish 20+ times should be moved to a manual-review table. Today it just keeps retrying.
- **Distributed tracing.** OpenTelemetry instrumentation would be added in production for cross-service trace correlation.
- **OpenAPI documentation.** `@nestjs/swagger` would auto-generate it from the DTOs; trivial to add.

These are all known and explicitly deferred — not forgotten.
