# UI Design Specification — Internal Oracle Reporting Platform

**Document status:** Design system and UI/UX implementation specification  
**Purpose:** Provide a coding AI with a precise visual and interaction specification for building the Report Portal so the finished application looks deliberately designed, premium, coherent, and production-grade rather than “vibe coded.”  
**Primary visual reference:** The supplied reference image is inspiration for **color, typography, atmosphere, glass/material treatment, spacing, and polish only**. Do **not** copy its dashboard/card layout.

---

## 1. Design North Star

The product should feel like a **premium enterprise analytics product**: calm, precise, sophisticated, slightly futuristic, and extremely usable.

The visual language should communicate:

- trust
- control
- clarity
- data quality
- premium craftsmanship
- modern enterprise software

It must **not** look like:

- a generic Bootstrap admin panel
- a template marketplace dashboard
- a dense database management console
- a neon/cyberpunk “AI” product
- an over-glassed Dribbble concept that becomes difficult to use
- a collection of AI-generated cards with arbitrary gradients

### Core principle

> **Use visual richness in the environment and chrome; use visual restraint where users read or manipulate data.**

The report table, forms, SQL editor, and permission matrices must remain highly legible. Ambient gradients and glass surfaces create depth around those functional surfaces rather than competing with them.

---

# 2. Visual Identity

## 2.1 Overall aesthetic

Target the combination of:

**Soft editorial UI + premium SaaS + subtle glassmorphism + restrained futuristic detail.**

The application should feel expensive without looking decorative.

The visual hierarchy should come from:

1. typography
2. spacing
3. surface layering
4. restrained color
5. interaction states
6. subtle motion

—not from giant cards, oversized gradients, or visual noise.

---

# 3. Color System

Use semantic design tokens rather than raw hex values inside components.

The exact tokens below are starting values and may be tuned slightly during visual QA, but component authors must never introduce ad-hoc colors for individual screens.

## 3.1 Canvas

| Token | Suggested value | Usage |
|---|---|---|
| `canvas` | `#F7F8FC` | Main application background |
| `canvas-soft` | `#FAFAFD` | Secondary page zones |
| `surface` | `#FFFFFF` | Opaque functional surfaces |
| `surface-subtle` | `rgba(255,255,255,.72)` | Soft surfaces |
| `surface-glass` | `rgba(255,255,255,.56)` | Glass chrome/overlays |
| `surface-glass-strong` | `rgba(255,255,255,.72)` | More readable glass |

The background should never be a flat clinical white.

## 3.2 Text

| Token | Suggested value | Usage |
|---|---|---|
| `text-primary` | `#202236` | Primary headings/body |
| `text-secondary` | `#646981` | Secondary information |
| `text-muted` | `#8A90A6` | Captions/metadata |
| `text-disabled` | `#B4B8C7` | Disabled states |
| `text-on-accent` | `#FFFFFF` | Accent buttons |

Avoid pure `#000000` except where a specific accessibility test proves it is necessary.

## 3.3 Accent palette

Primary accent is a **soft periwinkle / indigo-blue**.

| Token | Suggested value |
|---|---|
| `accent-50` | `#F2F3FF` |
| `accent-100` | `#E9EBFF` |
| `accent-200` | `#D9DDFF` |
| `accent-300` | `#B9C0FF` |
| `accent-400` | `#929EFF` |
| `accent-500` | `#6F7CF6` |
| `accent-600` | `#5967E8` |
| `accent-700` | `#4652C9` |

Use accent 500–600 sparingly. Most UI surfaces should live in 50–300.

## 3.4 Ambient colors

Use blurred ambient background shapes with extremely low opacity:

- lavender
- violet
- pale pink
- cool blue

Suggested ambient colors:

```text
#C8C6FF
#D9C8FF
#FFD7EA
#C8E4FF
```

Do not use these colors directly for text or dense UI.

## 3.5 Status colors

Status colors should be slightly desaturated and sophisticated.

| Status | Token family |
|---|---|
| Success | muted emerald |
| Warning | warm amber |
| Error | soft coral/red |
| Info | accent blue |
| Neutral | slate gray |

Status should usually appear as:

- small badge
- dot + label
- icon + label
- subtle tint

not as large blocks of saturated color.

