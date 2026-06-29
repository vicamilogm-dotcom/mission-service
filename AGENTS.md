# AI Agent Instructions for Mission Service

## Purpose
This repository is a small NestJS backend service for the `POST /mission-completed` endpoint.
AI agents should treat it as a single-purpose service with clear domain boundaries, not a large monolith.

## Key project facts
- Framework: NestJS 10, TypeScript.
- Database: TypeORM with SQLite in dev (`synchronize: true`).
- Entry point: `src/main.ts` and `src/app.module.ts`.
- Core feature: `src/missions/missions.service.ts` orchestrates the mission completion workflow.

## What matters most
- `MissionsController` is intentionally thin. Business logic belongs in `MissionsService`.
- The service implements four required steps: validate, audit, outbox event, image automation trigger.
- Steps 1-3 are atomic and use the Outbox pattern. Do not change that contract lightly.
- `MissionStatus` transitions are defined in `MissionsService.ALLOWED_PREVIOUS_STATES`.
- Idempotency is explicit: repeated calls for an already completed mission return a replay response.
- External triggers (Image Automation) must happen after the transaction commits.

## Common dev commands
- `npm install`
- `npm run start:dev`
- `npm run start:prod`
- `npm run build`
- `npm test`

## Important files
- `README.md` — implementation summary, architecture rationale, and endpoint contract.
- `src/app.module.ts` — dev database wiring and feature module composition.
- `src/missions/missions.service.ts` — core domain logic and lifecycle rules.
- `src/missions/missions.controller.ts` — HTTP boundary for mission completion.
- `src/missions/entities/mission.entity.ts` — mission state and schema.
- `src/missions/entities/audit-log.entity.ts` — immutable audit trail.
- `src/missions/entities/outbox-event.entity.ts` — outbox event persistence.
- `src/events/outbox-publisher.service.ts` — background publisher for the outbox.
- `src/image-automation/mock-image-automation.service.ts` — dev implementation of the image automation contract.

## Editing guidance
- Prefer preserving the existing architecture: thin controller, fat service, interface-based dependency injection.
- If wiring production services, only modify module composition in `src/app.module.ts`, `src/events/events.module.ts`, or `src/image-automation/image-automation.module.ts`.
- Keep `synchronize: true` as a dev-only setting in this repo; production should use migrations.
- Keep the seeded mission in `AppModule.onApplicationBootstrap()` idempotent.

## When unsure
- Refer to `README.md` for the assessment’s intended workflow and the intended meaning of HTTP response codes.
- When changing mission transitions, update `MissionsService.ALLOWED_PREVIOUS_STATES` and add regression tests.
- If adding new external dependencies or services, keep them behind an interface token (`IImageAutomation`, event bus token) rather than scattering concrete clients.
