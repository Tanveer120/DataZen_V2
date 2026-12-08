`.manage` | | PATCH | `/:id` | Update display name/email | `user.manage` | | POST | `/:id/disable` | Disable + revoke sessions | `user.manage` | | POST | `/:id/enable` | Re-enable | `user.manage` | | POST | `/:id/unlock` | Clear lockout | `user.manage` | | POST | `/:id/reset-password` | Temp password, force change | `user.manage` | | PUT | `/:id/roles` | Replace role set | `user.manage` | | DELETE | `/:id/sessions` | Revoke all sessions | `user.manage` |

#### Roles — `/api/v1/roles`

`GET /`, `POST /`, `GET /:id`, `PATCH /:id`, `PUT /:id/permissions`, `GET /permissions` (catalogue). All `role.manage` except the permission catalogue (`user.manage` or `role.manage`).

#### Data sources — `/api/v1/datasources`



Method

Path

Purpose

Authz



GET

`/`

List registered sources

`report.create`



GET

`/available`

Objects visible to RPTAPP (from `ALL_TAB_PRIVS`/`ALL_OBJECTS`), not yet registered

`datasource.manage`



POST

`/`

Register + introspect

`datasource.manage`



GET

`/:id/columns`

Column metadata

`report.create`



POST

`/:id/reintrospect`

Refresh + diff

`datasource.manage`



POST

`/:id/deactivate`

Deactivate

`datasource.manage`



#### Reports — `/api/v1/reports`



Method

Path

Purpose

Authz



GET

`/`

Library: permitted, published reports; search, category, favorite filters

`report.run` (results scoped)



GET

`/:id`

Report + published version definition (user-facing shape)

report `CAN_RUN`



POST

`/`

Create report (creates v1 DRAFT)

`report.create`



PATCH

`/:id`

Name, description, category

`report.edit.any` or owner



POST

`/:id/archive`

Archive report

`report.archive`



GET

`/:id/permissions`

List grants

`report.permission.manage`



PUT

`/:id/permissions`

Replace grants

`report.permission.manage`



POST

`/:id/favorite` / DELETE

Toggle favorite

`report.run`



#### Report versions — `/api/v1/reports/:id/versions`



Method

Path

Purpose

Authz



GET

`/`

Version list with status

`report.edit.any` or owner



GET

`/:vid`

Full admin definition

same



POST

`/`

New DRAFT (clone of published, or empty)

`report.create`



PUT

`/:vid`

Replace draft definition (columns, filters, params, limits)

draft only



POST

`/:vid/describe`

Describe run for SQL mode (§18.5)

draft only



POST

`/:vid/preview-sql`

Compiled SQL preview with sample binds

draft only



POST

`/:vid/test`

Execute limited test

draft/testing



POST

`/:vid/submit-testing`

DRAFT → TESTING

`report.publish`



POST

`/:vid/publish`

→ PUBLISHED (+ supersede, + revalidate templates)

`report.publish`



POST

`/:vid/archive`

→ ARCHIVED

`report.archive`



DELETE

`/:vid`

Delete draft/testing only

`report.edit.any`



GET

`/:vid/diff/:otherVid`

Structural diff

`report.edit.any`



#### Execution — `/api/v1`



Method

Path

Purpose

Authz



POST

`/reports/:id/execute`

Run (PREVIEW/RUN/PAGE)

report `CAN_RUN`



POST

`/reports/:id/count`

Exact row count

report `CAN_RUN`



POST

`/reports/:id/export`

Streaming XLSX

report `CAN_EXPORT`



POST

`/executions/:execId/cancel`

Cancel

owner of the execution or `execution.view.all`



GET

`/executions`

History (own, or all with `execution.view.all`)

authenticated



GET

`/executions/:execId`

Detail

owner or `execution.view.all`



POST

`/inputs`

Upload large input set

`report.run`



DELETE

`/inputs/:ref`

Discard

owner



GET

`/reports/:id/filter-fields/:fieldKey/values`

Lookup/static values for a picker

report `CAN_RUN`



**Execute request schema (Zod):**
 `export const ExecuteRequestSchema = z.object({   templateId: z.number().int().positive().optional(),   columns: z.array(z.string().max(128)).min(1).max(60),   filterTree: FilterGroupSchema.nullable().optional(),   parameters: z.record(z.string().max(64), ParamValueSchema).default({}),   sort: z.array(z.object({     columnKey: z.string().max(128),     direction: z.enum(['ASC','DESC'])   })).max(5).default([]),   page: z.number().int().min(1).max(10000).default(1),   pageSize: z.number().int().min(1).max(500).default(50),   intent: z.enum(['PREVIEW','RUN']).default('RUN') }); ` 
#### Templates — `/api/v1/templates`

`GET /` (own; `?reportId=`), `POST /`, `GET /:id`, `PUT /:id`, `DELETE /:id`, `POST /:id/duplicate`, `POST /:id/validate` (recompute compatibility), `POST /:id/accept-migration`. All `template.manage.own`, ownership-checked; running a template is done through the execute endpoint with `templateId`.

#### Audit & admin — `/api/v1/admin`

`GET /audit` (filter by category, type, actor, target, date range, outcome; paginated, max 200/page), `GET /audit/:id`, `GET /settings`, `PUT /settings/:key` (`settings.manage`), `GET /system/health` (detailed, admin-only), `GET /system/pool-stats`.

#### Health — unauthenticated

`GET /health` → `{status, version, uptimeSec, oracle:'up'|'down', poolStats, buildSha}`; `GET /ready` → 200 only when the pool answers and migrations are current, else 503.

### 35.3 DTO / domain / persistence separation

Three distinct shapes, deliberately:


- **API DTOs** (`packages/shared/src/api/*`) — camelCase, Zod-validated, versioned with the API, never contain internal IDs that leak structure unnecessarily, never contain `sourceExpression` for non-admin endpoints (a user-facing report definition contains keys, labels, datatypes, and operators — never SQL fragments).

- **Domain models** (`apps/api/src/domain/*`) — `ReportVersionDef`, `FilterNode`, `CompiledQuery`. Pure TypeScript, no Oracle types, no HTTP types.

- **Persistence rows** (`apps/api/src/repositories/*`) — UPPER_SNAKE keys matching Oracle columns, `CHAR(1)` Y/N flags, `oracledb.Lob`/CLOB strings. Mappers (`toDomain`, `toRow`) live beside each repository and are unit-tested.



This is the one place where three layers genuinely earn their keep: the user-facing DTO must *not* be the domain model, or `sourceExpression` ends up in a browser payload.

## 36. Backend Architecture

### 36.1 Layers
 `apps/api/src/   server.ts            bootstrap: config → logger → oracle pool → migrations check → express → listen   app.ts               express app assembly (middleware order is explicit and tested)   config/              env parsing (Zod), typed config object, settings loader   middleware/          requestId, logging, auth, authorize, csrf, rateLimit, errorHandler, notFound   routes/              thin routers; one file per module; declares authz per route   controllers/         parse+validate request → call service → shape response. No business logic.   services/            business logic and transactions:                          authService, userService, roleService, dataSourceService,                          reportService, reportVersionService, publishService,                          templateService, compatibilityService, executionService,                          exportService, auditService, settingsService, lookupService   domain/              pure logic, no I/O:                          compiler/  (index, projection, filters, sort, pagination, binds, identifiers)                          operators/ (catalogue, coercion)                          filters/   (schema, validate, prune)                          versioning/(diff, compatibility rules)                          errors/    (AppError, categories, codes)   oracle/              pool.ts, executionSession.ts, sessionGuard.ts, errorMapper.ts, types.ts   repositories/        one per aggregate; raw SQL; mappers; no business rules   utils/               ids, hashing, redaction, dates, streams ` 
**Rules:**


- Controllers never touch repositories. Services never touch `req`/`res`. Repositories never make authorization decisions. The compiler never performs I/O.

- Transactions are owned by services: a service acquires a connection, passes it explicitly into repository calls (`repo.insert(conn, row)`), and commits or rolls back. Repositories accept a connection; they never acquire one. This makes transaction boundaries visible in the service code rather than hidden in a decorator.

- Dependency injection is **manual constructor injection wired in one composition root** (`container.ts`). No DI framework, no decorators, no reflection. Interfaces exist for exactly three things: `AuthProvider` (future LDAP/SSO), `OracleGateway` (so the compiler and services can be tested without a database), and `Clock` (deterministic tests). Nothing else gets an interface.

- Every async handler is wrapped by `asyncHandler()` so rejections reach the error middleware.


### 36.2 Middleware order (asserted by a test)
 `helmet → cors(configured origin) → requestId → pinoHttp → cookieParser       → express.json({limit:'256kb'}) → csrf(cookie mode only)       → rateLimit(global) → /health,/ready (bypass auth)       → authenticate → routes(with requirePermission/requireReportAccess)       → notFound → errorHandler `  
## 37. Frontend Architecture

### 37.1 Structure
 `apps/web/src/   main.tsx, App.tsx, router.tsx   api/            axios/fetch client, interceptors (auth, refresh, error mapping),                   typed endpoint functions using shared Zod schemas   hooks/          TanStack Query hooks: useReports, useReport, useExecuteReport,                   useTemplates, useUsers, useAuditEvents, useExport …   stores/         Zustand: useAuthStore (identity/permissions),                   useRunnerStore (draft config per report),                   useBuilderStore (admin draft version),                   useUiStore (sidebar collapsed, density, toasts)   features/     auth/         LoginPage, SessionExpiredDialog     dashboard/    DashboardPage + widgets     library/      ReportLibraryPage, ReportCard, CategoryFilter     runner/       ReportRunnerPage, ParametersPanel, ColumnSelector,                   FilterBuilder/, SortBuilder, ResultsPanel, ExportButton,                   SaveTemplateDialog, LargeInputDialog     builder-visual/  VisualBuilderPage (stepper: Source→Columns→Filters→Params→Sort→Preview→Publish)     builder-sql/     SqlBuilderPage (SqlEditor, DescribeResults, ColumnMetaTable,                      FilterFieldTable, ParameterTable, TestPanel)     templates/    TemplateLibraryPage, TemplateCard, CompatibilityBanner     admin/        UsersPage, RolesPage, DataSourcesPage, ReportsAdminPage,                   ExecutionsPage, AuditPage, SettingsPage   components/     design-system primitives (§40)   lib/            formatters (date/number/clob), filterTreeOps, permissions, download   styles/         tokens.css, tailwind.config.ts, globals.css ` 
### 37.2 State discipline



State

Owner

Why



Report list, report definition, templates, users, audit, execution results

TanStack Query

Server-owned, cacheable, invalidatable



Runner draft configuration (columns, filter tree, params, sort)

Zustand (`useRunnerStore`, keyed by reportId)

Client-owned, high-frequency mutation, shared across four sibling panels



Admin builder draft

Zustand (`useBuilderStore`) with explicit save to server

Multi-step wizard state 


Identity, permissions

Zustand (`useAuthStore`), hydrated from `/auth/me`

Read by guards everywhere



Sidebar collapsed, table density, theme

Zustand (`useUiStore`, persisted to localStorage)

Pure UI preference



Form field state

React Hook Form

Local



Anything not in that table stays in component state. TanStack Query config: `staleTime` 30 s for lists, `Infinity` for published report definitions, `retry: 1` with no retry on 4xx, `refetchOnWindowFocus: false` (an enterprise reporting tool refetching on every alt-tab is noise).

### 37.3 Filter builder component

`FilterBuilder` renders a `FilterGroup` recursively. Each `FilterCondition` row is: field `Select` (grouped by category, searchable) → operator `Select` (options derived from the field’s `operators` × the catalogue) → value control (chosen by `datatype` × `operator.arity`: `Input`, `NumberInput`, `DatePicker`, `DateRangePicker`, `Select`, `MultiSelect`, `LargeInputTrigger`, or nothing for `NONE` arity). Group rows show an `AND/OR` segmented control, `+ Condition`, `+ Group`, and a remove button.

Tree mutations live in `lib/filterTreeOps.ts` as pure functions (`addCondition`, `addGroup`, `removeNode`, `moveNode`, `setOperator`, `setValue`, `prune`) — unit-tested, immutable, and identical in spirit to the server’s validator. Changing the field resets the operator to the field’s first allowed operator and clears the value; changing the operator preserves the value only when arity matches.

Client-side validation mirrors the server’s rules and shows inline errors, but is treated as UX only — the server re-validates everything.

## 38. UI/UX Design Direction

### 38.1 Design tokens
 `:root {   /* Surfaces — warm off-white base */   --bg-app:            #FAF9F7;   --bg-ambient-1:      rgba(129,140,248,0.10);  /* indigo bloom, top-left */   --bg-ambient-2:      rgba(236,190,232,0.09);  /* pink bloom, bottom-right */   --surface:           #FFFFFF;   --surface-sunken:    #F4F3F1;   --surface-table:     #FFFFFF;          /* opaque, never glass */   --surface-table-alt: #FBFAF9;   --glass-bg:          rgba(255,255,255,0.72);   --glass-border:      rgba(23,23,28,0.07);   --glass-blur:        14px;   /* Ink */   --ink-900: #1B1B1F;   --ink-700: #3A3A42;   --ink-500: #6A6A76;   --ink-400: #8C8C99;  --ink-300: #B4B4BF;    /* Accent — indigo / periwinkle */   --accent-600: #4F46E5;  --accent-500: #6366F1;  --accent-400: #818CF8;   --accent-100: #E7E6FD;  --accent-050: #F3F2FE;    /* Status */   --ok-600:#0F766E; --ok-050:#E6F5F2;   --warn-600:#B45309; --warn-050:#FEF3E2;   --err-600:#B42318; --err-050:#FDECEA;   --info-600:#1D4ED8; --info-050:#E8EFFD;    /* Border / focus */   --border:        #E6E4E0;   --border-strong: #D6D3CE;   --focus-ring:    0 0 0 2px #FAF9F7, 0 0 0 4px var(--accent-500);    /* Radius — restrained */   --r-sm:4px; --r-md:6px; --r-lg:10px; --r-xl:14px;    /* Shadow — soft, low-spread */   --sh-1: 0 1px 2px rgba(23,23,28,0.05);   --sh-2: 0 2px 8px rgba(23,23,28,0.07);   --sh-3: 0 12px 32px rgba(23,23,28,0.12);    /* Type — Inter with tabular numerals */   --font: 'Inter', ui-sans-serif, system-ui, 'Segoe UI', sans-serif;   --fs-xs:11px; --fs-sm:12px; --fs-md:13px; --fs-base:14px;   --fs-lg:16px; --fs-xl:20px; --fs-2xl:26px;    /* Spacing scale: 4px base */   --sp-1:4px; --sp-2:8px; --sp-3:12px; --sp-4:16px;   --sp-5:20px; --sp-6:24px; --sp-8:32px; --sp-10:40px;    /* Motion */   --dur-fast:120ms; --dur-base:180ms; --dur-slow:260ms;   --ease: cubic-bezier(0.2, 0, 0, 1); } @media (prefers-reduced-motion: reduce) {   :root { --dur-fast:0ms; --dur-base:0ms; --dur-slow:0ms; } } ` 