---

# 4. Background Atmosphere

The application background is one of the strongest parts of the visual identity.

## 4.1 Ambient gradient system

Create 2–3 huge blurred gradient forms positioned around the viewport edges.

Example composition:

```text
          soft lavender
               ◯
          ╱           ╲
   blue ◯               ◯ pale pink

       MAIN CONTENT AREA

              ◯
         soft violet
```

Rules:

- opacity approximately 6–10%
- heavy blur
- large size, typically 25–50vw
- never behind dense table text at high contrast
- mostly static
- no obvious moving blobs
- no rainbow gradients

The result should be perceived as **atmosphere**, not as an illustration.

## 4.2 Depth layers

Use a consistent hierarchy:

```text
Layer 0 — canvas
Layer 1 — ambient gradients
Layer 2 — application chrome
Layer 3 — functional surfaces
Layer 4 — overlays / dialogs
Layer 5 — transient feedback
```

Never mix arbitrary z-index values. Define a small elevation/z-index scale.

---

# 5. Typography

## 5.1 Primary typeface

**Inter** is the primary UI typeface.

Self-host it. Do not rely on a remote font CDN in production.

Use only these weights unless a specific component has a documented exception:

- 400 — regular
- 500 — medium
- 600 — semibold

Avoid excessive bold typography.

## 5.2 Secondary typeface

Use **JetBrains Mono** only for:

- SQL
- technical identifiers
- execution IDs
- hashes
- debug/technical metadata

Do not use monospaced type for normal UI labels.

## 5.3 Type scale

| Token | Size | Weight | Line height | Typical use |
|---|---:|---:|---:|---|
| `display` | 32px | 600 | 40px | Major page title |
| `h1` | 26px | 600 | 34px | Page heading |
| `h2` | 20px | 600 | 28px | Section heading |
| `h3` | 16px | 600 | 24px | Panel heading |
| `body` | 14px | 400 | 22px | Main UI text |
| `body-strong` | 14px | 500 | 22px | Emphasis |
| `small` | 13px | 400 | 20px | Secondary info |
| `caption` | 12px | 400 | 18px | Metadata |
| `data` | 13px | 400 | 20px | Result values |
| `code` | 13px | 400 | 20px | SQL/technical |

## 5.4 Number typography

For tables and metrics:

- use tabular numerals
- use slashed zero where appropriate in technical/ID contexts
- keep decimal alignment consistent
- avoid oversized KPI typography unless genuinely useful

---

# 6. Layout System

## 6.1 Desktop-first

The primary target is an office desktop/laptop.

Mobile phones are not a Phase 1 target.

The minimum intended productive viewport is approximately 1280×720.

Support down to ~1024px gracefully, but do not destroy the desktop composition to optimize for mobile.

## 6.2 Main shell

```text
┌───────────────┬───────────────────────────────────────────────┐
│               │ Top Bar                                      │
│   Sidebar     ├───────────────────────────────────────────────┤
│               │                                               │
│               │ Main Content                                  │
│               │                                               │
│               │                                               │
└───────────────┴───────────────────────────────────────────────┘
```

Recommended desktop widths:

- Sidebar: 248px
- Content max width: 1440–1600px where appropriate
- Standard page horizontal padding: 28–40px
- Dense data views may use a wider content frame

Do not center every screen into a narrow marketing-style column.

---

# 7. Sidebar

The sidebar is a major visual anchor.

## 7.1 Appearance

Use a restrained glass surface:

- translucent white
- backdrop blur
- 1px translucent border
- very soft shadow
- rounded outer edge where visually appropriate

The sidebar should feel like a **physical translucent pane**, not like a colored rectangle.

## 7.2 Navigation structure

Use logical sections:

```text
Workspace
  Dashboard
  Reports
  Templates

Administration
  Users
  Permissions
  Audit

System
  Settings
```

Only show navigation the current user has permission to access.

## 7.3 Active navigation state

Do NOT use a giant filled pill.

Preferred:

- subtle accent tint
- thin/soft left accent indicator
- icon slightly stronger
- label semibold
- gentle background transition

Example concept:

```text
┌────────────────────────┐
│  ◉  Reports            │  ← subtle tinted surface
└────────────────────────┘
```

