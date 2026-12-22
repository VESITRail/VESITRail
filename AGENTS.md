<!-- VITEST-DOCS-START -->

[Vitest Docs Index]|root: ./docs/llms/vitest/llms.txt|Consult before writing, modifying, or debugging any _.test.ts unit test files in tests/unit/, mock configurations (vi._), fake timers, or assertion matchers. Unit tests must remain pure logic and never touch Prisma, Postgres, or Better Auth.

## Unit Testing Rules & Workflow

- **Location & Folder Structure**:
  All unit tests reside in `tests/unit/` using simple, flat group folders (e.g., `tests/unit/onboarding/`, `tests/unit/admin/`, `tests/unit/notifications/`, `tests/unit/pwa/`, or root `tests/unit/` for standalone utilities). Do NOT create deeply nested mirror paths like `tests/unit/src/lib/validations/...`.
- **Existing File Modification Rule**:
  Whenever modifying an existing file that has a corresponding unit test in `tests/unit/`, you MUST update its unit test to reflect the code changes and verify that all tests pass (`pnpm run test:unit`). Never leave existing tests broken or out-of-sync.
- **Test-Driven Development (MANDATORY)**:
  This project follows TDD. For every new feature, behaviour change, or bug fix:
  1. Write or update the unit tests in `tests/unit/` FIRST, describing the expected behaviour.
  2. Run `pnpm run test:unit` and confirm the new tests fail for the expected reason (not because of a typo or broken import).
  3. Implement the minimal code needed to make them pass, then refactor while keeping tests green.
  4. Bug fixes MUST start with a regression test that reproduces the bug before the code is changed.
- **Maximize Unit Test Coverage**:
  Write as many meaningful unit tests as possible wherever logic is pure. Unit tests are REQUIRED (not optional) for any validation, utility, helper, algorithm, calculation, parser, formatter, transformer, mapper, sorter, filter, or monad — whether it lives in a new file or is added to an existing server action, route handler, hook, or component.
- **Extract Pure Logic for Testability**:
  Never embed non-trivial pure logic inline inside server actions, route handlers, hooks, or components. Extract it into `src/lib/` (or a dedicated module), export it, and unit-test it. Never duplicate logic across files — reuse the shared, tested helper. Calls between functions in the same module cannot be mocked from outside, so separate logic that needs to be tested independently into its own module.
- **Test File Conventions**:
  Create tests under `tests/unit/<group>/<feature>.test.ts` following the exact conventions of existing tests:
  1. Explicit imports from `"vitest"` (`import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"`). Use `vi` APIs only — never Jest APIs (`jest.fn`, `jest.mock`).
  2. Always use `@/...` path aliases for imports (e.g., `@/lib/utils`, `@/lib/validations/...`).
  3. Keep test files clean with NO comments.
  4. Pure logic only: NEVER touch Prisma, Postgres, Better Auth, or real network I/O.
  5. Group tests per function with `describe` (max 1–2 levels of nesting). Keep each `it` focused on one behaviour with a short name that reads like a specification (e.g., `"returns null for an empty string"`).
  6. Use `it.each` for tables of inputs/outputs instead of copy-pasted tests.
  7. Assert on observable behaviour (return values, thrown errors, resulting state), never on implementation details. Assertions must check meaningful values, not just `toBeDefined()`.
- **Mocking Browser, Time & External APIs**:
  Logic that depends on `localStorage`, `fetch`, `navigator`, `crypto`, timers, or the current date is still unit-testable and MUST NOT be skipped:
  1. Use `vi.stubGlobal(...)` for globals. The unit project enables `unstubGlobals: true` in `vitest.config.ts`, so stubs are restored automatically after each test.
  2. Use `vi.useFakeTimers()` + `vi.setSystemTime(...)` for dates/timers and ALWAYS restore with `vi.useRealTimers()` in `afterEach` (fake timers are NOT restored by config).
  3. Use `vi.mock(import("@/..."), ...)` (the `import()` form, so TypeScript validates the path) for module dependencies; use the async `importOriginal` argument for partial mocks.
  4. Mock only the dependencies of the unit under test — never the unit itself. The unit project enables `restoreMocks: true`, so mocks and spies are restored before each test; set mock return values inside each test or in `beforeEach`, never at module level.
- **Mandatory Edge Cases**:
  Beyond happy paths, always cover: empty strings, `null`/`undefined`, whitespace trimming, boundary values, invalid formats/schemas, and error paths. Where relevant also cover month-end and leap-year dates, IST (`Asia/Kolkata`) time zone handling, zero-padding of serial/certificate numbers, pagination with zero results, and sorting order.
