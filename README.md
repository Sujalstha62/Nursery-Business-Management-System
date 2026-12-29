# The Evergreen Nursery

Phase 1 provides the secure application and database foundation. Phase 2 adds the product catalogue and branch inventory foundation. Phase 3 adds supplier purchasing, receipt, and payable workflows; sales, general accounting, payroll, and reports remain future phases.

## Foundation included

- Next.js App Router, React, TypeScript and Tailwind
- Supabase Auth sessions validated server-side
- Active employee/business membership and configurable role permissions
- Tenant- and branch-scoped server helpers
- PostgreSQL composite tenant foreign keys and Supabase RLS
- Serialized one-time owner onboarding with persistent database enforcement
- Supabase Auth/profile referential integrity
- Transaction-compatible audit writer
- NPR, English (Nepal), and Asia/Kathmandu defaults
- Static PWA shell and account/business-scoped IndexedDB foundation

This is a foundation, not a claim of production readiness. No live PostgreSQL/Supabase integration database is configured in this workspace.

## Phase 2: Product Catalogue and Inventory

- Universal, business-configurable product categories and parent products with stockable variants
- Category-scoped, persisted product/variant attributes with text, number, yes/no, and configured-option values
- Stable generated SKUs with business-scoped, case-insensitive database uniqueness
- Whole-unit inventory quantities, branch-specific low-stock thresholds, decimal weighted-average costing, and immutable movement/cost ledgers
- Append-only selling-price history with actor, effective time, previous/new prices, and an optional reason; this remains separate from purchase-cost history
- Approval-based stock adjustments, stale-aware stocktakes, and growing-branch production entries
- Tenant- and branch-scoped warehouse, movement, low-stock, catalogue, and workflow screens
- Product image uploads to the tenant-folder-scoped public `product-images` Supabase Storage bucket (JPEG/PNG/WebP, maximum 5 MB)

The Phase 2 migrations seed the initial categories and permission keys for existing businesses, and provision those defaults for subsequently created businesses. Whole-unit quantities are enforced in PostgreSQL integer columns and server-side validation; fractional stock counts are not supported. The migration stops with an explicit error if existing quantity data contains fractions or exceeds the integer range, so reconcile those values before retrying rather than allowing implicit rounding.

The existing owner role receives the new permissions; other roles remain configurable through the existing permission system. Financial editing uses `products.price.change` and `products.cost.change`, separate from `products.edit`; viewing prices and costs remains separately permission-gated. Selling-price history is append-only and transactionally written with each price update and audit event. Future sale records should snapshot the exact applied price rather than rely on the then-current catalogue price.

Uncosted production is not assigned a zero value. To keep the costed stock quantity integral when known-cost and uncosted stock are mixed, outgoing quantities draw down uncosted units first; recorded-cost units remain valued at their weighted-average cost until those uncosted units are depleted.

New inventory tables are not granted direct browser-table access: mutations and reads go through authenticated server actions/queries, with tenant filters, permission checks, branch checks, and transaction-aware audits.

Stock adjustment evidence currently accepts a URL; evidence file uploads are not included. Internal production is posted by a user with `inventory.production.create`; there is no separate production approval permission in this phase. Sales, returns, transfers, FIFO, external notifications, and offline synchronization remain future work.

## Phase 3: Purchasing and Supplier Management

- Business-wide supplier profiles, duplicate-name prevention, inactive supplier safeguards, and branch-scoped purchase history.
- Purchase workflow: draft → submitted → approved → physically received, with rejection and an audited receipt-correction path. Approval alone never changes inventory or payable balances.
- Full receipt is supported; partial receipt is deliberately deferred. A full receipt, `PURCHASE_RECEIPT` inventory movements, weighted-average cost updates, payable record, receipt lines, and audit entries are committed in one tenant transaction and guarded against repeat posting.
- Invoice discount and additional charges are allocated across lines by gross line value using largest-remainder rounding at NPR 0.0001 precision; allocation ties are resolved by purchase-line order. When all merchandise lines are free, charges are divided evenly by line. Allocated line landed totals reconcile exactly to the bill total. The inventory movement unit cost is the allocated line landed total divided by quantity, rounded half-up to four decimals to match the inventory cost ledger.
- Supplier payments are separate immutable records with full or partial bill allocations. Multiple payments and allocations across multiple bills in the same branch are supported by the service; the screen records payment against one bill at a time. Payment reversals append a reasoned record and restore the allocated payable without deleting payment history.
- Supplier dues are calculated from immutable receipt-time payables and active payment allocations, not mutable balance totals. Branch filtering respects assigned access; owners can view their consolidated business.
- Attachment/reference is currently a text reference only; file upload is not included. Draft purchase editing and partial receipt are deferred. Corrections reverse full received quantities and are blocked if active payment allocations remain or on-hand stock cannot be reversed.