## 7.4 Icons

Use one consistent icon family throughout the product.

Recommended: Lucide icons.

Rules:

- 18–20px standard nav icons
- 16px compact icons
- stroke style only
- same stroke weight throughout
- never mix icon families
- never use emojis as UI icons

---

# 8. Top Bar

The top bar should be quiet and useful.

Recommended elements:

```text
Page title / breadcrumb                         User menu
```

Optional:

- global search
- running execution indicator
- notification indicator

Do not turn the top bar into a second navigation system.

It can use the same glass material as the sidebar.

---

# 9. Glassmorphism Specification

Glass is a **selective material**, not a default surface for everything.

## 9.1 Glass recipe

Typical glass surface:

```css
background: rgba(255, 255, 255, 0.55);
backdrop-filter: blur(18px) saturate(135%);
-webkit-backdrop-filter: blur(18px) saturate(135%);
border: 1px solid rgba(255, 255, 255, 0.58);
box-shadow: 0 14px 40px rgba(56, 61, 92, 0.08);
```

Tune opacity/blur to maintain readability.

## 9.2 Use glass for

- sidebar
- top navigation
- dialogs
- drawers
- dropdown menus
- popovers
- filter bars
- floating action bars
- status overlays
- toast notifications
- selected configuration panels

## 9.3 Do NOT use glass for

- report result tables
- audit tables
- user tables
- SQL editor body
- ordinary text inputs
- password fields
- dense forms where contrast matters

Functional surfaces should generally be opaque.

## 9.4 Fallback

Every glass surface must provide an opaque fallback when `backdrop-filter` is unavailable.

The fallback must still look intentional.

---

# 10. Surface and Elevation System

Use a small number of elevations.

### Elevation 0
Flat canvas.

### Elevation 1
Subtle functional surface:

- thin border
- almost no shadow

### Elevation 2
Raised panel:

- soft shadow
- slightly brighter surface

### Elevation 3
Overlay:

- glass or opaque dialog
- stronger shadow
- backdrop scrim

### Elevation 4
Transient overlay/toast/popover.

Avoid deep, dark shadows.

The design should feel **softly elevated**, not floating 20px above the page.

---

# 11. Borders and Radii

## 11.1 Border

Default border:

- 1px
- low contrast
- slightly cool tint

Avoid visible dark outlines around every object.

## 11.2 Radius scale

Recommended:

```text
radius-xs   6px
radius-sm   8px
radius-md   12px
radius-lg   16px
radius-xl   20px
radius-2xl  24px
```

Use larger radii for major shells and overlays.

Use smaller radii for inputs, buttons, and tables.

Do not make every object 24px rounded.

---

# 12. Buttons

Buttons must have clear hierarchy.

## Primary

Use the accent color, not a gradient.

```text
[ Run Report ]
```

- solid accent background
- white text
- subtle hover lift or brightness change
- focus ring

## Secondary

```text
[ Save Template ]
```

Use:

- transparent or soft surface
- accent or primary text
- subtle border

## Tertiary

For lightweight actions:

```text
Cancel   Reset   View details
```

Minimal visual weight.

## Destructive

Use a muted red/coral semantic style.

Never use bright red purely for decoration.

## Button rules

- minimum 36px height for standard actions
- 40–44px for primary actions
- consistent icon placement
- icon + label for important actions
- icon-only only for universally understood controls and always provide tooltip/title

Avoid pill-shaped buttons everywhere.

---

# 13. Inputs and Form Controls

Inputs should generally be **opaque and calm**.

Recommended structure:

```text
Label
Optional helper text
┌─────────────────────────────────────┐
│ Value                         ▾      │
└─────────────────────────────────────┘
Validation/help text
```

Rules:

- 40–44px standard input height
- clear focus ring
- visible label
- no placeholder-only labels
- helper text below when needed
- error text below the field
- required indicator consistent throughout

Do not use glass inside every field.

The field should appear recessed or solid against the softer environment.

---

# 14. Data Tables

Tables are one of the most important components in the application.

## 14.1 Core principle

**The table must look calmer than the surrounding UI.**

Use:

- opaque white/light surface
- subtle outer border
- horizontal dividers only where useful
- minimal vertical dividers
- clear row hover
- sticky header when appropriate
- compact but breathable rows