Tailwind’s theme is extended to reference these variables so utilities and tokens never diverge. Raw hex values in feature code fail review.

### 38.2 Rules of the visual language


- **Glass is for chrome, never for data.** Sidebar, top bar, dialogs, drawers, popovers, the runner’s floating action bar, and the filter panel header get `backdrop-filter: blur(var(--glass-blur))` over `--glass-bg`. Tables, the SQL editor body, audit lists, and forms use opaque `--surface`.

- **Ambient gradients are two fixed radial blooms on the app background at very low opacity**, defined once in `AppShell`, never repeated per page, never animated, never randomized.

- **Not everything is a card.** Page content sits directly on the app background with generous spacing and section headings. A `SurfacePanel` is used only when content genuinely needs grouping or elevation.

- **Density.** Table rows 34px default / 28px compact. Form rows 32px. Body text 14px, table text 13px, labels 12px uppercase with `0.04em` tracking used sparingly.

- **Motion.** Only: dialog/drawer enter-exit, popover fade+2px rise, row hover tint, button press scale 0.99, skeleton shimmer. Nothing loops. Nothing bounces. Everything ≤260ms.

- **Icons.** Lucide only, 16px in dense UI, 18px in nav, 1.5px stroke. One icon per concept, defined in `lib/icons.ts` so the same concept never gets two glyphs.

- **Numbers** always `tabular-nums` and right-aligned. Dates left-aligned with a consistent format.

- **Hierarchy** comes from size, weight, and spacing — not from color or borders. Section headings 16px/600, page titles 26px/650.


### 38.3 What this must not look like

No purple-gradient hero sections, no full-page glass, no 24px border radii, no emoji, no random illustration packs, no animated backgrounds, no “AI sparkle” motifs, no five accent colors. The reference point is a well-made internal tool at a serious institution — closer to Linear’s restraint and ServiceNow’s information density than to a marketing site.

## 39. Major UI Screens

**Login.** Centered card on the ambient background; product mark, username, password, submit; inline error region (`role="alert"`) distinguishing invalid credentials, disabled account, and lockout with remaining minutes; disabled submit with spinner while pending; `?reason=session_expired` banner; forced password change routes to a change-password step.

**Dashboard.** Four zones: *Continue where you left off* (last 5 templates with last-run time), *Favorites*, *Recent executions* (status chip, duration, row count, rerun), and *Reports for you* (recently published/permitted). Each zone has a real empty state with a concrete next action. No vanity metrics.

**Report Library.** Left rail of categories with counts; search over name, code, description; chips for Favorites and Recently run; list rows (not a card grid) showing name, category, description snippet, last-run-by-you, and a Run action. Permission-filtered server-side.

**Report Runner.** As drawn in §22.1. Configuration drawer is collapsible to give the grid full width; the collapsed state shows a summary strip (“3 columns · 3 filters · sorted by Premium”). Keyboard: `Ctrl+Enter` runs, `Esc` cancels a running execution, `Ctrl+S` saves the template.

**Visual Report Builder.** Horizontal `Stepper`: Source → Columns → Filters → Parameters → Sorting → Review. Source step shows registered data sources with search and a column preview; joins are added as explicit rows with source, type, and an equality condition builder. Columns step is a two-pane transfer with per-column property editing in a right drawer. Review step shows the generated SQL (read-only `SQLViewer`), a Test action with a 100-row preview and timing, and Save Draft / Submit for Testing / Publish.

**Existing SQL Report Builder.** Split layout: CodeMirror SQL editor (opaque, monospace, line numbers, Oracle highlighting, no autocomplete against the schema in Phase 1) on the left; tabbed metadata panels on the right (Output Columns, Filter Fields, Parameters, Sorting, Limits). A prominent Describe action runs §18.5 and populates the Output Columns tab with a diff view (new/removed/type-changed). Filter mode selector (WRAP / PLACEHOLDER) with inline explanation and an “Insert `/* DATAX_FILTERS */`” editor action. Warnings panel lists wrappability findings. Test executes with sample parameter values.

**Template Library.** Grouped by report; each row shows name, report, compatibility badge, last run, run count, and actions (Run, Edit, Duplicate, Delete). `NEEDS_REVIEW` and `INVALID` badges are amber/red with a text label (never color alone) and expand to the diagnostics list.

**User Administration.** Users table (username, display name, roles, status, last login) with search and status filter; create/edit drawer with role checkboxes; row actions for disable, unlock, reset password, revoke sessions; destructive actions require typed confirmation. Roles tab lists roles and their permission matrix.

**Report Administration.** All reports regardless of permission; columns for name, code, category, owner, current version, status, last published; expandable version history with status timeline, diff against previous, and actions; a Permissions drawer for granting roles/users.

**Audit.** Dense opaque table (time, event, category, outcome, actor, target); left filter panel (date range, category, event type, actor, outcome, target ID); free-text search on target label; row click opens a detail drawer with the formatted JSON detail, request ID, IP, and user agent; CSV-free (export deferred), but a “Copy as JSON” action.

**Executions (admin).** As §32, with a chart-free summary strip (counts by status, p50/p95 duration) rendered as numbers, not graphs — charts are out of scope.

## 40. Design System

Primitives in `apps/web/src/components/`, each with a stories-free but documented API, forwarded refs, and full keyboard support:

`AppShell` (ambient background, grid layout, skip link), `Sidebar` (glass, collapsible, permission-filtered nav), `TopBar` (glass, breadcrumb, search, user menu), `PageHeader` (title, description, actions, breadcrumbs), `GlassPanel`, `SurfacePanel`, `Button` (variants: primary, secondary, ghost, danger, subtle; sizes sm/md; `loading` state that preserves width), `IconButton`, `Input`, `NumberInput`, `Textarea`, `Select` (Radix), `MultiSelect`, `Combobox`, `Checkbox`, `RadioGroup`, `Switch`, `SegmentedControl`, `DatePicker`, `DateRangePicker`, `Badge`, `StatusBadge` (icon + text + color, never color alone), `Tooltip`, `Dialog` (Radix, focus trap + restore), `Drawer`, `Popover`, `DropdownMenu`, `Toast`/`Toaster`, `Tabs`, `Stepper`, `DataTable` (+ `TableToolbar`, `ColumnHeader`, `Pagination`), `ResultGrid` (virtualized `DataTable` specialization), `FilterBuilder` / `FilterGroup` / `FilterCondition` / `FilterValueControl`, `ColumnSelector`, `SortBuilder`, `ParameterForm`, `SQLViewer` (read-only CodeMirror), `SQLEditor`, `EmptyState`, `ErrorState`, `LoadingState` / `Skeleton`, `ConfirmDialog`, `CopyButton`, `KeyValueList`, `DiffList`.

Every primitive consumes tokens only. A page that needs a one-off visual treatment must first justify adding it to the system.

## 41. Responsiveness

Primary target is desktop: 1280×720, 1366×768, 1440×900, 1920×1080. Layout is a fixed 240px sidebar (collapsible to 56px below 1440px automatically) plus fluid content with a 1680px max width for text-heavy admin pages and no max width for grids.

Below 1024px: the runner’s configuration drawer becomes an overlay sheet; the results grid takes full width; the admin builders show a banner recommending a larger screen but remain functional. Below 768px: the report runner remains usable (parameters, filters, run, view results with horizontal scroll and a sticky first column); the visual and SQL builders and the audit table are gated behind a “best viewed on desktop” notice rather than being awkwardly reflowed. This is an honest trade, not a failure.

## 42. Accessibility

Target WCAG 2.1 AA for the user-facing surfaces (login, library, runner, templates, history) and best-effort for admin builders.


- Every interactive element reachable by keyboard in DOM order; visible `--focus-ring` on `:focus-visible`; no `outline: none` without a replacement.

- Skip-to-content link as the first focusable element.

- Dialogs and drawers via Radix: focus trap, `Esc` to close, focus restoration to the trigger, `aria-modal`, labelled by title.

- The filter builder is a `role="tree"`-flavoured structure: each group is a `<fieldset>` with a `<legend>` reading “All of the following” / “Any of the following”; conditions are labelled rows; add/remove buttons have descriptive `aria-label`s (“Add condition to group 2”); removal moves focus to the next sibling or the group’s add button; changes announce via a polite live region (“Condition removed. 4 conditions remain.”).

- Result grid uses a real `<table>` with `<caption>` (visually hidden, “Results: 1,284 rows, page 1 of 26”), `<th scope="col">`, `aria-sort` on sorted headers, and virtualization implemented with `aria-rowcount`/`aria-rowindex` so assistive tech reports the true total.

- Status is never color-only: `StatusBadge` always pairs a Lucide icon and a text label.

- Contrast: body ink on all surfaces ≥ 7:1; secondary ink ≥ 4.5:1; accent-on-white ≥ 4.5:1 for text (the 600 shade is used for text, 500 for fills).

- `prefers-reduced-motion` zeroes all durations and disables the skeleton shimmer.

- Forms: every control has a `<label>`; errors use `aria-describedby` + `aria-invalid` and appear inline, not only in a toast.

- Loading states announce via `aria-busy` and a polite live region; long executions announce elapsed time every 15 s.

- Automated axe checks run in the Playwright E2E suite on login, library, runner, and template pages.


## 43. Security Model

### 43.1 SQL injection — the layered argument



Surface

Why injection is not reachable



User filter values

Always bind variables. The compiler physically cannot emit a value into SQL text — the emit function takes a bind name, and the value goes into the bind map.



User column selection

Users send `columnKey`; the compiler looks it up in a `Map` built from the version’s metadata. Unknown key → 400. The emitted text is `metadata.sourceExpression`, never the request string.



User filter field selection

Same mechanism via `fieldKey`.



User operator selection

Operator codes index into a static catalogue of template functions. An unknown code → 400. The SQL shape comes from code, not data.



User sort