## Environment setup

Copy `.env.example` to `.env.local` and replace placeholders with values from your Supabase project.

| Variable | Use | Exposure |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL | Browser and server |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Publishable Supabase key | Browser and server |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-only Auth Admin API for initial owner creation | Server only |
| `OWNER_SETUP_TOKEN` | One-time owner bootstrap secret | Server only |
| `DATABASE_URL` | Prisma application connection (prefer Supabase pooler) | Server only |
| `DIRECT_URL` | Direct PostgreSQL connection for migrations | Server only |
| `TEST_DATABASE_URL` | Optional isolated PostgreSQL integration-test database | Test process only |
| `RUN_DATABASE_INTEGRATION_TESTS` | Explicit integration-test opt-in (`0` or `1`) | Test process only |
| `NODE_ENV` | Set by Next.js (`development`, `production`, or `test`) | Runtime-managed |

Never prefix server secrets with `NEXT_PUBLIC_`, commit `.env.local`, or send the service-role key/setup token to a browser. Generate a high-entropy setup token, for example:

```powershell
[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(48))
```

If a setup token was committed or shared, treat it as compromised and generate a new token locally. Never reuse an exposed token.

`x-real-ip` is used as the owner-bootstrap rate-limit key. Configure the trusted reverse proxy to overwrite/strip forwarded IP headers; do not trust client-supplied forwarding headers directly at the edge.

## Database migrations

Use a Supabase PostgreSQL database with its standard `auth` schema and `anon` / `authenticated` roles. Disable public user sign-ups in Supabase Auth settings. Employees should be provisioned only through future authenticated server-side workflows; an Auth user without an active employee profile is denied access. Install dependencies and apply migrations:

```powershell
npm install
npx prisma generate
npm run db:validate
npm run db:migrate
```

Migrations are append-only:

- `prisma/migrations/20261228000000_foundation`
- `prisma/migrations/20261229000000_security_remediation`
- `prisma/migrations/20261229000001_final_hardening`
- `prisma/migrations/20261229000002_catalogue_inventory`
- `prisma/migrations/20261229000003_phase2_remediation`
- `prisma/migrations/20261229000004_purchasing`

The final migration checks for existing orphan profiles or multiple owners before adding integrity constraints; it raises an error without deleting records if reconciliation is required. Do not edit migrations already applied to an environment. Back up the database before upgrades and resolve any migration precondition errors explicitly.

The catalogue/inventory migration adds tenant-composite product, variant, balance, movement, adjustment, stocktake, production, and cost-history relationships. It also seeds category and permission defaults and configures Supabase Storage for product images. Ensure the standard Supabase `storage` schema and Storage service are enabled before applying it.

The Phase 3 migration adds tenant-composite supplier, purchase, receipt, payable, payment, allocation, reversal, and correction records; immutable-history guards; branch-aware read policies; and granular purchasing permissions for existing and newly created businesses. The migration is append-only. Apply it only to the intended development/test or deployment database after backing it up; do not point validation or tests at production. Partial receipts are not supported by this schema or application.

`DATABASE_URL` and `DIRECT_URL` are server-side credentials. Prisma uses the privileged connection configured there; Prisma queries do **not** automatically receive Supabase RLS protection. Application queries must use authenticated server context and tenant-scoped helpers. RLS is an additional boundary for Supabase client access, not a substitute for server-side Prisma filtering.

## One-time owner onboarding

After migrations are applied, set `OWNER_SETUP_TOKEN` and send a single POST request to `/api/setup-owner`:

```powershell
$body = @{
  setupToken = "<OWNER_SETUP_TOKEN>"
  email = "owner@example.com"
  password = "<password-at-least-12-characters>"
  firstName = "Owner"
  lastName = "Account"
} | ConvertTo-Json

Invoke-RestMethod `
  -Uri "http://localhost:3000/api/setup-owner" `
  -Method Post `
  -ContentType "application/json" `
  -Body $body
```