Do NOT use glass rows.

## 14.2 Header

Header typography:

- 12–13px
- medium weight
- muted but clear
- optional sort icon

Do not use huge dark table headers.

## 14.3 Row height

Target approximately 44–52px depending on density.

## 14.4 Hover

Very subtle accent-neutral tint.

No dramatic row animation.

## 14.5 Selected rows

Use a thin accent edge or subtle tint rather than saturated fills.

## 14.6 Numeric data

Right-align numbers where appropriate.

Dates should use a consistent locale format configured by the product.

Long text should truncate with tooltip/detail access.

---

# 15. Report Runner

This is the most important end-user screen.

It must prioritize clarity over decorative dashboard behavior.

## 15.1 Structure

```text
Breadcrumb / Report category

Report title
Short description

┌────────────────────────────────────────────────────────────┐
│ Parameters                                                 │
│                                                            │
│ Branch          From date         To date                  │
│ [ Mumbai ▾ ]    [ 01/08/26 ]      [ 24/08/26 ]           │
│                                                            │
│ Output columns                                             │
│ [✓] Customer Name   [✓] Policy No   [ ] Policy Type      │
│ [✓] Premium         [ ] Branch      [✓] Policy Date       │
│                                                            │
│ Saved template: [ Mumbai Daily ▾ ]                        │
│                                                            │
│                           [ Save Template ] [ Run Report ] │
└────────────────────────────────────────────────────────────┘
```

This is an interaction model only; do not literally copy the ASCII layout.

## 15.2 Column selector

Use a clean two-state selection list.

Features:

- search/filter if columns > 12
- select all
- clear all
- show selected count
- disabled columns clearly explained
- drag reorder only if report supports user-defined order

## 15.3 Running state

When a report is running, do not freeze the page.

Show:

- execution status
- elapsed time
- report name
- parameter summary without exposing sensitive values
- cancel button when supported

Use a refined progress indicator rather than an indefinite generic spinner wherever possible.

Example:

```text
Running Policy Report
03.8 seconds elapsed
Preparing results…

[ Cancel ]
```

## 15.4 Completed state

Show a compact summary:

```text
18,342 rows · 3.4 sec · Version 7
```

Then the results table.

---

# 16. Results View

The results area should feel like a high-quality analytics workspace.

Header:

```text
Results                                  Export ▾
18,342 rows · 3.4 sec
```

Then:

- sticky header
- virtualized rows if necessary
- column sorting
- readable numeric alignment
- empty state
- truncated result warning if max_rows was hit

Do not hide important result metadata in tooltips.

### Export control

Use a compact split action:

```text
[ Export ▾ ]
```

Options:

- Excel (.xlsx)
- CSV

Show when an export is large or long-running:

```text
Preparing Excel…
```

Do not make export feel like a separate product.

---

# 17. Admin Report Designer

This is the primary “wow” screen of the application.

It should feel like a polished professional configuration studio.

## 17.1 Five-step flow

```text
1 SQL
   ↓
2 Analyze
   ↓
3 Columns
   ↓
4 Parameters
   ↓
5 Test & Publish
```

Use a horizontal stepper on desktop.

The stepper should be subtle, not a giant colorful progress bar.

## 17.2 SQL step

Use an opaque, editor-like surface.

Features:

- monospace font
- line numbers
- syntax highlighting
- line/column error markers
- resize handle
- clear Analyze action
- character/size indicator if applicable

The SQL editor must look like a serious developer tool embedded inside a premium product.

Do not wrap the editor in glass.

## 17.3 Analysis step

Show a prominent classification:

```text
✓ Fully understood
```

or:

```text
! Requires review
```

Then list reasons.

Never show a raw JSON dump to the admin.

Advanced technical metadata can live behind an expandable “Technical details” panel.

## 17.4 Column configuration

Each column should feel like a configurable object, not a database record.

Recommended row:

```text
⋮⋮  Customer Name     STRING     [display name]   👁  □ selectable
```

Show:

- drag handle
- Oracle name
- display name
- type badge
- formatting
- visible
- user selectable

Avoid enormous configuration cards for every column.

Use a dense, polished list.

## 17.5 Parameter configuration