- **Coverage Enforcement**:
  Every newly unit-tested module MUST be added to `coverage.include` in `vitest.config.ts` so the 80% per-file threshold applies to it. Verify with `pnpm run test:unit:coverage`.
- **Verification**:
  Always run tests with `vitest run` (never watch mode). Verify changes by running `pnpm run test:unit`, `pnpm run typecheck`, and `pnpm run format:check`.

<!-- VITEST-DOCS-END -->

<!-- INTEGRATION-TESTING-START -->

## Integration Testing Rules & Workflow

- **Location**: All integration tests reside in `tests/integration/` using flat files (e.g., `tests/integration/auth-guard.test.ts`).
- **Database**: Integration tests run against a real PostgreSQL test database (`vesitrail_test`).
- **Authentication**: Uses Better Auth's official `testUtils` plugin configured in `tests/integration/test-auth.ts`. Authenticate via `authenticateAs(userId)` and clear with `unauthenticate()`.
- **Test Isolation**: Each test file cleans tables in `beforeAll` and `afterAll`. Reference seed data is seeded via `seedReferenceData(prisma)`.
- **Order Independence (MANDATORY)**: The integration project runs with `sequence.shuffle` enabled, so tests and files execute in a random order on every run. Every `it` must create the state it needs (fresh users in `beforeEach`, or factories such as `createTestApplication` and `createTestBooklet` from `tests/integration/helpers.ts`) and must never rely on another test having run first. Any reference rows a test creates or deactivates (stations, periods, classes) must be removed or restored in a `finally` block. To reproduce a shuffled failure, rerun with the seed Vitest prints: `pnpm exec vitest run --project integration --sequence.seed=<seed>`.
- **Mocking**: External third-party networks (R2/S3, Firebase FCM, SMTP) are mocked in `tests/integration/setup.ts`. Prisma and Better Auth database interactions are 100% REAL.
- **Existing Flow Modification Rule**:
  Whenever modifying an API route (`src/app/api/`), server action (`src/actions/`), auth flow, or database lifecycle with a corresponding integration test in `tests/integration/`, you MUST update the integration test to reflect the behavioral change and verify that tests pass (`pnpm run test:integration`). Never leave integration tests broken or out-of-sync.
- **New Feature / Flow Creation Rule**:
  Whenever creating a new API endpoint, server action, or multi-step database workflow, assess if an integration test is required. If yes, create or update a test under `tests/integration/<feature>.test.ts` using real PostgreSQL DB operations and Better Auth `authenticateAs()`.
- **Commands**:
  - `pnpm run test:unit` (Unit tests only)
  - `pnpm run test:integration` (Integration tests only)
  - `pnpm run test` (All tests: unit and integration)
- **CI**: Level 1 (`prettier`, `eslint`, `typecheck`, `unit-tests`) must pass before Level 2 (`verify-build` and `integration-tests` in parallel).

<!-- INTEGRATION-TESTING-END -->

<!-- BETTER-AUTH-DOCS-START -->

[Better Auth Docs Index]|root: ./docs/llms/better-auth/llms.txt|Consult before writing, modifying, or debugging any authentication logic, server session validation, Google OAuth flows, or Better Auth client/server configurations. Server session checks must always use auth.api.getSession with incoming headers, and @ves.ac.in domain restriction must be preserved.
<!-- BETTER-AUTH-DOCS-END -->

<!-- USER-DOCS-SYNC-START -->

## User Documentation Synchronization Rules

Whenever modifying, adding, or refactoring features in the codebase:

- **Student Guide Synchronization**: Whenever any changes affecting student-facing features, onboarding flows, concession applications, renewals, address change workflows, table columns/filters, profile settings, or status lifecycles are made, you MUST update `docs/STUDENT_USER_GUIDE.md` to maintain 100% accuracy with the codebase.
- **Admin Guide Synchronization**: Whenever any changes affecting admin-facing features, booklet management, concession review, approval/issuance workflows, anchor calibration, overlay PDF generation, or student management are made, you MUST update `docs/ADMIN_USER_GUIDE.md` to reflect those changes accurately.
- **Zero Speculation / 100% Codebase Accuracy**: Documentation must never contain speculative placeholders or assumed labels (e.g., "to be confirmed against the live app"). All steps, button labels, modal titles, routes, and status meanings must precisely match the implementation in the codebase.

### Guide Dates, Versions, and Change Logs