`columnKey` + `‘ASC’



User parameters

Names come from metadata; values are binds with declared types.



Large inputs

Values go through `executeMany` binds into a GTT. Never into SQL text.



Pagination

`OFFSET :dx_offset ROWS FETCH NEXT :dx_limit ROWS ONLY` — bound integers (verified in Phase 0 that Thin mode binds these correctly; if not, they are integer-validated and interpolated with `Number.isSafeInteger` + range check).



Visual report identifiers

Sourced from `ALL_TAB_COLUMNS` at registration, regex-validated, double-quoted, DataX-generated aliases.



Admin SQL (SQL mode)

**Is** raw SQL by design. Controlled by privilege (`report.create`), save-time validation, describe-run verification, immutability after publish, full audit, and the fact that it executes as `RPTAPP`, which can only read approved objects. An administrator with this privilege can already query that data directly; DataX does not expand their reach.



Final backstop

`assertNoUnexpectedLiterals()` (§21.3 Layer 4) fails the request if the compiler ever emits an unexpected literal or an unbound placeholder.


### 43.2 Data exposure

Column-level: `IS_SENSITIVE` marking plus `REPORT_COLUMN_RESTRICTIONS` are applied in the compiler’s authorization pass, in the SQL projection, *and* in the Node projection. Report-level: no report is visible or runnable without an explicit grant. Schema-level: `RPTAPP` can only read objects granted to `RPTAPP_READ`. Error-level: Oracle messages are mapped to categories; raw `ORA-` text and stack traces never reach the client.

### 43.3 Transport and browser security

HTTPS is required in production (certificate provided by the organization; Node’s `https` server is used directly with `TLS_CERT_PATH`/`TLS_KEY_PATH`, or the enterprise proxy terminates TLS and sets `TRUST_PROXY=true`). `helmet` sets HSTS (when TLS is on), `X-Content-Type-Options`, `X-Frame-Options: DENY`, `Referrer-Policy: same-origin`, and a CSP: `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; font-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'self'`. (`unsafe-inline` for styles is required by Tailwind’s runtime-free output only where inline styles are used for virtualization offsets; a nonce-based alternative is a Phase 11 hardening task.)

### 43.4 XSS

React escapes by default. `dangerouslySetInnerHTML` is banned by an ESLint rule with no exceptions. Report data is rendered as text; a value that looks like HTML renders as visible text. SQL is displayed through CodeMirror’s tokenizer, not `innerHTML`. Excel formula injection is neutralized on export (§31.2). Filenames from user template names are sanitized to `[A-Za-z0-9._-]`.

### 43.5 Authentication security

Argon2id hashing, constant-shape login responses with dummy verification for unknown users, per-username lockout and per-IP rate limiting, rotating refresh tokens with reuse detection, immediate session revocation on disable/role change/password change, `HttpOnly`+`SameSite=Strict`+`Secure` cookies, 15-minute access tokens, and hashed session identifiers at rest.

### 43.6 Authorization

Two independent layers (§13.3), a startup assertion that every route declares a guard, and an automated test that enumerates the router and fails on any undeclared route.

### 43.7 CSRF

The SPA’s primary path uses `Authorization: Bearer` with the token in memory, which is inherently CSRF-immune. Two exceptions use cookies: token refresh (`/api/v1/auth/refresh`, `SameSite=Strict` + double-submit token) and export download (a GET-style navigation is avoided; export is a POST from `fetch` with the bearer header, and the blob is saved via `URL.createObjectURL` — but for very large exports that defeats streaming to disk, so the export uses a short-lived, single-use, signed download token in the URL, scoped to one execution and expiring in 60 s). That download-token design is explicitly documented and audited.

### 43.8 Rate limiting

Login 20/5min/IP, global 600/min/user, execute 60/min/user, export 10/min/user, describe-run 30/min/user, input upload 20/hour/user. Exceeding returns 429 with `Retry-After`.

### 43.9 Secrets

Never in Git. `.env` is git-ignored; `.env.example` contains placeholders only. On the Windows server, `.env` is stored outside the deployment directory (`C:\DataX\config\.env`), NTFS-ACL-restricted to the service account and administrators, and referenced by PM2. Oracle passwords, the JWT secret, and the download-token secret are rotated per policy; rotation of the JWT secret invalidates all access tokens (acceptable, 15-minute impact) and is documented. Secrets are redacted from logs by a Pino redaction path list.

## 44. Error Handling

### 44.1 Categories and codes



Category

HTTP

Example codes



`AUTHENTICATION`

401

`AUTH_INVALID_CREDENTIALS`, `AUTH_TOKEN_EXPIRED`, `AUTH_TOKEN_INVALID`, `AUTH_ACCOUNT_DISABLED`, `AUTH_ACCOUNT_LOCKED`, `AUTH_SESSION_REVOKED`



`AUTHORIZATION`

403

`AUTHZ_PERMISSION_DENIED`, `AUTHZ_REPORT_DENIED`, `AUTHZ_EXPORT_DENIED`, `AUTHZ_COLUMN_NOT_PERMITTED`



`VALIDATION`

400

`VALIDATION_BODY`, `VALIDATION_UNKNOWN_COLUMN`, `VALIDATION_UNKNOWN_FIELD`, `VALIDATION_OPERATOR_NOT_ALLOWED`, `VALIDATION_VALUE_TYPE`, `VALIDATION_FILTER_DEPTH`, `VALIDATION_FILTER_REQUIRED`, `VALIDATION_PARAM_REQUIRED`, `VALIDATION_LIST_TOO_LARGE`



`NOT_FOUND`

404

`REPORT_NOT_FOUND`, `TEMPLATE_NOT_FOUND`, `EXECUTION_NOT_FOUND`



`CONFLICT`

409

`REPORT_NOT_PUBLISHED`, `VERSION_IMMUTABLE`, `DRAFT_ALREADY_EXISTS`, `TEMPLATE_NAME_TAKEN`



`REPORT_CONFIGURATION`

422

`CONFIG_SQL_NOT_WRAPPABLE`, `CONFIG_PLACEHOLDER_MISSING`, `CONFIG_UNDECLARED_BIND`, `CONFIG_COLUMN_MISMATCH`, `CONFIG_UNSUPPORTED_DATATYPE`



`TEMPLATE_COMPATIBILITY`

409

`TEMPLATE_INVALID`, `TEMPLATE_NEEDS_REVIEW`



`ORACLE_CONNECTION`

503

`ORACLE_UNAVAILABLE`, `ORACLE_POOL_EXHAUSTED`, `ORACLE_ACCOUNT_PROBLEM`



`ORACLE_EXECUTION`

500

`ORACLE_QUERY_FAILED`, `ORACLE_INVALID_IDENTIFIER`, `ORACLE_INSUFFICIENT_PRIVILEGE`, `ORACLE_DATA_CONVERSION`



`TIMEOUT`

504

`EXECUTION_TIMEOUT`, `EXPORT_TIMEOUT`



`CANCELLED`

499

`EXECUTION_CANCELLED`



`LIMIT`

413/429

`ROW_LIMIT_EXCEEDED`, `EXPORT_LIMIT_EXCEEDED`, `RATE_LIMITED`, `EXEC_CONCURRENCY_LIMIT`, `PAYLOAD_TOO_LARGE`



`EXPORT`

500

`EXPORT_FAILED`



`INTERNAL`

500

`INTERNAL_ERROR`


## 44.2 Response envelope
 `{   "error": {     "category": "VALIDATION",     "code": "VALIDATION_OPERATOR_NOT_ALLOWED",     "message": "The operator \"contains\" is not available for the field \"Premium\".",     "details": [ { "path": "filterTree.children[1].operator", "field": "PREMIUM" } ],     "requestId": "7f3c…",     "executionId": "b1f2…"   } } ` 
`message` is safe for display. `details` is structured for inline form binding. Internal errors return a generic message plus the `requestId` — “Something went wrong. Quote reference 7f3c… to support.”

### 44.3 Oracle error mapping

`oracle/errorMapper.ts` maps `ORA-` numbers to categories and safe messages: `ORA-00942` → `ORACLE_INSUFFICIENT_PRIVILEGE` (“This report references data the reporting account can no longer read. Contact an administrator.”), `ORA-01722`/`ORA-01858` → `ORACLE_DATA_CONVERSION` (“A value could not be interpreted for one of the filters.”), `ORA-01013` → `CANCELLED`, `ORA-00060` → transient retryable, `ORA-01555` → `ORACLE_EXECUTION` (“The query ran too long against changing data; try narrowing filters.”), `ORA-04036`/`ORA-00600`/`ORA-07445` → `INTERNAL` with a `fatal` log. Unmapped codes → generic `ORACLE_QUERY_FAILED`. The full Oracle message, error number, offset, and the compiled SQL hash are logged server-side at `error`; the SQL text itself is logged at `debug` only when `LOG_SQL=true`.

## 45. Logging and Observability

Pino JSON to stdout (captured by PM2) plus a rotating file (`pino-roll`, daily, 14-day retention, `C:\DataX\logs\`). Base fields on every line: `time`, `level`, `pid`, `hostname`, `service: 'datax-api'`, `version`, `requestId`. Request lines add `userId`, `method`, `path`, `status`, `durationMs`. Execution lines add `executionId`, `reportId`, `reportVersionId`, `templateId`, `intent`, `usedGtt`, `gttRowCount`, `rowCount`, `projectionMode`, `sqlHash`, `oracleErrorCode`, `errorCategory`.

Levels: `fatal` (unrecoverable startup/Oracle account failure), `error` (unhandled request errors, compiler assertion failures, audit write failures), `warn` (timeouts, cancellations, limit truncations, pool queue waits > 1 s, slow executions > `SLOW_EXECUTION_MS`), `info` (lifecycle, executions, admin actions), `debug` (compiled SQL and bind *names*, pool stats), `trace` (off in production).

Redaction paths: `req.headers.authorization`, `req.headers.cookie`, `req.body.password`, `req.body.newPassword`, `req.body.currentPassword`, `*.password`, `*.passwordHash`, `*.accessToken`, `*.refreshToken`, `binds.*` (bind *values* are never logged; names are logged as an array). Never logged: result rows, large input values, full report payloads.

`/health` returns `{status, version, buildSha, uptimeSec, oracle:{status,latencyMs}, pool:{open,inUse,queued,max}, executions:{active,queued}, memory:{rssMb,heapUsedMb}, auditWriteFailures}`. `/ready` returns 200 only when the pool is up and `SCHEMA_MIGRATIONS` matches the expected head; otherwise 503 (so a load balancer or a human can tell “starting” from “broken”). Both are unauthenticated but return no sensitive detail; the detailed variant is at `/api/v1/admin/system/health`.

No APM, no OpenTelemetry, no metrics backend in Phase 1 — structured logs plus `REPORT_EXECUTIONS` are the observability surface, and the latter is queryable with the product itself (DataX’s first dogfood report is “DataX slow executions”).

## 46. Configuration

Configuration is environment variables, parsed once at startup by a Zod schema that fails fast with a readable list of problems. A small set of operational values (row limits, timeouts) additionally live in `APPLICATION_SETTINGS` so admins can tune them without a restart; the resolution order is **version-level override → database setting → environment default**.

### `.env.example`
 `# ── Environment ──────────────────────────────────────────────── NODE_ENV=development APP_NAME=DataX APP_TIMEZONE=Asia/Kolkata LOG_LEVEL=info LOG_DIR=./logs LOG_SQL=false  # ── Server ───────────────────────────────────────────────────── PORT=8080 HOST=0.0.0.0 FRONTEND_URL=http://localhost:5173 CORS_ORIGINS=http://localhost:5173 TRUST_PROXY=false SERVE_STATIC=true STATIC_DIR=../web/dist SHUTDOWN_GRACE_MS=20000 # TLS_CERT_PATH=C:\DataX\certs\datax.crt # TLS_KEY_PATH=C:\DataX\certs\datax.key  # ── Oracle ───────────────────────────────────────────────────── ORACLE_HOST=localhost ORACLE_PORT=1521 ORACLE_SERVICE=XEPDB1 ORACLE_USER=RPTAPP ORACLE_PASSWORD=change_me ORACLE_CLIENT_MODE=thin # ORACLE_CLIENT_LIB_DIR=C:\oracle\instantclient_21_13 ORACLE_POOL_MIN=2 ORACLE_POOL_MAX=20 ORACLE_POOL_INCREMENT=1 ORACLE_POOL_TIMEOUT=120 ORACLE_QUEUE_TIMEOUT_MS=15000 ORACLE_PING_INTERVAL=60 ORACLE_STMT_CACHE_SIZE=40 ORACLE_FETCH_ARRAY_SIZE=200 ORACLE_METADATA_RESERVE=5  # ── Authentication ───────────────────────────────────────────── AUTH_PROVIDER=LOCAL JWT_SECRET=replace_with_32_byte_random_hex JWT_ACCESS_TTL_SEC=900 REFRESH_TTL_SEC=28800 REFRESH_ABSOLUTE_TTL_SEC=43200 PASSWORD_MIN_LENGTH=12 LOGIN_MAX_ATTEMPTS=5 LOGIN_LOCKOUT_MINUTES=15 DOWNLOAD_TOKEN_SECRET=replace_with_32_byte_random_hex DOWNLOAD_TOKEN_TTL_SEC=60  # ── Execution limits ─────────────────────────────────────────── DEFAULT_PAGE_SIZE=50 MAX_PAGE_SIZE=500 MAX_ROWS_GRID=10000 MAX_ROWS_EXPORT=500000 QUERY_TIMEOUT_SEC=120 EXPORT_TIMEOUT_SEC=900 MAX_CONCURRENT_EXECUTIONS=10 MAX_CONCURRENT_EXECUTIONS_PER_USER=2 MAX_CONCURRENT_EXPORTS=3 MAX_OUTPUT_COLUMNS=60 MAX_FILTER_NODES=100 MAX_FILTER_DEPTH=5 MAX_INLINE_IN_VALUES=1000 MAX_LARGE_INPUT_VALUES=50000 MAX_INPUT_FILE_MB=5 MAX_PENDING_INPUT_MEMORY_MB=128 PENDING_INPUT_TTL_MIN=30 SLOW_EXECUTION_MS=10000 CLOB_PREVIEW_CHARS=500  # ── Rate limits ──────────────────────────────────────────────── RATE_LIMIT_GLOBAL_PER_MIN=600 RATE_LIMIT_LOGIN_PER_5MIN=20 RATE_LIMIT_EXECUTE_PER_MIN=60 RATE_LIMIT_EXPORT_PER_MIN=10  # ── Retention ────────────────────────────────────────────────── EXECUTION_RETENTION_DAYS=365 AUDIT_RETENTION_DAYS=2555 USER_HISTORY_DAYS=90 AUDIT_PARAM_VALUES=false  # ── Bootstrap (first run only) ───────────────────────────────── # BOOTSTRAP_ADMIN_USERNAME=admin # BOOTSTRAP_ADMIN_PASSWORD= ` 
Startup validation additionally asserts semantic invariants: `ORACLE_POOL_MAX > MAX_CONCURRENT_EXECUTIONS + ORACLE_METADATA_RESERVE`, `MAX_ROWS_EXPORT <= 1000000`, `JWT_SECRET.length >= 64` hex chars, and TLS paths existing when both are set. Failure prints the offending keys and exits 1.

## 47. Repository Structure
 `datax/ ├─ package.json                 # npm workspaces, root scripts ├─ package-lock.json ├─ tsconfig.base.json ├─ .env.example ├─ .gitignore  .editorconfig  .eslintrc.cjs  .prettierrc ├─ README.md ├─ apps/ │  ├─ api/ │  │  ├─ package.json  tsconfig.json  vitest.config.ts │  │  └─ src/ │  │     ├─ server.ts  app.ts  container.ts │  │     ├─ config/           env.ts  settings.ts  limits.ts │  │     ├─ middleware/       requestId.ts logging.ts authenticate.ts authorize.ts │  │     │                    csrf.ts rateLimit.ts errorHandler.ts notFound.ts │  │     ├─ routes/           auth.ts users.ts roles.ts datasources.ts reports.ts │  │     │                    versions.ts execution.ts templates.ts inputs.ts │  │     │                    exports.ts admin.ts health.ts index.ts │  │     ├─ controllers/      (mirrors routes) │  │     ├─ services/         (per §36.1) │  │     ├─ domain/ │  │     │   ├─ compiler/     index.ts projection.ts filters.ts sort.ts │  │     │   │                pagination.ts binds.ts identifiers.ts assertions.ts │  │     │   ├─ operators/    catalogue.ts coercion.ts relativeDates.ts │  │     │   ├─ filters/      schema.ts validate.ts prune.ts │  │     │   ├─ versioning/   diff.ts compatibility.ts hash.ts │  │     │   └─ errors/       AppError.ts codes.ts │  │     ├─ oracle/           pool.ts executionSession.ts sessionGuard.ts │  │     │                    errorMapper.ts gtt.ts types.ts │  │     ├─ repositories/     userRepo.ts roleRepo.ts reportRepo.ts versionRepo.ts │  │     │                    columnRepo.ts filterFieldRepo.ts parameterRepo.ts │  │     │                    permissionRepo.ts templateRepo.ts executionRepo.ts │  │     │                    auditRepo.ts dataSourceRepo.ts settingsRepo.ts │  │     └─ utils/            ids.ts hash.ts redact.ts dates.ts streams.ts │  └─ web/ │     ├─ package.json  tsconfig.json  vite.config.ts │     ├─ index.html │     └─ src/                 (per §37.1) ├─ packages/ │  └─ shared/ │     ├─ package.json  tsconfig.json │     └─ src/ │        ├─ api/              auth.ts reports.ts execution.ts templates.ts admin.ts │        ├─ domain/           filterTree.ts reportDefinition.ts datatypes.ts │        ├─ operators/        catalogue.ts            # single source of truth │        ├─ errors/           codes.ts categories.ts │        └─ index.ts ├─ database/ │  ├─ migrations/             V0001__create_core_identity.sql … (one file per change) │  ├─ seeds/                  S0001__roles_permissions.sql  S0002__settings.sql │  ├─ scripts/                create-schema.sql  grants-template.sql │  │                          reset-dev.sql  bootstrap-admin.ts │  └─ migrate.ts              runner (also exposed as npm script) ├─ tests/ │  ├─ integration/            oracle/  api/ │  ├─ e2e/                    playwright specs + fixtures │  ├─ fixtures/               sql-corpus/  sample-definitions/ │  └─ setup/                  testDb.ts  testServer.ts  seedTestData.ts │  ├─ scripts/                   retention.ts  healthcheck.ts  build.ts  package-release.ts │  ├─ deploy/ │  │  ├─ ecosystem.config.cjs    # PM2 │  │  ├─ install-windows.md │  │  └─ rollback.md │  └─ docs/    ├─ phase0-findings.md  architecture.md  api.md  operations.md    ├─ admin-guide.md          user-guide.md    sql-mode-contract.md    └─ decisions/              ADR-0001-oracle-only.md …  ` 