Parameter cards may be slightly richer than column rows because parameters have more configuration.

Each card can contain:

- parameter label
- bind name as muted technical metadata
- type
- required
- default
- control
- lookup settings
- preview

Use progressive disclosure for advanced options.

Do not show every possible setting simultaneously.

---

# 18. User Administration

The Users screen should feel like a product area, not a raw database table.

Toolbar:

```text
Users
Manage application access and roles

[ Search users... ]    [ Status ▾ ] [ Role ▾ ]   [ + Create User ]
```

User table:

- avatar/initials
- display name
- username
- role badges
- auth source
- status
- last login
- actions

Use a drawer or modal for creation/editing.

The drawer should use glass treatment because it is an overlay, but its fields should remain opaque.

---

# 19. Version History

Make version history visual.

Use a vertical timeline:

```text
● Version 7   Published      Today 14:22
│
● Version 6   Superseded     Yesterday 09:12
│
● Version 5   Superseded     12 Aug
```

Each version shows:

- version number
- status
- author
- timestamp
- SQL hash short form
- column count
- parameter count
- classification

Provide:

- View
- Compare
- Create Draft from Version

Do not make version history another dense CRUD table unless there are many versions; the timeline is the default presentation.

---

# 20. Audit Viewer

Audit is operational, so it can be denser than the main user experience.

Use:

- filter bar
- event type
- actor
- report
- date range
- outcome

Table columns:

- timestamp
- actor
- event
- entity
- report/version
- result

Clicking a row opens a detail drawer.

The detail drawer may use glass.

The underlying audit table must remain opaque.

---

# 21. Dashboard

Do not copy the supplied reference's dashboard layout.

The Dashboard should be a **calm launchpad**.

Content should include:

For users:

- recently used reports
- saved templates
- recent executions
- favorite reports if implemented

For admins:

- reports requiring review
- recent report changes
- execution health
- user/admin activity

Avoid an arbitrary collection of 12 KPI cards.

The dashboard exists to help users **get somewhere quickly**.

---

# 22. Cards and Panels

Cards are allowed, but they are not the visual identity.

Use cards when they group related controls or information.

Avoid:

```text
[ giant rounded card ]
[ giant rounded card ]
[ giant rounded card ]
```

for every screen.

Prefer:

- sectioned pages
- quiet panels
- split layouts
- inline configuration rows
- timeline views
- focused drawers
- toolbars

The reference image informs the **material language**, not the component inventory.

---

# 23. Motion Design

Motion should make the interface feel engineered, not animated for decoration.

## 23.1 Timing

Recommended:

- hover: 120–160ms
- button feedback: 140–180ms
- panel: 180–240ms
- modal/drawer: 220–280ms
- page transition: 180–240ms

Use easing such as:

```text
cubic-bezier(0.2, 0.8, 0.2, 1)
```

## 23.2 Use motion for

- sidebar expansion
- drawer opening
- modal entrance
- dropdown appearance
- tab/step transitions
- result loading
- execution status changes
- toast entry/exit
- subtle hover elevation

## 23.3 Do not use motion for

- every card
- every row
- continuous gradient movement
- unnecessary parallax
- decorative floating elements

Respect `prefers-reduced-motion`.

---

# 24. Loading States

Never use a blank screen + spinner.

Use contextual skeletons for:

- tables
- panels
- report configuration
- dashboard content

For report execution, use a status-specific loading state:

```text
Preparing report
Connecting to data source
Running report
Fetching results
```

Only show stages that are actually measurable/known. Otherwise use a single honest state.

---

# 25. Empty States

Empty states should explain the next action.

Bad:

> No data.

Good:

> No saved templates yet.  
> Save a report configuration after your first run.

Keep empty-state illustrations extremely subtle or omit them.

The interface should not look like a marketing site.

---

# 26. Error States

Use the product's error envelope and convert technical errors into actionable language.

Example:

```text
Report could not be executed

The report exceeded its configured execution time.
Try narrowing the date range or selecting a smaller input set.

Execution: EXE-8F3A1

[ Try Again ]
```

Technical details can be expandable for admins.

Never dump a raw Oracle stack trace into the normal UI.

---

# 27. Dialogs and Drawers

Use dialogs for:

- confirmation
- short forms
- destructive actions
- publish confirmation

Use drawers for:

- user details
- audit details
- configuration previews
- report/version details

Avoid nested modal-on-modal patterns.

Every overlay must have:

- focus management
- escape handling
- clear title
- close affordance
- click-outside behavior only where safe

---

# 28. Report Execution Status UX

Execution statuses should have a coherent language across the product.

```text
PENDING      neutral
QUEUED       blue/soft indigo
RUNNING      accent + subtle motion
SUCCEEDED    muted green
FAILED       muted red
CANCELLED    muted gray
```

Use the same status component everywhere:

- execution list
- report runner
- dashboard
- audit viewer

Do not create separate visual treatments for the same state.

---

# 29. Microcopy

The product should use confident, concise language.

Prefer:

- Analyze query
- Publish version
- Run report
- Save template
- Create user
- Grant access
- Re-run
- Export Excel

Avoid:

- magical
- AI-powered magic
- unleash
- turbo
- awesome
- smart magic
- “Oops!”

This is enterprise reporting software. Language should feel professional.

---

# 30. Admin vs User Visual Differentiation

Do not create completely different themes for admin and user.

Use the same design system.

Admin screens can be:

- denser
- more technical
- richer in metadata

User screens should be:

- simpler
- calmer
- more task-oriented

This should be a **density difference**, not a brand difference.

---

# 31. Accessibility

The visual design must remain functional for keyboard and assistive technology users.

Requirements:

- visible keyboard focus
- correct semantic buttons/inputs
- accessible labels
- `aria-describedby` for errors
- focus trap in modal/drawer
- focus restore after closing overlays
- keyboard navigation for menus and tables
- sufficient contrast
- reduced-motion support
- do not rely on color alone for status

Glass surfaces must still meet readable contrast.

---

# 32. Responsive Behavior

## ≥ 1280px

Full sidebar + top bar + multi-column layouts.

## 1024–1279px

Sidebar can collapse to icon rail.

Complex configuration panels may stack.

## 900–1023px

Sidebar becomes drawer.

Tables become horizontally scrollable.

## < 900px

Not a primary Phase 1 target, but the interface should remain usable for essential actions.

Do not try to make the full admin designer phone-perfect in Phase 1.

---

# 33. Design Tokens Must Be Centralized

The coding AI must create a centralized design-token layer.

Do not scatter values such as:

```css
#6F7CF6
rgba(255,255,255,.55)
18px
```

throughout component files.

Use semantic variables/classes such as:

```text
bg-canvas
bg-surface
auth-glass
text-primary
text-secondary
accent-500
border-subtle
shadow-soft
radius-lg
blur-glass
```

This is essential to prevent a visually inconsistent AI-generated UI.

---

# 34. Component Architecture

Create reusable visual primitives before building pages.

Required foundation components:

- AppShell
- Sidebar
- TopBar
- Breadcrumbs
- GlassPanel
- SurfacePanel
- Button
- IconButton
- Input
- Select
- DatePicker
- MultiValueInput
- Checkbox
- Toggle
- Badge
- StatusBadge
- Tooltip
- Dropdown
- Modal
- Drawer
- Toast
- EmptyState
- ErrorState
- LoadingSkeleton
- DataTable
- Pagination
- SearchInput
- FilterBar
- Stepper
- SectionHeader
- MetricText
- CodeEditorShell
- ResultGrid
- AuditDetailDrawer

Do not create multiple visually different versions of the same component without a documented reason.

---

# 35. Component Naming / Responsibility Rules

A component should have one clear visual/interaction responsibility.

Bad:

```text
SuperReportDashboardEverything.tsx
```

Good:

```text
ReportRunner.tsx
ParameterForm.tsx
ColumnSelector.tsx
ExecutionStatus.tsx
ResultsGrid.tsx
ExportMenu.tsx
```

Keep page composition separate from visual primitives.

---

# 36. Avoiding “Vibe-Coded” Visual Problems

The coding AI MUST avoid these common patterns:

### Problem: Every section becomes a card

**Solution:** Use hierarchy, dividers, whitespace, and panels selectively.

### Problem: Every element has a gradient

**Solution:** Gradients belong primarily in ambient background effects and rare emphasis states.