The server validates input and the one-time token, applies a database-backed per-IP attempt limit, and takes a PostgreSQL transaction-level advisory lock before checking setup state. It creates the Supabase Auth identity, employee profile, owner role, and initial branch assignments in a transaction. The database owner-setup row and owner-role trigger enforce a single permanent owner even if requests race or bypass the HTTP route. Failed DB creation triggers an Auth-user cleanup attempt; cleanup failure is logged without exposing credentials and returns a support-required error. The database prevents direct profile deletion; use account deactivation for routine offboarding. Auth deletion cascades to the profile when no retained audit/owner references prevent deletion.

Remove or rotate `OWNER_SETUP_TOKEN` immediately after setup. Subsequent requests are rejected after the persistent owner setup record is created. Do not create owners using browser-provided business/user IDs or service-role calls from client code.

## Tenant and branch access model

Every request must derive identity with Supabase `getUser()` and load an active `user_profiles` record. A missing/inactive profile or inactive business is denied. Tenant/business IDs are derived from that profile; client-provided IDs are never proof of membership.

- Owners are granted all **active** branches in their business dynamically, including branches added after onboarding.
- Managers and employees receive only their currently active, explicitly assigned branch IDs.
- Branch-specific operations must call `requireAuthContext(branchId)` or `requireBranch(context, branchId)` before database access.
- Use `tenantScope`, `tenantWhere`, `branchTenantWhere`, `findAccessibleBranches`, and `withTenantTransaction` from `src/lib/tenant-db.ts` for tenant-scoped query construction.
- Composite foreign keys reject cross-business role, permission, profile, branch, assignment, audit and setting relationships.
- RLS checks active membership and branch access; owners can access active branches and other users remain assignment-scoped.
- Inactive branches are excluded from server context and database branch RLS access even when old assignments remain.

For new route handlers and server actions, derive context once with `requireAuthContext()`, enforce permissions with `requirePermission()`, and apply tenant/branch scope in every Prisma query and mutation. Never accept `userId` or `businessId` from request payloads as authority.

## Audit logging

Use `writeAuditLog(context, input, tx)` when an audit record belongs to an existing Prisma transaction, or `withAuditedTenantTransaction(context, callback)` to provide a transaction-bound audit writer. The actor/business are taken from the authenticated context, branch scope is checked, and timestamps are generated by PostgreSQL. RLS and database grants prevent ordinary Supabase roles from changing/deleting audit history. Do not create audit events without a real business operation.

Inventory balance changes, movement creation, cost history, and their audit entries share a database transaction. Movement and cost-history records are append-only; corrections are represented by additional movements. Unrecorded production adds physical quantity without assigning a zero cost or changing the previous weighted-average cost.

## Offline limits

The service worker only caches the explicitly approved public `/manifest.webmanifest` resource, only when the response is successful and not marked `private` or `no-store`. It does not cache HTML, authenticated pages, API/auth responses, arbitrary images, or user-specific data. Offline fallback is limited to that approved static manifest.

IndexedDB database names are versioned and scoped to account plus business. Logout clears app auth cookies, matching Supabase local-storage entries, app IndexedDB databases, and `evergreen-*` caches where supported. This is a safe foundation only; there is no offline transaction queue, sync engine, or offline business workflow.

## Local development

Use Node.js 22.18 or newer and npm. (The available Node.js 22.17.1 also passed the project build/tests but emitted engine warnings for transitive tooling dependencies.)

```powershell
npm run dev
```

Open `http://localhost:3000/login`.

## Tests and validation

Unit tests use isolated mocks and execute service-worker logic in a VM:

```powershell
npm test
npm run lint
npm run build
```

PostgreSQL integration tests are separate and are skipped unless both `TEST_DATABASE_URL` and `RUN_DATABASE_INTEGRATION_TESTS=1` are set:

```powershell
$env:TEST_DATABASE_URL = "postgresql://<test-user>:<password>@<test-host>:5432/<isolated-test-db>"
$env:RUN_DATABASE_INTEGRATION_TESTS = "1"
npm run test:integration
```

The integration target must be a disposable, isolated Supabase PostgreSQL database with all migrations already applied and permission to create/delete test Auth users and records. Tests use unique fixtures and clean them up. Never point it at development or production data. The repository cannot claim PostgreSQL constraints/RLS passed unless these tests actually run against that database.