npm workspaces (`"workspaces": ["apps/*", "packages/*"]`) — no Nx, no Turborepo, no Lerna. Root scripts: `dev` (concurrently api + web), `build`, `test`, `test:integration`, `lint`, `typecheck`, `migrate`, `migrate:status`, `seed`, `reset:dev`.

## 48. Database Migrations

### 48.1 Approach

A ~200-line, purpose-built runner (`database/migrate.ts`) using `oracledb` directly. Reasons for not adopting a tool: Flyway requires a JVM (unwelcome on a locked-down Windows box), Liquibase adds XML/YAML ceremony, and Node migration libraries have weak Oracle support and would need PL/SQL-aware statement splitting anyway.

### 48.2 Rules


- **Naming:** `V<4-digit>__<snake_description>.sql`, applied in lexical order. Seeds: `S<4-digit>__<description>.sql`, applied after migrations, idempotent (`MERGE` or existence-guarded inserts).

- **Statement splitting:** the runner splits on `;` at line ends outside string literals and comments, with an explicit `--@delimiter $$ … $$` escape for PL/SQL blocks and triggers.

- **Tracking:** each file’s SHA-256 is recorded in `SCHEMA_MIGRATIONS`. Re-running is a no-op. A checksum mismatch on an applied migration aborts with a clear error — applied migrations are immutable.

- **Locking:** the runner takes `DBMS_LOCK`-free advisory locking via `SELECT … FOR UPDATE` on a dedicated `SCHEMA_MIGRATIONS` sentinel row, so two simultaneous PM2 instances cannot both migrate.

- **Transactions:** Oracle DDL auto-commits, so migrations are not atomic across statements. Therefore each migration file must be **small and single-purpose** so a partial failure is easy to reason about, and the file must be written to be re-runnable where practical (`BEGIN EXECUTE IMMEDIATE '…'; EXCEPTION WHEN OTHERS THEN IF SQLCODE != -955 THEN RAISE; END IF; END;` for object creation).

- **Rollback philosophy:** **forward-only.** No `down` scripts. A mistake is corrected by a new `V####` migration. Rollback of a *release* is handled at the application level (deploy the previous build) combined with the rule that **every schema change must be backward-compatible with the previous application version for one release**: add columns nullable, never drop or rename in the same release as the code change (expand → migrate → contract across two releases). Destructive changes require an RMAN/Data Pump backup checkpoint recorded in the release notes.

- **Development reset:** `npm run reset:dev` drops all `RPTAPP` objects (guarded by `NODE_ENV=development` and an explicit `--yes`), re-runs all migrations and seeds, and creates the bootstrap admin.

- **Production process:** (1) backup (Data Pump export of `RPTAPP` + RMAN checkpoint), (2) `npm run migrate:status` to preview pending files, (3) stop PM2, (4) `npm run migrate`, (5) start PM2, (6) verify `/ready` and run a smoke report. Documented in `deploy/install-windows.md` with a copy-paste checklist.

- **Grants** are **not** in migrations. Business-schema grants are DBA-owned and live in `database/scripts/grants-template.sql` as a documented template the DBA adapts and runs. DataX must never assume it can grant itself anything.

### 48.3 Migration sequence (Phase 1)

`V0001` core identity (users, roles, permissions, role_permissions, user_roles, user_sessions) · `V0002` data sources · `V0003` reports, categories, report_versions · `V0004` report columns, filter fields, filter operators, parameters, lookup queries · `V0005` report permissions, column restrictions · `V0006` templates, favorites · `V0007` executions · `V0008` audit events · `V0009` application settings · `V0010` GTTs · `V0011` immutability triggers · `V0012` indexes and function-based unique indexes. Seeds `S0001` roles/permissions, `S0002` default settings, `S0003` report categories.

## 49. Testing Strategy

### 49.1 Philosophy

Consolidated verification checkpoints at the end of each phase, not a test task per implementation task. Depth is concentrated where the risk is: the compiler, authorization, GTT sessions, and version compatibility. Coverage percentage is not a target; the four risk areas having exhaustive tests is.

### 49.2 Layers

**Unit (Vitest, no I/O, fast).** The query compiler is the crown jewel: snapshot tests over a matrix of (visual | SQL-WRAP | SQL-PLACEHOLDER) × (0, 1, nested, deeply nested filters) × (each operator × each datatype) × (paging | count | export), asserting exact SQL text and exact bind maps with an injected fixed clock. Plus: identifier validation, operator coercion, relative-date bound computation, filter tree validation and pruning, version diff and compatibility rules, error mapping, redaction, and the Excel row mapper.

**Injection suite (unit).** A dedicated file feeding ~60 hostile payloads (`' OR 1=1--`, `"; DROP TABLE`, `\u0000`, unicode homoglyph quotes, 100KB strings, `%`/`_` wildcards, `:injected_bind`, nested-array JSON, prototype-pollution keys) into every user-controllable field (columnKey, fieldKey, operator, value, sort, param name/value, template name, input values) and asserting either a validation rejection or a bind-only appearance. This suite is the security regression net and is run in CI on every commit.

**Integration — API (Vitest + Supertest, real Oracle).** Auth flows, RBAC matrix (each role × each endpoint, table-driven), report CRUD and lifecycle transitions, publish + template revalidation, template CRUD, execution against seeded test tables, export byte-stream sanity.

**Integration — Oracle (real database, tagged, may be slow).** Pool creation and exhaustion behaviour; Thin-mode feature confirmations; **GTT same-session proof** (insert on session A, select on session A returns N; select on session B returns 0 — the single most important test in the suite); 50,000-row `executeMany` timing; `callTimeout` firing; `connection.break()` cancelling a `SELECT` with a long sleep; CLOB read; streaming a 500k-row result with bounded RSS measured via `process.memoryUsage()`.

**E2E (Playwright, focused — ~12 specs, not 200).** Login/logout/session expiry · admin creates a visual report and publishes it · admin creates a SQL report via describe and publishes it · user runs a report with nested AND/OR filters and verifies row content · user saves, reruns, edits, and deletes a template · admin edits and republishes; user’s template shows NEEDS_REVIEW and reconciles · large-input paste of 20k values executes · export downloads a valid XLSX (opened and asserted with `exceljs`) · unauthorized user cannot see or run a report (UI and direct API call) · cancel a long-running execution · keyboard-only filter builder construction · axe accessibility scan on four key pages.

**Test data.** `tests/setup/seedTestData.ts` creates a `DATAX_TEST` schema with `TEST_POLICY`, `TEST_CUSTOMER`, `TEST_BRANCH` tables, deterministically seeded (fixed RNG) with ~200k policy rows, plus grants to `RPTAPP_READ`. Integration tests run against a disposable local Oracle (XE 21c) and are skipped with a clear message if `ORACLE_TEST_*` env vars are absent, so unit tests always run everywhere.

**CI.** Lint → typecheck → unit + injection (every push). Integration + E2E (nightly and pre-release) on a runner with Oracle XE access. A release is blocked if any injection or authorization test fails.

## 50. Local Development

**Prerequisites:** Node.js 20 LTS, npm 10, Git, VS Code, and an Oracle instance. Oracle options in order of preference: an existing shared development Oracle the team can reach; Oracle Database 23ai Free / XE 21c installed natively on Windows; or, optionally, `docker run gvenzl/oracle-free` for those who already have Docker (never required).

Nothing else. No MongoDB, PostgreSQL, Redis, Nginx, Docker, Java, or Oracle Instant Client (Thin mode).

**Setup:**
 `git clone <repo> && cd datax npm install copy .env.example .env          # edit ORACLE_* and JWT_SECRET npm run db:create               # runs database/scripts/create-schema.sql as SYS/SYSTEM (prompts) npm run migrate npm run seed npm run seed.test-business      # optional: DATAX_TEST business data + grants npm run bootstrap:admin         # creates the first SYS_ADMIN npm run dev                     # api :8080 (tsx watch) + web :5173 (vite) ` 
Vite proxies `/api` → `http://localhost:8080`. Recommended VS Code extensions: ESLint, Prettier, Tailwind CSS IntelliSense, Oracle Developer Tools (optional). `.vscode/launch.json` provides an attach configuration for the API and a Vitest debug configuration. Windows-specific notes (long paths, `cross-env` for scripts, PowerShell execution policy for npm scripts) are documented in the README.

## 51. Windows Server Deployment

### 51.1 Topology

A single internal Windows Server (2019/2022) reachable over LAN, office Wi-Fi, and VPN. Node serves both the API and the built SPA (`SERVE_STATIC=true`, `express.static` with immutable cache headers for hashed assets and `no-cache` for `index.html`, plus an SPA fallback that does not swallow `/api`). **Nginx is not required and not installed.** If the organization later fronts the app with IIS ARR or an existing enterprise proxy, set `TRUST_PROXY=true` and terminate TLS there; the application requires no changes.
 `C:\DataX\ ├─ app\               <- deployed build (current release) │  ├─ api\            <- compiled JS (dist) + node_modules (production only) │  └─ web\            <- static SPA build ├─ releases\          <- previous releases, kept N=3, for rollback ├─ config\.env        <- ACL-restricted to the service account + Administrators ├─ logs\              <- pino-roll + PM2 logs └─ backups\           <- Data Pump dumps ` 
### 51.2 Release procedure

Build on a developer machine or CI (`npm ci && npm run build && npm run package-release`), producing a versioned zip containing `api/dist`, `api/package.json` + `package-lock.json`, and `web/dist`. On the server: extract to `releases\<version>`, run `npm ci --omit=dev` in `api`, take a Data Pump export of `RPTAPP`, run `npm run migrate:status` then `npm run migrate`, `pm2 stop datax-api`, repoint the `app` junction to the new release, `pm2 start`/`pm2 reload`, verify `/ready` and a smoke report, `pm2 save`.

**Rollback:** repoint the junction to the previous release and `pm2 reload`. Because migrations are forward-only and every release’s schema change is backward-compatible with the immediately previous application version (§48.2), an application rollback does not require a schema rollback. If a truly incompatible change ever ships, the release notes must say so and the rollback path is restore-from-backup — an explicitly documented, exceptional procedure.

### 51.3 Operational hardening

Run PM2 under a dedicated low-privilege service account (not `LocalSystem`), with the Windows Firewall opened only for the application port from the internal subnets. Set `UV_THREADPOOL_SIZE` and `--max-old-space-size=1536` in the PM2 ecosystem file. Exclude `C:\DataX\logs` from real-time antivirus scanning (a classic cause of mysterious Windows Node latency) and document that request. Windows Update reboots must be scheduled; PM2’s Windows service (via `pm2-installer` or NSSM) ensures automatic startup after reboot — validated in Phase 0, since `pm2-windows-startup` has historically been unreliable and NSSM is the safer choice.

### 51.4 Health and monitoring

A Windows Task Scheduler job runs `scripts/healthcheck.ts` every 5 minutes; it hits `/health`, and on three consecutive failures writes a Windows Event Log entry and (optionally, if SMTP details are configured) emails the operations mailbox. This is 40 lines of code and satisfies the monitoring requirement without introducing Prometheus.

## 52. PM2 Process Management
 `// deploy/ecosystem.config.cjs module.exports = {   apps: [{     name: 'datax-api',     script: 'C:\\DataX\\app\\api\\dist\\server.js',     cwd: 'C:\\DataX\\app\\api',     exec_mode: 'fork',          // Phase 1 default; see §25.4     instances: 1,     node_args: '--max-old-space-size=1536',     env: {       NODE_ENV: 'production',       DOTENV_CONFIG_PATH: 'C:\\DataX\\config\\.env',       UV_THREADPOOL_SIZE: '32'     },     max_memory_restart: '1800M',     autorestart: true,     restart_delay: 5000,     exp_backoff_restart_delay: 200,     max_restarts: 10,     min_uptime: '60s',     kill_timeout: 30000,        // > SHUTDOWN_GRACE_MS     listen_timeout: 20000,     wait_ready: true,           // server calls process.send('ready') after pool + listen     out_file: 'C:\\DataX\\logs\\pm2-out.log',     error_file: 'C:\\DataX\\logs\\pm2-err.log',     merge_logs: true,     time: true   }] }; ` 
`fork` mode with one instance is the Phase 1 default because it eliminates cross-worker cancellation and pending-input affinity concerns, and because a reporting workload is dominated by Oracle time, not Node CPU. Node’s single thread handles hundreds of concurrent I/O-bound requests comfortably. Phase 12 load testing decides whether to move to `cluster` with 2–4 instances; the cross-worker cancellation polling (§25.4) is implemented regardless so the switch is safe. Graceful shutdown listens for `SIGINT`/`shutdown` message, stops accepting, drains executions, closes the pool, and exits 0.

## 53. Backup and Recovery

**What must be backed up:** the `RPTAPP` schema (report definitions are irreplaceable intellectual work), `C:\DataX\config\.env`, and the Git repository (already distributed). Business data backup is the DBA team’s existing responsibility and is out of DataX’s scope.

**Schedule:** nightly Data Pump export of `RPTAPP` (`expdp RPTAPP/… schemas=RPTAPP directory=DATAX_DP dumpfile=rptapp_%U_$(date).dmp logfile=…`) retained 30 days, plus the database’s existing RMAN policy covering point-in-time recovery. A pre-migration export before every release, retained until the release is confirmed stable.

**Recovery scenarios and documented procedures:** total server loss (rebuild Windows box, install Node + PM2, restore `.env`, deploy the release artifact, point at the unchanged Oracle — recovery is minutes because the server is stateless apart from logs and pending inputs); `RPTAPP` corruption or bad migration (Data Pump import into a staging schema, verify, then `REMAP_SCHEMA` restore); accidental report archival (recoverable in-app — nothing is hard-deleted); lost `.env` (secrets regenerated; JWT/download secrets rotate freely, Oracle password reset by DBA).