### Problem: Everything is rounded 24px

**Solution:** Use a radius scale and match radius to object size/function.

### Problem: Glass everywhere

**Solution:** Glass only on chrome/overlays; opaque functional surfaces.

### Problem: Huge headings

**Solution:** 26–32px page titles, moderate hierarchy.

### Problem: Excessive drop shadows

**Solution:** Prefer borders and subtle elevation.

### Problem: Random icon styles

**Solution:** One icon family only.

### Problem: Random colors chosen per page

**Solution:** centralized semantic design tokens.

### Problem: UI feels empty because whitespace is excessive

**Solution:** Use structured alignment and purposeful density, especially in tables and admin screens.

### Problem: UI feels cramped because AI tries to fit everything

**Solution:** use progressive disclosure and sectioning.

### Problem: Dashboard looks impressive but the report runner is awkward

**Solution:** prioritize the Report Runner and Designer over decorative dashboards.

---

# 37. Design QA Checklist

Before considering any page complete, verify:

### Visual

- [ ] Uses only centralized design tokens
- [ ] Uses Inter consistently
- [ ] Uses the warm canvas
- [ ] Accent palette is restrained
- [ ] Ambient gradients are subtle
- [ ] Glass appears only where intended
- [ ] Functional surfaces remain readable
- [ ] No arbitrary gradients
- [ ] No excessive shadows
- [ ] No random border radii
- [ ] No unrelated icon styles

### Layout

- [ ] Alignment is consistent
- [ ] Content has deliberate density
- [ ] Sidebar and top bar align
- [ ] Major actions are easy to find
- [ ] Empty space feels intentional

### Interaction

- [ ] Every interactive element has hover/focus/disabled states
- [ ] Loading states exist
- [ ] Error states exist
- [ ] Empty states exist
- [ ] Destructive actions require confirmation
- [ ] Async execution status is understandable

### Accessibility

- [ ] Keyboard navigation works
- [ ] Focus is visible
- [ ] Labels are accessible
- [ ] Color is not the only status indicator
- [ ] Reduced motion is respected

### Polish

- [ ] Motion is subtle and consistent
- [ ] No layout jumps
- [ ] No accidental scrollbars
- [ ] Long text truncates gracefully
- [ ] Tables remain readable at realistic widths
- [ ] Dialogs/drawers feel anchored to the interface

---

# 38. Visual Review Process

Every major area should receive a visual QA pass at realistic desktop resolution.

Required screens:

1. Login
2. User dashboard
3. Report list
4. Report runner
5. Results table
6. Excel/CSV export state
7. Saved templates
8. Admin dashboard
9. Users
10. User detail
11. Report designer — SQL
12. Report designer — analysis
13. Report designer — columns
14. Report designer — parameters
15. Report designer — test/publish
16. Version history
17. Permissions
18. Audit viewer
19. Execution detail
20. Error states

Review all screens together for consistency.

The application should look like **one product built by one design team**, not separate AI-generated pages.

---

# 39. Final Design Principle

The finished product should have the visual confidence of a mature enterprise SaaS application:

```text
calm canvas
     +
soft ambient light
     +
precise typography
     +
selective glass
     +
strong spacing system
     +
clean data presentation
     +
subtle motion
     +
consistent components
     +
excellent states
     =
intentional product design
```

The goal is not to make the product flashy.

The goal is to make users think:

> **“This feels like a real product.”**

The visual reference is a source of inspiration for **atmosphere and materiality**, not a template to reproduce.

---

# 40. Implementation Directive for the Coding AI

When implementing this specification:

1. Build the design-token layer first.
2. Build shared visual primitives second.
3. Build the application shell third.
4. Build complete user flows using those primitives.
5. Do not invent new visual patterns mid-project unless a component genuinely requires one.
6. Prefer extending existing primitives over creating one-off variants.
7. Reuse the same status, button, input, table, overlay, and spacing patterns across all areas.
8. Keep the report runner and report designer as the highest-priority UX surfaces.
9. Validate desktop composition at realistic widths before optimizing smaller breakpoints.
10. Perform the full visual QA checklist before declaring the UI complete.

**The coding AI should treat this document as the authoritative UI/UX specification and the implementation plan as the authoritative functional/architectural specification.**