- **Scope**. Apply these rules to every content edit to `docs/STUDENT_USER_GUIDE.md` or `docs/ADMIN_USER_GUIDE.md`, including documentation-only corrections. Update each affected guide independently using its own change log and version sequence.
- **Version format and change log order**. Use three-part `vMAJOR.MINOR.PATCH` versions (for example, `v1.7.0`) in both the header and the `Document Change Log`. Keep change log rows in descending numeric version order, with the most recent revision first. When editing a guide that still uses two-part versions, normalize them by adding `.0` (for example, `v1.7` becomes `v1.7.0`) and reorder the existing rows without changing their historical dates or summaries.
- **New revision**. By default, use the first data row in the guide's `Document Change Log` to determine the next version. Increment the minor number and reset the patch number to zero, for example `v1.7.0` to `v1.8.0`, unless the user specifies a different version or bump. Prepend one row per guide for the requested set of edits, even when multiple revisions share the same month. Summarize the actual changes and preserve earlier entries.
- **Amending a revision**. If the user asks to fold edits into an existing revision, keep that version and update its existing row to summarize the combined changes. Use the first data row if the user asks to keep the current version. If the user specifically asks to amend an older entry, retain its historical date and keep the header aligned with the latest entry.
- **Dates and header**. For a new revision or an amendment to the latest revision, use the month and year of the edit, for example `December 2026`, in both the change log row and `Last Updated` header. Set `Document Version` to the latest change log version. If the task only repairs a metadata mismatch, use the established version and date from the latest valid entry without creating a revision or changing its date. Flag any conflict that the existing history cannot resolve without guessing.
- **Final check**. Verify that versions use the three-part format, are unique and in descending numeric version order, that the first data row's version and date match both header fields, and that its summary covers the edits recorded for that revision. If the user specifies a version or asks to amend an existing entry, follow that instruction and check the header and change log together.

For other guides under `docs/`, refresh their `Last Updated` date after content edits using the existing date format and keep version and date fields in sync with any existing change log.

<!-- USER-DOCS-SYNC-END -->

<!-- GIT-ATTRIBUTION-START -->

## Git Commit & Attribution Rules

- **No AI Co-Authors**: NEVER add AI agents as co-authors or contributors. Do not append `Co-Authored-By:` trailers for any AI agent or tool (e.g., Claude, Copilot, Codex, Cursor, Gemini) to commit messages, and do not add AI attribution lines (e.g., "Generated with ...") to commit messages, pull request descriptions, or issues.
- **Author Identity**: Every commit MUST be authored solely under the developer's own configured git identity (`git config user.name` / `user.email`). Never change or override the author.
- **Human Co-Authors Are Allowed**: If two or more human developers collaborated on a change, adding `Co-Authored-By: Name <email>` trailers for those humans is fine.
- **Conventional Commits**: Commit messages must follow the Conventional Commits format (e.g., `feat(scope): ...`, `fix(scope): ...`, `chore(scope): ...`, `docs(scope): ...`, `test(scope): ...`).

### Commit Messages for Production Bug Fix Branches

The `fix/production-bugs-<number>` branches, such as `fix/production-bugs-16` and `fix/production-bugs-17`, bundle production bug fixes without requesting a semantic-release version bump. Check the current branch before committing. For PR and merge work, use the PR's source branch to identify this policy.

- Use `chore(scope): ...` for production behavior fixes. Use `docs`, `test`, `style`, or `refactor` when that type accurately describes the commit. For example, `chore(sidebar): reset dashboard filters when reselecting home` describes the fix and uses a type that the current release analyzer skips.
- Omit release-triggering types such as `feat`, `fix`, and `perf`, including scoped variants. Keep breaking-change markers (`!` in the header and `BREAKING CHANGE:` or `BREAKING-CHANGE:` in the message) out of these commits. Write rollback commits with a `chore` subject and a plain-language explanation because the analyzer can treat a generated `git revert` message as a patch release.
- Apply the rule to every commit intended for the branch, including amended and cherry-picked commits. Before merging into `main`, review the full messages of the commits the merge will introduce. For a regular merge or rebase merge, review each retained commit and any generated merge commit message for release triggers. For a squash merge, ensure the final commit subject and body follow this rule, including text generated from the PR title or description. Use a `chore` PR title for a batch of production fixes so it can serve as the squash subject.
- `.github/workflows/release.yml` runs on pushes to `main`, and `.releaserc.json` uses the default semantic-release commit analyzer. These messages keep the branch's changes from requesting a release. The workflow still evaluates other unreleased commits on `main` and can publish a release if those commits request one.

<!-- GIT-ATTRIBUTION-END -->

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