**RPO/RTO targets:** RPO 24 hours for DataX metadata (acceptable — report definitions change infrequently and the loss window is a day of authoring), RTO 2 hours. A restore drill is performed once during Phase 12 and recorded in `docs/operations.md`. Untested backups are not backups.

## 54. Key Design Decisions — Reasoned

**1 · How does admin-authored complex SQL support user filters without parsing?** By never touching the query’s internals. WRAP mode makes the admin’s SQL an inline view (`FROM ( … ) "DX_BASE"`) and applies user filters in an outer `WHERE` against declared output columns. Oracle does the parsing; DataX does string concatenation of two trusted parts and binds all values. PLACEHOLDER mode exists for cases where filtering must happen earlier (pre-aggregation, pre-window, or for performance) and uses a single, unambiguous, position-only token. Neither mode requires DataX to understand a single Oracle keyword. Limitations (non-mergeable views, aggregate semantics, `ROWNUM` interactions) are documented, surfaced in the builder as warnings, and validated by the describe run.

**2 · Placeholders or another contract?** Both, with WRAP as the default. WRAP is chosen by default because it requires zero changes to the pasted query, which is precisely the adoption promise. PLACEHOLDER is opt-in for control. The token is exactly `/* DATAX_FILTERS */`, allowed at most once, must not appear inside a string literal (checked), is substituted with `AND ( … )` or nothing, and its absence in PLACEHOLDER mode is a save-time error. Ordering and pagination always use an outer wrapper even in PLACEHOLDER mode, so there is exactly one pagination code path.

**3 · User-selected columns for existing SQL without dangerous rewriting?** Never rewrite the inner `SELECT` list. In WRAP mode the outer projection names only the selected, permitted columns — safe, because identifiers come from admin-declared metadata, and efficient, because unselected columns don’t cross the wire (and often aren’t computed, if the view merges). In PLACEHOLDER mode and for any query flagged non-wrappable, DataX selects everything and projects in Node. Both paths drop sensitive and restricted columns in *both* the SQL and the Node layer, so a single-layer bug cannot leak data. The chosen mode is recorded per execution so real usage data can drive future optimization.

**4 · How do visual reports generate Oracle SQL?** Entirely from validated metadata: `FROM`/`JOIN` from `DATA_SOURCES` rows with DataX-generated `T0..Tn` aliases; projection from `REPORT_COLUMNS.sourceExpression` (itself constructed as `"Tn"."COLUMN"` from dictionary-sourced names); `WHERE` as the admin base filter group `AND` the compiled user filter group, all values bound; `ORDER BY` from validated sortable columns with explicit `NULLS` placement and a stable tie-breaker; `OFFSET/FETCH` with bound integers. No user-supplied string ever becomes SQL text.

**5 · How are nested AND/OR filters represented?** A discriminated-union recursive tree of `GROUP { operator, children[] }` and `CONDITION { fieldKey, operator, value }`, validated by a Zod schema with depth/node-count refinements, then semantically validated against the report version, then authorized, then compiled by recursive descent that emits a fully parenthesized expression and appends binds to a monotonically named map. Empty groups prune. The same tree shape is used in the UI store, the API payload, the template JSON column, and the compiler — one model, no translation layers.

**6 · How do datatype-aware operators work?** A single static catalogue in `packages/shared` maps each operator code to its label, arity, legal datatypes, and a pure SQL-template function. The admin may only disable operators from the datatype-legal default set. The UI derives its operator dropdown and value control from the same catalogue the compiler uses, so the client can never offer something the server will reject. Relative-date operators compile to server-computed absolute bound pairs rather than `SYSDATE` arithmetic, making them timezone-correct, sargable, and deterministically testable.

**7 · How are identifiers whitelisted?** Four layers (§21.3): identifiers never originate from user input (users send logical keys); identifiers are dictionary-sourced and regex-validated at write time; all emitted identifiers are canonicalized and double-quoted; and a final assertion pass verifies the compiled SQL contains no unexpected literals and no unbound placeholders. Bind variables cannot substitute identifiers in Oracle, so this metadata-lookup discipline — not escaping — is the control.

**8 · How do report versions work?** `REPORT` is stable identity; `REPORT_VERSION` is an immutable-after-publish snapshot of the full definition. Lifecycle DRAFT → TESTING → PUBLISHED → SUPERSEDED → ARCHIVED. At most one PUBLISHED version per report, guaranteed by a function-based unique index. Editing a published report clones it into a new DRAFT preserving column and field keys.

**9 · How do templates reference report versions?** By `REPORT_ID` (the question) plus `REPORT_VERSION_ID` (the last known-good implementation). At run time the template floats to the currently published version, running a compatibility check when they differ. Floating is right because users save questions, not implementations; the stored version ID is what makes a meaningful diff possible.

**10 · What happens when a report change breaks a template?** A rule-driven diff (§24.1) produces `VALID`, `NEEDS_REVIEW`, `INVALID`, or `MIGRATED` with structured diagnostics. `VALID` runs silently and advances the pin. `NEEDS_REVIEW` auto-repairs (drops removed columns/conditions, prunes empty groups, adopts new defaults), runs, and asks the user to accept. `INVALID` blocks execution and opens a reconciliation dialog showing exactly what broke, with the original configuration preserved read-only. Nothing ever breaks silently, and nothing ever runs with a semantically different meaning than the user saved.

**11 · How are large result sets streamed?** The grid never streams — it fetches one bounded page (`limit + 1`) per request, so browser memory is O(pageSize). Export streams end-to-end: Oracle `resultSet` → `toQueryStream()` → transform → `exceljs` `WorkbookWriter` → HTTP response → disk, with `stream.pipeline` handling backpressure and error propagation. Node’s peak memory is O(fetchArraySize × rowSize), independent of result size, and is asserted by an integration test measuring RSS during a 500k-row export.

**12 · How does Excel export work for large datasets?** Server-side, streaming, `useSharedStrings: false` (shared strings would require an in-memory dictionary of every distinct value, defeating streaming), typed cells with number formats, frozen bold header with autofilter, formula-injection neutralization, a hard row limit with an in-file truncation notice, a dedicated concurrency semaphore, a long timeout, and a single-use short-lived download token so the browser can stream directly to disk rather than buffering a blob.

**13 · How do GTT sessions work with pooling?** `ExecutionSession` owns one connection for the entire execution. The compiler declares `usesGtt`; the executor inserts via `executeMany` in 5,000-row batches with `bindDefs` and then executes the report on that same connection. An `AsyncLocalStorage` guard throws if any code attempts to acquire a second connection inside an execution context, turning the session-affinity rule into an enforced invariant rather than a comment. GTTs are `ON COMMIT PRESERVE ROWS`, rows are keyed by execution ID, cleanup is an explicit `DELETE` + `ROLLBACK` in a `finally`, and a connection that experienced `break()` or an unrecoverable error is dropped from the pool rather than returned.

**14 · How are permissions enforced at API and execution level?** API middleware resolves the effective grant and gates the route; the compiler independently re-derives the permitted column, filter-field, operator, and sort sets from metadata plus restrictions and rejects anything outside them. The compiler cannot be constructed without an `AuthorizationContext`, so omitting the check is a type error. A startup assertion plus a router-enumeration test guarantees no route ships without a declared guard.

**15 · How is business schema access granted?** Business teams expose curated reporting views; the DBA grants `SELECT` on named objects to a dedicated `RPTAPP_READ` role; that role is granted to `RPTAPP`. No `ANY` privileges, no `DBA`, no DDL outside `RPTAPP`, no grants issued by the application. Only objects registered in `DATA_SOURCES` — after DataX verifies visibility via `ALL_TAB_PRIVS` — are usable by the visual builder. The whole grant surface is auditable with one dictionary query.

**16 · Where is Oracle JSON used?** Only for genuinely tree-shaped or open-ended structures that are always read and written whole and never drive an authorization decision: visual definitions, template filter trees / column selections / parameter values / sort specs / display prefs, and audit event details. Everything with foreign keys, uniqueness, indexed lookup, ordering semantics, or authorization relevance — columns, filter fields, operator allowlists, parameters, permissions — stays relational, because templates must reference columns by stable key with integrity and the compatibility engine must diff them in SQL. Storage is `CLOB` with an `IS JSON` check constraint, which works on 19c and 21c+ alike.

**17 · What deliberately stays outside Phase 1?** Scheduling and any job infrastructure, email, subscriptions, shared/team templates, charts and dashboards, calculated fields, row-level security, result caching, Redis, SSO/LDAP implementation (abstraction only), CSV export, cross-report joins, a mobile report designer, and any second database. Each is listed in the Future Roadmap with the trigger that would justify it.

## 55. Phase 0 — Environment and Technical Proof

**Objective.** Replace every environmental assumption with a measured fact, and produce a written findings document that gates the rest of the plan. No production code is written in this phase beyond throwaway probes in `tests/phase0/`.

**Prerequisites.** Access to the actual office Oracle instance (or a faithful copy), the target Windows server (or its specification), and **a corpus of 15–25 real existing production queries** supplied by the reporting team, chosen to include the ugliest ones.

**Tasks.**

*Oracle discovery.* Record version, edition, character set (`AL32UTF8` or not — affects `VARCHAR2` byte/char semantics), CDB/PDB topology and service name, listener host/port, `NLS_*` defaults, DB timezone, and whether `PLAN_TABLE` and `V$SESSION` are readable. Confirm whether Easy Connect works or a TNS alias is mandated.

*Driver validation.* With `oracledb` Thin mode, prove each of: basic connect; pool create/borrow/return/close with `poolMin/Max/Increment/Timeout`; named binds of every needed type including `DB_TYPE_DATE`, `DB_TYPE_TIMESTAMP_LTZ`, and large `NUMBER`; **bound integers in `OFFSET`/`FETCH NEXT`**; `executeMany` with `bindDefs` at 50,000 rows (record elapsed ms); `resultSet` + `getRows` paging; `toQueryStream()` over 500,000 rows with RSS sampled every second; `callTimeout` firing on a `DBMS_LOCK.SLEEP`-padded query; `connection.break()` producing `ORA-01013`; `sessionCallback` running `ALTER SESSION`; CLOB read as string and as stream; `connection.module/action/clientId` visible in `V$SESSION`; and `fetchAsString` per-column behaviour for high-precision numbers. **Record any failure with the exact error and decide Thin vs Thick explicitly.**

*GTT proof.* Create the three GTTs; insert 50,000 rows on connection A without committing; select from A (expect 50,000); borrow connection B from the same pool and select (expect 0) — this is the empirical demonstration of the session-affinity rule. Then run a representative report joined against the GTT and capture the execution plan and elapsed time with and without `DYNAMIC_SAMPLING`. Verify cleanup and that a returned connection carries no residual rows.

*SQL corpus analysis.* For each query in the corpus, mechanically test: does it wrap (`SELECT * FROM ( q ) WHERE 1=0` succeeds)? Does the describe run return usable, uniquely-named columns? Are all output types supported? Does an outer predicate on each candidate filter column execute correctly? Does the optimizer push the predicate (compare plans and timings with and without an outer filter)? Classify each query as **WRAP-clean**, **WRAP-with-performance-caveat**, **PLACEHOLDER-required**, or **unsupported**, and record why. This classification is the single most important Phase 0 output — it validates or invalidates the entire Mode B design. **Success threshold: ≥90% of the corpus is WRAP-clean or PLACEHOLDER-required (i.e. supportable); <75% forces a design review.**

*Scale probes.* Largest realistic report row count and width; time to first row vs. total; behaviour at `OFFSET 100000`; Excel generation of 500k rows measured for wall time, peak RSS, and file size.

*Platform.* Node LTS install on the Windows server; PM2 install and, critically, **auto-start after reboot via NSSM or pm2-installer — actually reboot the machine and verify**; available ports and firewall rules; antivirus interference on `node_modules` and log writes; server CPU/RAM/disk; VPN and Wi-Fi latency to the app and to Oracle; whether TLS certificates are available and who issues them.

*Identity.* Determine the intended long-term identity provider (AD/LDAP/SSO/local) and whether Phase 1 local auth is acceptable to the security team; confirm password policy expectations and audit retention requirements with compliance.

**Deliverable.** `docs/phase0-findings.md` with a table where **every** item is marked `VALIDATED`, `FAILED`, `WORKAROUND`, `DECISION REQUIRED`, or `DEFERRED`, each with evidence (command, output, timing) and an owner for anything unresolved. Plus `docs/sql-corpus-classification.md`.

**Verification checkpoint.** Thin-vs-Thick decided with written justification · GTT session behaviour empirically proven · corpus classification meets threshold · large-export memory profile within budget · server reboot brings PM2 and the app back automatically · all `DECISION REQUIRED` items have named owners and dates.

## 56. Phase 1 — Repository Foundation, Oracle Connectivity, Configuration

**Objective.** A running, observable, well-structured skeleton that connects to Oracle and serves a page.

**Prerequisites.** Phase 0 complete; Thin/Thick decided.

**Backend.** npm workspaces monorepo; TypeScript strict configs; ESLint + Prettier; Zod-based config module with semantic invariant checks and fail-fast startup; Pino logger with redaction paths and request-ID middleware; Express app with the asserted middleware order; the Oracle pool module with `sessionCallback`, statistics, and graceful shutdown; the `AppError` hierarchy, error code catalogue, Oracle error mapper, and error-handling middleware; `/health` and `/ready`; the migration runner with checksum tracking and advisory locking; the empty `packages/shared` with error codes and datatype enums.

**Frontend.** Vite + React + TS scaffold; Tailwind with the token layer; `AppShell`, `Sidebar`, `TopBar`, `PageHeader`; the first primitives (`Button`, `Input`, `Select`, `Badge`, `SurfacePanel`, `GlassPanel`, `EmptyState`, `ErrorState`, `LoadingState`); router with a placeholder dashboard; the API client with interceptors; TanStack Query provider; a health widget proving end-to-end connectivity.

**Database.** `RPTAPP` schema creation script; `SCHEMA_MIGRATIONS` table; `V0001` scaffolding validated by applying and re-applying.

**Security.** Helmet, CORS from configuration, body size limits, global rate limiter, `.env` git-ignored with `.env.example` committed, secret redaction verified by a log-inspection test.

**Performance.** Pool sizing derived from configuration invariants; `fetchArraySize` and `stmtCacheSize` set; startup ordering (pool before listen).

**Files.** `apps/api/src/{server,app,container}.ts`, `config/env.ts`, `middleware/*`, `oracle/{pool,errorMapper}.ts`, `domain/errors/*`, `routes/health.ts`, `database/migrate.ts`, `apps/web/src/{main,App,router}.tsx`, `components/*`, `styles/tokens.css`.

**Acceptance.** `npm run dev` starts both apps · `/health` reports Oracle up with pool stats · a bad `.env` produces a readable, itemized failure and exit 1 · `SIGINT` drains and closes the pool cleanly · logs are JSON with request IDs and no secrets · migrations apply idempotently.

**Checkpoint.** Unit tests for config parsing and error mapping; a manual Oracle-down test showing `/ready` returns 503 and `/health` reports the failure; lint, typecheck, and build all green in CI.

## 57. Phase 2 — RPTAPP Schema, Authentication, Users, Roles

**Objective.** Identity, sessions, RBAC, and the administration UI for them.

**Prerequisites.** Phase 1.

**Database.** `V0001` (users, roles, permissions, role_permissions, user_roles, user_sessions) with all indexes and constraints; `V0009` application settings; seeds `S0001` (three roles, the permission catalogue, role→permission mapping) and `S0002` (default settings); `bootstrap-admin.ts`.

**Backend.** `AuthProvider` interface + `LocalAuthProvider` (argon2id, dummy verify, lockout); `authService` (login, refresh with rotation and reuse detection, logout, logout-all, change password); JWT issue/verify; session repository; `authenticate` and `requirePermission` middleware; `userService` and `roleService` with last-admin protection and self-disable prevention; login and global rate limiters; `auditService` with redaction and out-of-transaction writes; auth/user/role routes, controllers, and shared Zod schemas.

**Frontend.** `LoginPage` with distinct error states; auth store hydrated from `/auth/me`; token refresh interceptor with single-flight and a session-expiry dialog; route guards by permission; permission-filtered sidebar; `UsersPage` (table, search, status filter, create/edit drawer, role assignment, disable/enable/unlock/reset/revoke with typed confirmation); `RolesPage` with the permission matrix; a change-password page and forced-change flow.

**Security.** Constant-shape login responses; lockout; hashed refresh tokens; `HttpOnly`/`SameSite=Strict`/`Secure` cookies; CSRF double-submit on the refresh endpoint; session revocation on disable, role change, and password change; every auth and admin action audited.

**Files.** `services/{authService,userService,roleService,auditService}.ts`, `middleware/{authenticate,authorize,csrf}.ts`, `repositories/{userRepo,roleRepo,auditRepo}.ts`, `features/auth/*`, `features/admin/{UsersPage,RolesPage}.tsx`.

**Acceptance.** Bootstrap admin can log in, is forced to change password, creates a user, assigns roles, disables an account (whose sessions die immediately) · five bad passwords lock the account for 15 minutes · access token expiry silently refreshes; refresh expiry routes to login with a preserved return path · a `USER`-role token receives 403 on every admin endpoint · all events appear in `AUDIT_EVENTS`.

**Checkpoint.** Consolidated auth + RBAC integration suite: the full role × endpoint matrix, lockout, refresh rotation and reuse detection, disabled-account rejection, last-admin protection, and audit completeness. One E2E: login → create user → disable → verify the disabled user cannot log in.

## 58. Phase 3 — Report Domain Model, Versioning, Permissions

**Objective.** Reports, immutable versions, lifecycle, and report-level authorization — the substrate both authoring modes build on.

**Prerequisites.** Phase 2.

**Database.** `V0002` data sources and columns; `V0003` categories, reports, report_versions (with the mode-fields check constraint and the one-published function-based unique index); `V0004` columns, filter fields, filter operators, parameters, lookup queries; `V0005` report permissions and column restrictions; `V0011` immutability triggers; `V0012` indexes; seed `S0003` categories.

**Backend.** `ReportVersionDef` domain model and mappers; `reportService` (CRUD, archive, favorites); `reportVersionService` (create draft, clone from published, replace draft definition, delete draft, one-draft-at-a-time enforcement); `publishService` (transactional supersede + publish + `CURRENT_VERSION_ID` update + audit; template revalidation hook added in Phase 8); `definitionHash`; version diff engine (`domain/versioning/diff.ts`); `permissionRepo` with the effective-grant query and the 60-second cached resolver with per-user epoch invalidation; `requireReportAccess` middleware; `dataSourceService` (list available from `ALL_TAB_PRIVS`, register, introspect, re-introspect with diff, deactivate); report, version, datasource, and permission routes.

**Frontend.** `ReportsAdminPage` (all reports, status, owner, current version); report detail with the version timeline and status transitions; permissions drawer (role and user grants with run/export/edit toggles); `DataSourcesPage` (available vs. registered, register wizard with column preview, re-introspect diff view); `ReportLibraryPage` shell reading permission-filtered published reports.

**Security.** Report-level grants enforced by middleware; column restrictions modelled; data-source registration verifies actual Oracle visibility rather than trusting input; immutability enforced at two layers and proven by test.

**Files.** `services/{reportService,reportVersionService,publishService,dataSourceService}.ts`, `repositories/{reportRepo,versionRepo,columnRepo,filterFieldRepo,parameterRepo,permissionRepo,dataSourceRepo}.ts`, `domain/versioning/{diff,hash}.ts`, `features/admin/{ReportsAdminPage,DataSourcesPage}.tsx`.

**Acceptance.** A report can be created, versioned, published, superseded, and archived through the full lifecycle · a published version cannot be mutated through any API path or direct repository call (trigger raises) · exactly one published version exists at all times, including under a concurrent double-publish attempt · a user without a grant cannot see the report in the library or fetch it by ID · registering a data source without a grant fails with a clear message.

**Checkpoint.** Integration suite covering lifecycle transitions, immutability (API and trigger), the one-published invariant under concurrency, the effective-permission matrix, and data-source registration including the negative case.

## 59. Phase 4 — Existing SQL Report Workflow

**Objective.** The mode that unlocks the organization’s existing reporting investment. Deliberately sequenced before the visual builder because it carries the higher risk and the higher immediate value.

**Prerequisites.** Phase 3; Phase 0 corpus classification.

**Backend.** SQL save-time validator (single statement, `SELECT`/`WITH` only, no trailing `;`, no `FOR UPDATE`, top-level `ORDER BY` warning via paren-depth scan, placeholder token rules, reserved bind-prefix check); the **describe-run service** (§18.5) with probe binds, `WHERE 1=0` wrapping, metadata extraction, unsupported-type rejection, duplicate/expression column detection, undeclared-bind detection, and per-filter-field referenceability probes; wrappability classification producing structured warnings; trusted-expression sanity validator for PLACEHOLDER filter expressions; column/filter-field/parameter metadata persistence with generated `COLUMN_KEY` and `RESULT_ALIAS`; `buildBaseQuery()` for both SQL sub-modes; a test-execution endpoint with a 100-row limit; describe-run rate limiting and auditing.

**Frontend.** `SqlBuilderPage`: opaque CodeMirror editor with Oracle highlighting and an “Insert `/* DATAX_FILTERS */`” action; filter-mode selector with plain-language explanation of WRAP vs PLACEHOLDER and an acknowledgement gate on PLACEHOLDER; Describe action with a diff-style result (new / removed / type-changed columns); Output Columns tab (label, datatype, format hint, selectable, default, sortable, sensitive, order); Filter Fields tab (expression, label, datatype, operator multi-select constrained to the datatype-legal set, case-insensitivity, large-input toggle, value source); Parameters tab (name, label, datatype, required, multi-value, default value/expression, UI control, validation rules, sensitivity); Limits tab; Warnings panel; Test panel with sample parameter values, timing, and a 100-row grid; Save Draft / Submit for Testing / Publish.

**Security.** SQL authoring gated on `report.create`; every save and describe run audited with the SQL hash; the SQL text is never returned to non-admin endpoints; probe execution respects the standard timeout and concurrency controls.

**Files.** `services/sqlReportService.ts`, `services/describeService.ts`, `domain/compiler/baseQuery.ts`, `domain/sql/{validator,wrappability,trustedExpression}.ts`, `features/builder-sql/*`.

**Acceptance.** An administrator pastes a real corpus query, runs Describe, accepts the discovered columns, declares three filter fields and two parameters, tests successfully, and publishes · a query with a trailing semicolon, a second statement, or an undeclared bind is rejected with a specific, actionable message · a PLACEHOLDER-mode save without the token is rejected · at least ten corpus queries complete this flow end-to-end.

**Checkpoint.** Integration tests running the entire Phase 0 corpus through save-validation and describe, asserting the classification matches the Phase 0 findings; unit tests for the validator and wrappability classifier; one E2E creating and publishing a SQL report.

## 60. Phase 5 — Visual Report Builder

**Objective.** Metadata-driven authoring for the straightforward majority of new reports.

**Prerequisites.** Phase 3 (data sources); Phase 4 established the shared metadata tabs, which are reused.

**Backend.** Visual definition Zod schema and persistence; alias generation (`T0..Tn`); join validation (INNER/LEFT only, equi-join on registered columns, ≤3 joins, no cycles); `sourceExpression` construction from validated parts; admin base-filter validation and bound-literal compilation; `buildBaseQuery()` for visual mode; column-key generation with cross-source de-duplication; default operator-set proposal by datatype; SQL preview endpoint with sample binds; test execution.

**Frontend.** `VisualBuilderPage` with a `Stepper`: **Source** (searchable registered sources, column preview, join rows with a condition builder) → **Columns** (two-pane transfer, per-column property drawer, drag ordering) → **Filters** (filterable selection, operator trimming, value source, case-insensitivity with a sargability note, large-input toggle) → **Parameters** (bound to a filter field with a fixed operator) → **Sorting** (default sort spec) → **Review** (read-only `SQLViewer`, Test with timing and 100 rows, Save/Submit/Publish).

**Security.** Every identifier originates from `DATA_SOURCE_COLUMNS`; aliases are generated; admin base-filter literals are bound; no free-text SQL entry exists anywhere in this mode.

**Files.** `services/visualReportService.ts`, `domain/compiler/visualBase.ts`, `domain/visual/{schema,joins,aliases}.ts`, `features/builder-visual/*`.

**Acceptance.** An administrator builds a report over `POLICY_VIEW` with one LEFT join, exposes five columns, marks three filterable with trimmed operator sets, adds a date parameter, previews correct parameterized SQL, tests, and publishes · a join to an unregistered source, a fourth join, or a non-equi condition is rejected · the previewed SQL contains no literal values.

**Checkpoint.** Compiler snapshot tests for visual base-query generation across zero/one/multi-join and with/without admin base filters; integration test building and publishing a visual report; one E2E covering the full builder flow.

## 61. Phase 6 — Query Compiler, Filter Tree, User Report Runner

**Objective.** The heart of the product: safe compilation of user intent, and the interface that captures it.

**Prerequisites.** Phases 4 and 5 (both base-query strategies exist).

**Backend.** The operator catalogue in `packages/shared` with SQL template functions; value coercion per datatype; relative-date bound computation against an injected clock; the filter tree Zod schema with depth/node refinements; semantic validation against the version; the authorization pass; the compiler pipeline (§21.2) with projection, filter compilation, sort building with `NULLS` placement and stable tie-breaker, pagination, bind-map assembly, SQL hashing, and the `assertNoUnexpectedLiterals` backstop; the execute endpoint (synchronous, pooled, no GTT yet); the count endpoint; the filter-field value endpoint backed by static lists and cached lookup queries.

**Frontend.** `ReportRunnerPage` with the collapsible configuration drawer; `ParameterForm` generated from parameter metadata with defaults and inline validation; `ColumnSelector` with checkboxes, drag ordering, select-all/none, and a search box; `FilterBuilder` / `FilterGroup` / `FilterCondition` / `FilterValueControl` with datatype-driven controls, `AND`/`OR` segmented controls, add/remove condition and group, nesting, and full keyboard and screen-reader support; `SortBuilder`; `ResultGrid` (virtualized, sticky header, resize, reorder, server-side sort, formatting, NULL rendering, CLOB truncation) with pagination and a status strip; `useRunnerStore`; run/cancel; the configuration-dirty indicator; inline error binding from `details[].path`.

**Security.** This is the phase where the injection suite becomes mandatory in CI. Every user-controllable field is fuzzed; every compiled statement is asserted bind-only.

**Files.** `domain/compiler/*`, `domain/operators/*`, `domain/filters/*`, `services/executionService.ts` (first cut), `features/runner/*`, `packages/shared/src/operators/catalogue.ts`.

**Acceptance.** A user runs a report with the exact example from the requirements (`BRANCH = Mumbai AND (STATUS = Active OR STATUS = Pending)`) and gets correct rows · selecting three of six columns produces a three-column `SELECT` (visual/WRAP) or a three-key row object (Node projection) · every operator works correctly for its datatypes against seeded data · requesting a non-exposed column, a disallowed operator, or an unknown field returns a specific 400/403 · deep pagination is stable.

**Checkpoint.** The full compiler snapshot matrix; the 60-payload injection suite; the operator × datatype correctness suite executed against real Oracle data; an authorization suite asserting compiler-level rejection independent of middleware; one E2E building a nested filter by keyboard alone and verifying results.

## 62. Phase 7 — Execution Engine, GTT, Performance Controls

**Objective.** Make execution robust, bounded, cancellable, and capable of tens of thousands of input values.

**Prerequisites.** Phase 6.

**Database.** `V0007` executions; `V0010` GTTs and their indexes.

**Backend.** `ExecutionSession` with the ownership invariant and the `AsyncLocalStorage` nested-acquisition guard; GTT preparation with batched `executeMany` + `bindDefs`; compiler support for `LARGE_LIST` semi-join and anti-join forms; the input upload endpoint with parsing, coercion, de-duplication, invalid reporting, TTL LRU, and memory bounds; three-layer timeouts; cancellation (endpoint, client disconnect, cross-worker polling); global/per-user/export concurrency semaphores with queue timeouts; execution recording (start/finish, status, duration, row count, truncation, GTT usage, SQL hash, error category); connection dropping after `break()` or unrecoverable errors; row-limit enforcement with truncation signalling; slow-execution warning logs; pool statistics on `/health`.

**Frontend.** `LargeInputDialog` (paste or file upload, live count, duplicate and invalid feedback, sample preview, apply-to-condition); a running-execution state with elapsed timer, periodic polite announcements, and a Cancel button; truncation and timeout notices with actionable guidance; concurrency-limit messaging with retry timing.

**Security.** Input values are never logged or persisted to audit; GTT rows are keyed by execution and deleted in `finally`; input sets are scoped to the uploading user; upload size and count caps enforced server-side.

**Files.** `oracle/{executionSession,sessionGuard,gtt}.ts`, `services/{executionService,inputService}.ts`, `domain/compiler/largeInput.ts`, `features/runner/LargeInputDialog.tsx`.

**Acceptance.** 50,000 pasted policy numbers filter a report in a single execution, with GTT ingestion under two seconds · a second connection cannot see another session’s GTT rows (proven by test) · a nested pool acquisition inside an execution throws · a long query is cancelled within a second and recorded as `CANCELLED` · exceeding concurrency returns 429 with retry guidance · a timeout is recorded as `TIMEOUT` with a helpful message and the connection is not leaked · pool statistics remain stable after 500 sequential executions.

**Checkpoint.** The Oracle integration suite: GTT same-session proof, 50k ingestion timing, timeout firing, `break()` cancellation, connection-leak detection over a soak of 500 executions, concurrency semaphore behaviour under 50 parallel requests, and RSS stability.

## 63. Phase 8 — Templates and Execution History

**Objective.** Let users save their questions and trust that reports evolving won’t silently corrupt them.

**Prerequisites.** Phases 6 and 7.

**Database.** `V0006` templates and favorites.

**Backend.** `templateService` (CRUD, duplicate, ownership enforcement, name uniqueness per user+report); template execution path (load, float to published version, compatibility check, compile, execute); the compatibility engine implementing the full §24.1 rule table with auto-repair and structured diagnostics; publish-time batch revalidation inside the publish transaction with the large-report threshold fallback; `MIGRATED` state handling and audit; execution history endpoints (own and admin-wide with filters); the retention script.

**Frontend.** `SaveTemplateDialog` (name, description, favorite); `TemplateLibraryPage` grouped by report with compatibility badges, run/edit/duplicate/delete, and search; `CompatibilityBanner` and the `INVALID` reconciliation dialog showing blockers alongside the preserved original configuration; template loading into the runner; dashboard widgets for recent templates and executions; user `HistoryPage`; admin `ExecutionsPage` with filters, a detail drawer, and the summary strip.

**Security.** Templates are strictly per-user in Phase 1 (no sharing); every access is ownership-checked server-side; running a template re-checks report permissions, because a grant may have been revoked since the template was saved.

**Files.** `services/{templateService,compatibilityService}.ts`, `domain/versioning/compatibility.ts`, `repositories/{templateRepo,executionRepo}.ts`, `features/templates/*`, `features/admin/ExecutionsPage.tsx`, `scripts/retention.ts`.

**Acceptance.** A user saves, reruns, edits, duplicates, and deletes templates · after an admin removes a column, the affected template shows `NEEDS_REVIEW`, opens with the column dropped and a clear banner, and runs correctly · after an admin adds a required parameter with no default, the template becomes `INVALID`, is blocked, and the reconciliation dialog explains exactly why · a `VALID` template silently advances to the new version and records a `TEMPLATE_MIGRATED` audit event · one user cannot read or run another user’s template by ID.

**Checkpoint.** A table-driven compatibility suite covering every row of §24.1 (each change type × each state × auto-repair correctness); integration tests for publish-triggered batch revalidation; ownership-enforcement tests; one E2E: save template → admin republishes with a removed column → user sees the banner, reconciles, saves.

## 64. Phase 9 — Excel Export

**Objective.** Large, correctly formatted, memory-safe exports.

**Prerequisites.** Phase 7.

**Backend.** `exportService` using `exceljs` `WorkbookWriter` with `useSharedStrings: false`; the Oracle query stream piped through a row mapper with `stream.pipeline`; typed cells with number and date formats; formula-injection neutralization; frozen bold header with autofilter and estimated column widths; filename generation and sanitization; the export row limit with an in-file truncation notice; the export concurrency semaphore; the export timeout; the single-use signed download-token endpoint; export audit events including row count, duration, and truncation; correct behaviour for errors before and after the first byte.

**Frontend.** Export button with a permission check (`CAN_EXPORT`); a pre-export confirmation showing the estimated row count and the limit when relevant; progress indication (indeterminate, since row count is unknown until complete) with a cancel affordance; a companion status poll so a mid-stream failure surfaces a real message rather than a silent broken download; post-export success toast with row count and duration.

**Security.** Export authorization is checked independently of run authorization; the download token is single-use, 60-second, execution-scoped, and signed; sensitive and restricted columns are excluded identically to the grid path; formula injection is neutralized; the filename is sanitized.

**Files.** `services/exportService.ts`, `routes/exports.ts`, `utils/streams.ts`, `features/runner/ExportButton.tsx`.

**Acceptance.** A 500,000-row export completes, opens correctly in Excel, has a frozen bold header with autofilter, right-aligned typed numbers with the configured format, correctly typed dates, and the user’s exact column order · Node RSS stays within budget throughout (measured) · a value beginning with `=` is neutralized · exceeding the limit produces a truncated file with a visible notice · a fourth concurrent export is rejected with 429 before any bytes are sent · export without `CAN_EXPORT` returns 403.

**Checkpoint.** Integration tests generating 1k / 100k / 500k row exports, reopening each with `exceljs` and asserting header text, cell types, number formats, row count, and truncation notice, while sampling RSS; a formula-injection test; a permission test; one E2E downloading and validating a file.

## 65. Phase 10 — Audit and Administration

**Objective.** Complete the audit surface and the administrative consoles; make the system explainable to a security reviewer.

**Prerequisites.** Phases 2–9.

**Database.** `V0008` audit events with indexes (already created earlier if convenient; formally completed here).

**Backend.** Audit coverage completion — a checklist test asserting that **every** event type in the §34.1 catalogue is emitted by at least one code path; the redaction function applied at the audit-service boundary; audit query endpoints with category/type/actor/target/date/outcome filters and pagination capped at 200; settings endpoints with type-aware validation and change auditing; the detailed admin health endpoint with pool and execution statistics; the retention script wired to Task Scheduler with documentation.

**Frontend.** `AuditPage` (dense opaque table, left filter panel, free-text target search, detail drawer with formatted JSON, copy-as-JSON); `SettingsPage` (grouped, typed editors, validation, change confirmation, effective-value display showing which layer supplied it); admin dashboard widgets (failure rate by report, slowest executions, active sessions count); the complete `ReportsAdminPage` with version diff view.

**Security.** Audit browsing requires `audit.view`; the audit table has no update or delete path in the application; sensitive parameter values remain excluded by default; the settings page cannot change security-critical values that are environment-only (JWT secret, Oracle credentials) — those are read-only and marked as such.

**Files.** `routes/admin.ts`, `services/settingsService.ts`, `features/admin/{AuditPage,SettingsPage}.tsx`.

**Acceptance.** Every catalogued event type appears in `AUDIT_EVENTS` after exercising the corresponding flow · no audit record contains a password, token, result row, or large-input value (asserted by a scanning test) · an administrator can answer “who ran which report against which columns last Tuesday” from the UI in under a minute · settings changes take effect without a restart and are audited.

**Checkpoint.** An audit-completeness integration test that exercises every major flow and asserts the expected event set; a redaction-scanning test over generated audit rows; an admin E2E covering audit filtering and a settings change.

## 66. Phase 11 — UI Polish, Accessibility, Hardening

**Objective.** Turn a working application into a product that feels designed and survives adversarial and careless use.

**Prerequisites.** Phases 1–10.

**Frontend.** A design-system audit removing every hard-coded color, spacing value, and radius; consistent empty, loading, error, and permission-denied states on every screen (a checklist per route); skeletons matching real layouts; the icon registry enforcing one glyph per concept; motion audit (nothing over 260ms, nothing looping, `prefers-reduced-motion` honoured); responsive verification at all four target resolutions plus the 1024px and 768px breakpoints; keyboard-navigation pass over the filter builder, column selector, result grid, and every dialog; focus-trap and focus-restoration verification; contrast audit; screen-reader pass with NVDA on the runner; `aria-rowcount` correctness under virtualization; automated axe checks added to the E2E suite; a global error boundary with a recovery action and the request ID.

**Backend hardening.** A rate-limit review across all endpoint classes; payload size limits verified per endpoint; a CSP tightening pass (nonce-based styles if feasible); dependency audit (`npm audit`, license review, removal of anything unused); an unhandled-rejection and uncaught-exception handler that logs `fatal` and exits so PM2 restarts cleanly; a chaos pass (kill Oracle mid-execution, exhaust the pool, disconnect the client mid-stream, send malformed JSON, send a 10MB body, send 200 concurrent executions) with defined, tested behaviour for each; verification that no error path leaks Oracle text or stack traces; a startup assertion that every route declares an authorization guard.

**Documentation.** `docs/user-guide.md`, `docs/admin-guide.md` (including the WRAP vs PLACEHOLDER decision guide with worked examples), `docs/sql-mode-contract.md`, `docs/operations.md`, `docs/architecture.md`, and the ADR set.

**Acceptance.** Every screen has a designed empty, loading, and error state · the filter builder is fully operable and comprehensible by keyboard and screen reader · axe reports no serious or critical violations on login, library, runner, and templates · every chaos scenario produces a categorized error, a clean log entry, and no leaked connection · no raw Oracle text reaches any client response.

**Checkpoint.** A design-system audit checklist signed off; the axe suite passing; the chaos suite passing; a connection-leak soak test; a documentation review.

## 67. Phase 12 — Deployment and Production Readiness

**Objective.** Get DataX running reliably on the internal Windows server, with a rehearsed operational story.

**Prerequisites.** Phase 11; the production Oracle schema and business grants in place.

**Tasks.** Production build and release-packaging script; server provisioning per `deploy/install-windows.md` (Node LTS, PM2, service account, directory layout, ACLs on `config\\.env`, firewall rule, antivirus exclusion request, optional TLS certificate installation); PM2 ecosystem file and Windows service registration via NSSM with a **verified post-reboot auto-start**; production migration run following the documented checklist with a pre-migration Data Pump export; the health-check Task Scheduler job; the retention Task Scheduler job; log rotation verification; a load test (50 concurrent users, mixed report execution and export, measuring p50/p95 latency, pool queue depth, and RSS) informing the final decision on fork vs cluster mode and on `MAX_CONCURRENT_EXECUTIONS`; a rollback rehearsal (deploy N, deploy N+1, roll back to N, verify); a backup restore drill into a staging schema; a UAT window with real administrators building real reports from the Phase 0 corpus and real users running them; a security review walkthrough against §43; an operations runbook covering restart, log locations, common Oracle errors and their meaning, how to read the execution history, and escalation.

**Acceptance.** DataX is reachable over LAN, Wi-Fi, and VPN · the server reboots and the application returns automatically without intervention · migrations, rollback, and restore have each been rehearsed successfully · the load test meets agreed targets with no connection leaks and stable memory · UAT sign-off from at least two administrators and five users · the operations runbook is complete and has been followed by someone who did not write it.

**Checkpoint.** A production readiness review covering: all Phase 0 `DECISION REQUIRED` items closed; all acceptance criteria in §73 demonstrated on the production server; backup, restore, and rollback rehearsed; security review signed off; monitoring and alerting confirmed working; and the support escalation path agreed.

## 68. End-to-End Example Flow

### Option A — Visual Builder

A Report Administrator opens **Report Administration → New Report**, names it `Customer Policy Report` (code `CUST_POLICY`), category *Policy*, and chooses **Visual Builder**. On the Source step she selects the registered view `POLICY_VIEW` (registered earlier by a System Administrator after the DBA granted `SELECT ON BUSINESS.RPT_POLICY_V TO RPTAPP_READ`). DataX assigns alias `T0`.

On Columns she exposes `CUSTOMER_NAME`, `POLICY_NO`, `PREMIUM`, `BRANCH`, `STATUS`, and `POLICY_DATE`, setting display labels, marking `PREMIUM` with format `#,##0.00`, and making all six selectable with the first five as default output. DataX generates column keys and result aliases.

On Filters she marks `BRANCH`, `STATUS`, `PREMIUM`, and `POLICY_DATE` filterable. For `BRANCH` she keeps `EQ`, `NEQ`, `IN`, `NOT_IN` and sets a lookup query for branch values. For `STATUS` she sets datatype `ENUM` with a static list of Active, Pending, Lapsed, Cancelled, and keeps `EQ`, `NEQ`, `ONE_OF`, `NOT_ONE_OF`. For `PREMIUM` she keeps the numeric defaults. For `POLICY_DATE` she keeps the date defaults. She adds an admin base filter `RECORD_STATUS = 'A'` — always applied, never visible to users. On Parameters she adds nothing. On Sorting she sets `POLICY_DATE DESC` as the default.

Review shows the generated SQL with `:ab0` for the base filter. She clicks **Test**, gets 100 rows in 0.4 seconds, then **Publish**. DataX creates version 1 as `PUBLISHED`, sets `CURRENT_VERSION_ID`, writes `REPORT_PUBLISHED` to the audit trail. She grants the `Branch Operations` role run and export access.

A user in that role opens **Report Library**, finds `Customer Policy Report`, and clicks Run. The runner loads with the default five columns. He unchecks `BRANCH` and `STATUS`, leaving `Customer Name`, `Policy Number`, `Premium`. In the filter builder he adds `Branch is Mumbai`, then adds a nested group, switches it to **ANY of**, and adds `Status is Active` and `Status is Pending`. He clicks Run.

The server authenticates, checks `CAN_RUN`, validates the tree against the version metadata, confirms every column and operator is permitted, compiles the SQL shown in §21.5, acquires a pooled connection (no GTT needed), executes with a 120-second `callTimeout`, fetches 51 rows to detect `hasMore`, returns 50 with column metadata, and records a `SUCCESS` execution plus a `REPORT_EXECUTED` audit event carrying the filter field keys and operators but no values.

He sorts by Premium descending (a server round-trip), pages to page 2, then clicks **Save as Template**, naming it `Active Mumbai Policies`. The template stores his three column keys in order, the filter tree JSON, the sort spec, and a pin to version 1.

Two weeks later the administrator adds a `POLICY_TYPE` column and republishes as version 2. The compatibility engine finds the template’s columns and filters all still present, marks it `VALID`, and advances its pin. The user opens **My Templates**, runs `Active Mumbai Policies`, gets fresh data from version 2, and exports 12,400 rows to `CUST_POLICY_Active_Mumbai_Policies_20260825_141203.xlsx` — streamed server-side, never buffered in his browser.

### Option B — Existing SQL

The same report exists as a 180-line production query with three CTEs, two analytic functions, and a `GROUP BY`. The administrator creates a new report, chooses **Existing SQL**, and pastes it. She removes the trailing semicolon (the validator flags it) and the top-level `ORDER BY` (the validator warns it is redundant). She leaves the mode as **WRAP**.

She clicks **Describe**. DataX executes `SELECT * FROM ( <her SQL> ) WHERE 1 = 0` with `NULL` probes for the two `:P_FROM_DATE` / `:P_TO_DATE` binds it detected, reads the metadata, and populates the Output Columns tab with `CUSTOMER_NAME (VARCHAR2→TEXT)`, `POLICY_NO`, `PREMIUM (NUMBER)`, `BRANCH`, `STATUS`, `POLICY_DATE (DATE)`. One column arrives as `PREMIUM*1.1` — DataX flags it as expression-derived and she adds an alias in the editor and re-describes.

On Filter Fields she declares `BRANCH`, `STATUS`, and `PREMIUM`, each with expression `BRANCH` / `STATUS` / `PREMIUM` (the base query’s output names) and the same operator sets as Option A. DataX probes each with a synthetic outer predicate and confirms all three are referenceable. It also notes that because the query uses a window function in the outer select, the optimizer may not push predicates into the inline view — a warning she accepts, since the inner result is only ~80,000 rows.

On Parameters she declares `P_FROM_DATE` and `P_TO_DATE` as required dates with default expressions `START_OF_MONTH` and `TODAY`, UI control `DATE`. She tests with the defaults, gets rows in 2.1 seconds, and publishes.

The user’s experience is **identical**. He sees the same runner, the same column checkboxes, the same filter builder, the same operators — and he supplies From Date and To Date at the top of the configuration drawer. He never sees a line of SQL.

### Convergence

At execution both reports produce a `ReportVersionDef` with the same shape. The compiler runs the same pipeline; the only divergence is one function:
 `// visual FROM "RPTAPP"."POLICY_VIEW" "T0" // sql / WRAP FROM ( <admin sql> ) "DX_BASE" ` 
Projection, filter compilation, sorting, pagination, binding, authorization, execution, streaming, export, auditing, templating, and version compatibility are byte-for-byte the same code. That convergence is the architectural payoff of §15.1, and it is why DataX can support both authoring modes without becoming two products.

## 69. Architectural Risks



#

Risk

Likelihood

Impact

Mitigation

Phase 0 validation



1

Existing SQL doesn’t wrap or has unusable column shapes

Medium

High — Mode B is the adoption promise

Describe-run validates before save; PLACEHOLDER as the escape hatch; classification threshold with a design-review trigger; documented limitations

**Yes** — run the full corpus through wrap + describe probes; require ≥90% supportable



2

Outer filters on admin SQL are semantically surprising (post-aggregate filtering)

Medium

Medium

Admin-facing warnings on aggregate/window columns; PLACEHOLDER mode for pre-aggregation filtering; admin guide with worked examples; test step before publish

Yes — test predicate behaviour on aggregating corpus queries



3

Outer filters on admin SQL are slow (no predicate pushdown)

Medium-High

Medium

Wrappability classifier warns; plan comparison in the Test panel; per-version timeout and row limits; PLACEHOLDER for hot reports; DBA consultation loop

Yes — compare plans and timings with/without outer predicates



4

Dynamic column selection surprises users (inner work still done)

Medium

Low

Documented; outer projection still cuts network cost; `projectionMode` recorded per execution for later tuning

Partially



5

Oracle performance on large business tables

Medium

High

Reporting views as the boundary; row limits; timeouts; deferred exact counts; index advisory notes; DBA review of every published report’s plan as a process step

Yes — run the largest realistic report



6

Huge result sets exhaust Node or browser memory

Low (mitigated)

High

Page-bounded grid; streaming export with `useSharedStrings:false`; RSS-asserted tests; `max_memory_restart`

Yes — 500k-row stream with RSS sampling



7

Large user input sets (50k values) are slow or fail

Medium

Medium

Typed GTTs; batched `executeMany` with `bindDefs`; optimizer statistics/hints; input caps; two-step upload with feedback

**Yes** — 50k ingestion timing and join plan



8

GTT session affinity violated by pooled connections

Medium

**Critical** — silently empty results

`ExecutionSession` owns the connection; `AsyncLocalStorage` guard throws on nested acquisition; `ON COMMIT PRESERVE ROWS`; explicit cleanup; a dedicated integration test proving cross-session invisibility

**Yes** — the two-connection proof



9

SQL injection

Low (by design)

Critical

Metadata-only identifiers; binds for all values; four-layer identifier safety; the 60-payload injection suite in CI; the final literal-assertion backstop

Design-reviewed; suite from Phase 6



10

Sensitive data exposure through columns or errors

Medium

High

`IS_SENSITIVE` + column restrictions applied in SQL *and* Node; reporting views hide PII at the source; sanitized errors; audit records field keys not values

Partially — review corpus for PII columns



11

Template incompatibility frustrates users

Medium-High

Medium

Full rule table with auto-repair; three explicit states with diagnostics; floating version binding; reconciliation UI preserving the original config; publish-time batch revalidation

No — design-level



12

Report versioning complexity or accidental mutation

Low

High

Immutability at two layers (repository predicates + triggers); one-published unique index; one-draft rule; forward-only clone-to-edit

No — tested in Phase 3



13

Concurrent executions exhaust the pool and lock out the UI

Medium

High

Global + per-user + export semaphores; `METADATA_RESERVE` connections; queue timeouts; pool stats on `/health`; load test in Phase 12

Yes — pool exhaustion probe



14

Windows server reliability (reboots, antivirus, service start)

Medium

High

NSSM service registration with a **verified reboot test**; PM2 restart policy with backoff; antivirus exclusions requested; health-check Task Scheduler job writing to the Event Log; stateless app so recovery is a redeploy

**Yes** — actually reboot the server



15

Authentication integration expectations change (AD/SSO mandated)

Medium

Medium

`AuthProvider` abstraction with external subject fields already in `USERS`; local auth is not entangled with authorization; early conversation with the security team

Yes — confirm the identity roadmap



16

Excel export performance or file validity at scale

Medium

Medium

Streaming writer, `useSharedStrings:false`, concurrency cap, long timeout, hard row limit, integration tests that reopen and assert generated files

Yes — 500k export timing and RSS



17

Oracle Thin mode lacks a required capability

Low-Medium

Medium

Comprehensive Phase 0 feature matrix; documented Thick fallback with a single config flag and `initOracleClient`

**Yes** — the driver validation matrix



18

Cluster mode breaks cancellation and pending-input affinity

Low (fork default)

Medium

Fork mode with one instance by default; DB-status polling for cross-worker cancellation implemented anyway; input spill-to-table designed if cluster is adopted

Deferred to Phase 12 load test



19

Admin authors an accidentally destructive or runaway query

Low

Medium

`RPTAPP` has `SELECT`-only grants (DML is impossible on business data); statement validator rejects non-`SELECT`; timeouts and row limits; test-before-publish; full audit

Yes — verify grants are read-only



20

Scope creep toward BI (charts, dashboards, scheduling)

High

Medium

Explicit non-goals; Future Roadmap as the intake queue; phase acceptance criteria as the contract

n/a


## 70. Assumptions

The organization’s business data is in Oracle 19c or later and will remain so. A dedicated `RPTAPP` schema can be created, and a DBA is available to grant `SELECT` on approved objects to an `RPTAPP_READ` role. Business teams can produce or already have reporting views suitable as a security boundary, or will accept direct table grants with sign-off. Report administrators are trusted staff who already have legitimate query access to the data they will expose, and it is acceptable for them to author SQL that executes as `RPTAPP`. End users are internal, authenticated, and non-adversarial but must nonetheless be technically prevented from reaching data they are not granted. Phase 1 local authentication is acceptable to the security team, with AD/SSO deferred. The deployment target is a single internal Windows server; horizontal scaling is not required. Expected concurrency is on the order of tens of simultaneous users, not thousands. Users work on desktop browsers (current Chrome or Edge). Report result freshness matters more than latency, so caching results is unnecessary. Scheduling is genuinely deferrable. Oracle Instant Client installation is undesirable but not impossible if Thin mode proves insufficient. A representative corpus of existing queries will be supplied before Phase 4 begins. Backup of the Oracle database is an existing DBA responsibility onto which `RPTAPP` can be added.

Each assumption that proves false has a defined consequence: an Oracle version below 12.1 forces a pagination rewrite and Thick mode; refusal to grant a dedicated schema blocks the project; an adversarial-user threat model would require row-level security in Phase 1; and a corpus that fails the wrappability threshold triggers a design review of Mode B before implementation continues.

## 71. Open Decisions



#

Decision

Options

Owner

Needed by



1

Thin vs Thick oracledb mode

Thin (preferred) / Thick if a Phase 0 gap appears

Tech lead

End of Phase 0



2

Business data exposure boundary

Curated reporting views (preferred) / direct table grants with sign-off

DBA + data owners

Phase 3



3

Password hashing algorithm

argon2id (preferred) / bcrypt if the native build fails on the target server

Tech lead

Phase 2



4

Identity provider roadmap

Local only for Phase 1 / AD or SSO in Phase 2 of the product

Security team

Phase 0 (informational), Phase 2 (commitment)



5

Audit retention period

7 years (assumed) / per compliance policy

Compliance

Phase 10



6

PM2 fork vs cluster

Fork ×1 (default) / cluster ×N after load testing

Tech lead

Phase 12



7

TLS termination

Node-native with an internal certificate / enterprise proxy or IIS ARR

Infrastructure

Phase 12



8

Whether `SYS_ADMIN` implicitly gains run access to all reports

No (default, honest permission model) / yes via setting

Product owner + security

Phase 3



9

Application timezone and week-start for relative date operators

Organization default (assumed `Asia/Kolkata`, week starts Monday)

Product owner

Phase 6



10

Maximum large-input value count

50,000 (assumed) / adjusted after Phase 0 timing

Tech lead

Phase 7



11

Whether report definitions require an approval step before publish

No in Phase 1 (publisher permission is the control) / add a reviewer workflow later

Product owner

Phase 3



12

CSV export alongside XLSX

Deferred / add if UAT demands it

Product owner

Phase 9


## 72. Future Roadmap

**Near-term candidates (Phase 2 of the product).** Report scheduling with email delivery — implemented with `node-cron` in a dedicated PM2 process writing to a `SCHEDULED_JOBS` table, escalating to BullMQ + Redis only if genuine distributed queuing is required, which for an internal reporting tool it almost certainly is not. Shared and team templates, requiring a template visibility model and a sharing permission. CSV export, trivially added on the existing stream. Report subscriptions. Richer Oracle metadata discovery in the visual builder (foreign-key-suggested joins from `ALL_CONSTRAINTS`). SSO or LDAP via the existing `AuthProvider` abstraction, with group-to-role mapping.

**Medium-term.** Calculated/derived columns in the visual builder using a constrained, whitelisted expression grammar (a small, deliberate parser for a tiny language — explicitly *not* a general SQL parser). Charts and simple dashboards composed from existing reports. Row-level security driven by user attributes injected as bind parameters into admin-authored predicates. Advanced Excel formatting (conditional formats, grouping, multiple sheets). Report favorites and usage analytics built as DataX reports over `REPORT_EXECUTIONS`. A saved-configuration diff view so users can see what changed between template versions.

**Speculative, requiring real justification.** Result caching (only if identical heavy reports are demonstrably re-run frequently, and only with permission-aware cache keys). Read replica or reporting-database routing. Cross-report joins. A semantic layer. Horizontal scaling with sticky sessions or externalized pending inputs.

**Permanently out of scope.** Multi-database support, arbitrary user SQL execution, a general-purpose SQL AST engine, and becoming a BI platform. If those are needed, the organization should buy a BI product; DataX’s value is precisely that it is not one.

## 73. Final Acceptance Criteria

### Administrator

Can create, disable, unlock, and reset passwords for users; assign and revoke roles; register Oracle data sources after DBA grants and see introspected columns. Can create a visual report by selecting an approved view, exposing columns with labels and datatypes, marking columns filterable with trimmed operator sets, defining parameters and default sorting, previewing the generated parameterized SQL, testing it, and publishing it. Can create a SQL report by pasting an existing production query, running Describe to discover output columns, declaring filterable fields and parameters, choosing WRAP or PLACEHOLDER mode with understood consequences, testing, and publishing. Can edit a published report, which creates a new draft version, and republish it, superseding the old version without mutating it. Can grant run, export, and edit permissions to roles and users. Can view report and version history with diffs, archive versions and reports, and browse the full audit trail and execution history with filtering.

### User

Sees only reports they have been granted. Opens a report and sees its description, parameters, available columns, and available filter fields — never SQL. Selects and reorders output columns. Builds filters with datatype-appropriate operators, combines them with AND and OR, and creates nested groups. Supplies large input sets of tens of thousands of values by paste or file. Enters parameters with sensible defaults. Sorts by permitted columns. Runs the report and sees paginated, correctly formatted results with row counts and timing. Cancels a long-running execution. Exports results to a correctly formatted Excel file that downloads without loading into browser memory. Saves the configuration as a named template; reruns, edits, duplicates, and deletes templates. Is told clearly and actionably when a report change affects a template, and can reconcile it. Reviews their own execution history.

### System

Generates Oracle SQL exclusively from validated metadata and binds every user-supplied value, with no code path from request data into SQL text. Enforces permissions independently at the API boundary and inside the query compiler, and denies unauthorized column, field, operator, and sort access even when the request bypasses the UI. Passes a hostile-payload injection suite covering every user-controllable input. Handles large results without exhausting browser or Node memory, verified by measurement. Handles large inputs through Oracle Global Temporary Tables with proven single-session affinity and guaranteed cleanup. Enforces row limits, query timeouts, export limits, and concurrency limits, and reports each condition with a clear, safe message. Recovers cleanly from Oracle unavailability, query timeouts, client disconnects, and cancellations without leaking connections. Audits every meaningful event without ever recording passwords, tokens, result rows, or raw input values. Emits structured logs with request and execution correlation, and exposes `/health` and `/ready`. Runs reliably on an internal Windows server under PM2, restarts automatically after a reboot, shuts down gracefully, and can be deployed and rolled back by following a written, rehearsed procedure. Stores all state in Oracle, requires no MongoDB, PostgreSQL, Redis, or Nginx, and contains no SQL parser.
