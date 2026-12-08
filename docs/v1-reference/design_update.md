# DataX Design System Overhaul — Glassmorphism Dashboard

> **Goal**: Transform the current flat-dark theme into a premium glassmorphism dashboard inspired by the reference designs — frosted-glass cards, soft gradient canvas, luminous depth layers, and fluid micro-animations.

---

## Table of Contents

1. [Design Philosophy & Principles](#1-design-philosophy--principles)
2. [Color System Overhaul](#2-color-system-overhaul)
3. [Typography & Font Update](#3-typography--font-update)
4. [Core Design Tokens (`tokens.css`)](#4-core-design-tokens-tokenscss)
5. [Glassmorphism Utility Layer](#5-glassmorphism-utility-layer)
6. [Tailwind Config Alignment](#6-tailwind-config-alignment)
7. [Layout Shell — AppLayout](#7-layout-shell--applayout)
8. [Page-by-Page Updates](#8-page-by-page-updates)
9. [Shared Component Updates](#9-shared-component-updates)
10. [Motion & Animation Enhancements](#10-motion--animation-enhancements)
11. [New Components to Create](#11-new-components-to-create)
12. [Design Pattern Library](#12-design-pattern-library)
13. [File-by-File Checklist](#13-file-by-file-checklist)

---

## 1. Design Philosophy & Principles

### From the Reference Images

| Principle | Current State | Target State |
|---|---|---|
| **Background** | Flat dark `#0f1117` | Soft purple-to-blue gradient canvas |
| **Cards** | Opaque `surface-1` with thin borders | Frosted-glass with `backdrop-filter: blur()` + semi-transparent bg |
| **Sidebar** | Opaque dark panel, sharp edges | Frosted vertical bar, translucent, rounded inner items |
| **Tables** | Standard dark rows, minimal contrast | White/light semi-transparent rows on glass cards, gentle row hover glow |
| **Buttons** | Flat accent fill, 4px radius | Soft gradient fills, 12px radius, hover glow/scale |
| **Badges** | Flat bg + text color | Pill-shaped, translucent bg, subtle border, 999px radius |
| **Shadows** | `rgba(0,0,0)` box-shadows | Colored glow shadows (`rgba(99,102,241,0.2)`) + soft drops |
| **Inputs** | Flat `surface-2` bg | Glass-tinted inputs with inner shadow, glowing focus ring |
| **Typography** | Inter only | Inter for UI, Plus Jakarta Sans for headings |
| **Icons** | Unicode characters | Lucide React icons (already a dependency) |
| **Corner Radius** | 4–16px | 12–24px (larger, more pill-like) |

### Three-Layer Depth Model

```
┌─────────────────────────────────────────────────────────────┐
│  Layer 0 — GRADIENT CANVAS                                  │
│  background: linear-gradient(135deg, #1a1040, #0f2040, #0d1a3a) │
│                                                              │
│  ┌──────────────────────────────────────────────────────────┐ │
│  │  Layer 1 — FROSTED PANELS (Sidebar, Topbar)              │ │
│  │  background: rgba(255,255,255, 0.04)                     │ │
│  │  backdrop-filter: blur(24px) saturate(1.6)               │ │
│  │  border: 1px solid rgba(255,255,255, 0.08)               │ │
│  │                                                          │ │
│  │  ┌──────────────────────────────────────────────────────┐ │ │
│  │  │  Layer 2 — CONTENT CARDS                             │ │ │
│  │  │  background: rgba(255,255,255, 0.06)                 │ │ │
│  │  │  backdrop-filter: blur(16px) saturate(1.4)           │ │ │
│  │  │  border: 1px solid rgba(255,255,255, 0.10)           │ │ │
│  │  │  border-radius: 20px                                 │ │ │
│  │  │  box-shadow: 0 8px 32px rgba(0,0,0,0.12)            │ │ │
│  │  └──────────────────────────────────────────────────────┘ │ │
│  └──────────────────────────────────────────────────────────┘ │
└─────────────────────────────────────────────────────────────┘
```

---

## 2. Color System Overhaul

### Current → New Token Mapping

```css
/* ─── OLD TOKENS ───                    ─── NEW TOKENS ─── */
--surface-0: #0f1117;          →          --canvas-start: #1a1040;
                                          --canvas-mid:   #0f2040;
                                          --canvas-end:   #0d1a3a;

--surface-1: #161923;          →          --glass-panel:  rgba(255,255,255, 0.04);
--surface-2: #1e2230;          →          --glass-card:   rgba(255,255,255, 0.06);
--surface-3: #272c3a;          →          --glass-raised: rgba(255,255,255, 0.10);

--border-default: #2a2f3e;     →          --glass-border:       rgba(255,255,255, 0.08);
                                          --glass-border-hover: rgba(255,255,255, 0.16);

--accent: #6366f1;             →          --accent: #7C5CFC;
                                          --accent-light: #A78BFA;
                                          --accent-glow: rgba(124,92,252, 0.25);

--ink-primary: #e8eaf0;        →          --text-primary:   #F0F0F5;
--ink-secondary: #9ca3b4;      →          --text-secondary: #A0A8C0;
--ink-tertiary: #6b7280;       →          --text-muted:     #6B7490;
```

### New Accent Gradient Palette

```css
:root {
  /* Primary gradient for buttons, active sidebar items */
  --gradient-accent: linear-gradient(135deg, #7C5CFC 0%, #5C9DFC 100%);

  /* Warm accent for CTAs, highlights */
  --gradient-warm: linear-gradient(135deg, #FC5C7C 0%, #FC9C5C 100%);

  /* Success gradient for published/active badges */
  --gradient-success: linear-gradient(135deg, #34D399 0%, #10B981 100%);

  /* Canvas background */
  --gradient-canvas: linear-gradient(135deg, #1a1040 0%, #0f2040 50%, #0d1a3a 100%);

  /* Sidebar background */
  --gradient-sidebar: linear-gradient(180deg, rgba(124,92,252,0.08) 0%, rgba(92,157,252,0.04) 100%);
}
```

### Status Colors (Softened)

```css
:root {
  --status-success:    #34D399;
  --status-success-bg: rgba(52,211,153, 0.12);
  --status-warning:    #FBBF24;
  --status-warning-bg: rgba(251,191,36, 0.12);
  --status-error:      #F87171;
  --status-error-bg:   rgba(248,113,113, 0.12);
  --status-info:       #60A5FA;
  --status-info-bg:    rgba(96,165,250, 0.12);
}
```

---

## 3. Typography & Font Update

### Add Google Fonts to `index.html`

```html
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&family=Plus+Jakarta+Sans:wght@600;700;800&family=JetBrains+Mono:wght@400;500&display=swap" rel="stylesheet">
```

### Font Stack Tokens

```css
:root {
  --font-heading: 'Plus Jakarta Sans', 'Inter', system-ui, sans-serif;
  --font-body:    'Inter', system-ui, -apple-system, sans-serif;
  --font-mono:    'JetBrains Mono', 'Fira Code', monospace;
}
```

### Size Scale (Expanded)

```css
:root {
  --text-xs:   0.75rem;    /* 12px — labels, badges */
  --text-sm:   0.8125rem;  /* 13px — table cells, secondary */
  --text-base: 0.875rem;   /* 14px — body text */
  --text-md:   1rem;        /* 16px — section titles */
  --text-lg:   1.125rem;    /* 18px — card titles */
  --text-xl:   1.375rem;    /* 22px — page headings */
  --text-2xl:  1.75rem;     /* 28px — hero numbers */
  --text-3xl:  2.25rem;     /* 36px — large stats */
}
```

### Usage Rules

| Context | Font Family | Weight | Size |
|---|---|---|---|
| Page titles (`<h1>`) | `--font-heading` | 700 | `--text-xl` |
| Card titles (`<h2>`) | `--font-heading` | 600 | `--text-lg` |
| Section headers (`<h3>`) | `--font-body` | 600 | `--text-md` |
| Body text | `--font-body` | 400 | `--text-base` |
| Table headers | `--font-body` | 500 | `--text-sm` |
| Table cells | `--font-body` | 400 | `--text-sm` |
| Labels / captions | `--font-body` | 500 | `--text-xs` |
| Code / monospace | `--font-mono` | 400 | `--text-sm` |
| Stat numbers | `--font-heading` | 800 | `--text-2xl` to `--text-3xl` |
| Badges | `--font-body` | 600 | `--text-xs` |

---

## 4. Core Design Tokens (`tokens.css`)

Replace the entire contents of [`tokens.css`](file:///d:/DataX/apps/web/src/styles/tokens.css) with:

```css
/* ═══════════════════════════════════════════════
   DataX Design Tokens — Glassmorphism Theme
   ═══════════════════════════════════════════════ */

:root {
  /* ── Canvas (gradient background) ── */
  --canvas-start: #1a1040;
  --canvas-mid:   #0f2040;
  --canvas-end:   #0d1a3a;
  --gradient-canvas: linear-gradient(135deg, var(--canvas-start) 0%, var(--canvas-mid) 50%, var(--canvas-end) 100%);

  /* ── Glass surfaces ── */
  --glass-panel:   rgba(255, 255, 255, 0.04);
  --glass-card:    rgba(255, 255, 255, 0.06);
  --glass-raised:  rgba(255, 255, 255, 0.10);
  --glass-input:   rgba(255, 255, 255, 0.05);
  --glass-hover:   rgba(255, 255, 255, 0.08);

  /* ── Glass effects ── */
  --blur-panel:  blur(24px) saturate(1.6);
  --blur-card:   blur(16px) saturate(1.4);
  --blur-subtle: blur(8px)  saturate(1.2);

  /* ── Borders ── */
  --glass-border:       rgba(255, 255, 255, 0.08);
  --glass-border-hover: rgba(255, 255, 255, 0.16);
  --glass-border-focus: rgba(124, 92, 252, 0.50);
  --border-divider:     rgba(255, 255, 255, 0.05);

  /* ── Accent colors ── */
  --accent:        #7C5CFC;
  --accent-light:  #A78BFA;
  --accent-dark:   #5B3FD9;
  --accent-glow:   rgba(124, 92, 252, 0.25);
  --gradient-accent: linear-gradient(135deg, #7C5CFC 0%, #5C9DFC 100%);
  --gradient-warm:   linear-gradient(135deg, #FC5C7C 0%, #FC9C5C 100%);

  /* ── Text ── */
  --text-primary:   #F0F0F5;
  --text-secondary: #A0A8C0;
  --text-muted:     #6B7490;
  --text-inverse:   #0f1117;

  /* ── Status ── */
  --status-success:    #34D399;
  --status-success-bg: rgba(52, 211, 153, 0.12);
  --status-warning:    #FBBF24;
  --status-warning-bg: rgba(251, 191, 36, 0.12);
  --status-error:      #F87171;
  --status-error-bg:   rgba(248, 113, 113, 0.12);
  --status-info:       #60A5FA;
  --status-info-bg:    rgba(96, 165, 250, 0.12);

  /* ── Radius ── */
  --radius-sm:   8px;
  --radius-md:   12px;
  --radius-lg:   16px;
  --radius-xl:   20px;
  --radius-2xl:  24px;
  --radius-pill: 999px;

  /* ── Shadows ── */
  --shadow-sm:   0 2px 8px rgba(0, 0, 0, 0.12);
  --shadow-md:   0 4px 16px rgba(0, 0, 0, 0.16);
  --shadow-lg:   0 8px 32px rgba(0, 0, 0, 0.20);
  --shadow-glow: 0 0 20px var(--accent-glow);
  --shadow-card: 0 8px 32px rgba(0, 0, 0, 0.12), inset 0 1px 0 rgba(255,255,255,0.06);

  /* ── Typography ── */
  --font-heading: 'Plus Jakarta Sans', 'Inter', system-ui, sans-serif;
  --font-body:    'Inter', system-ui, -apple-system, sans-serif;
  --font-mono:    'JetBrains Mono', 'Fira Code', monospace;

  --text-xs:   0.75rem;
  --text-sm:   0.8125rem;
  --text-base: 0.875rem;
  --text-md:   1rem;
  --text-lg:   1.125rem;
  --text-xl:   1.375rem;
  --text-2xl:  1.75rem;
  --text-3xl:  2.25rem;

  /* ── Spacing ── */
  --space-1:  0.25rem;
  --space-2:  0.5rem;
  --space-3:  0.75rem;
  --space-4:  1rem;
  --space-5:  1.25rem;
  --space-6:  1.5rem;
  --space-8:  2rem;
  --space-10: 2.5rem;
  --space-12: 3rem;
  --space-16: 4rem;

  /* ── Transitions ── */
  --ease-spring: cubic-bezier(0.34, 1.56, 0.64, 1);
  --ease-smooth: cubic-bezier(0.4, 0, 0.2, 1);
  --duration-fast:   150ms;
  --duration-normal: 250ms;
  --duration-slow:   400ms;

  /* ═══ BACKWARD COMPAT ALIASES ═══ */
  --surface-0: transparent;
  --surface-1: var(--glass-panel);
  --surface-2: var(--glass-card);
  --surface-3: var(--glass-raised);
  --ink-primary:   var(--text-primary);
  --ink-secondary: var(--text-secondary);
  --ink-tertiary:  var(--text-muted);
  --ink-inverse:   var(--text-inverse);
  --border-default: var(--glass-border);
  --border-focus:   var(--glass-border-focus);
  --accent-hover: var(--accent-light);
  --accent-active: var(--accent-dark);
  --font-sans: var(--font-body);
}

@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
  }
}
```

---

## 5. Glassmorphism Utility Layer

Create a new file: `src/styles/glass.css` (imported after `tokens.css` in `index.css`)

```css
/* ═══════════════════════════════════════════════
   Glassmorphism Utilities
   ═══════════════════════════════════════════════ */

/* ── Canvas background ── */
.bg-canvas {
  background: var(--gradient-canvas);
  min-height: 100vh;
}

/* ── Glass panel (sidebar, topbar) ── */
.glass-panel {
  background: var(--glass-panel);
  backdrop-filter: var(--blur-panel);
  -webkit-backdrop-filter: var(--blur-panel);
  border: 1px solid var(--glass-border);
}

/* ── Glass card (main content cards) ── */
.glass-card {
  background: var(--glass-card);
  backdrop-filter: var(--blur-card);
  -webkit-backdrop-filter: var(--blur-card);
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-xl);
  box-shadow: var(--shadow-card);
  transition: border-color var(--duration-normal) var(--ease-smooth),
              box-shadow var(--duration-normal) var(--ease-smooth);
}

.glass-card:hover {
  border-color: var(--glass-border-hover);
}

/* ── Glass raised (elevated elements within cards) ── */
.glass-raised {
  background: var(--glass-raised);
  backdrop-filter: var(--blur-subtle);
  -webkit-backdrop-filter: var(--blur-subtle);
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-md);
}

/* ── Glass input ── */
.glass-input {
  background: var(--glass-input);
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-md);
  color: var(--text-primary);
  transition: border-color var(--duration-fast) var(--ease-smooth),
              box-shadow var(--duration-fast) var(--ease-smooth);
}

.glass-input:focus {
  outline: none;
  border-color: var(--glass-border-focus);
  box-shadow: 0 0 0 3px var(--accent-glow);
}

.glass-input::placeholder {
  color: var(--text-muted);
}

/* ── Glass table ── */
.glass-table {
  width: 100%;
  border-collapse: separate;
  border-spacing: 0;
}

.glass-table thead th {
  background: var(--glass-raised);
  color: var(--text-secondary);
  font-weight: 500;
  font-size: var(--text-sm);
  padding: var(--space-3) var(--space-4);
  text-align: left;
  position: sticky;
  top: 0;
  z-index: 10;
  border-bottom: 1px solid var(--glass-border);
}

.glass-table thead th:first-child {
  border-radius: var(--radius-lg) 0 0 0;
}

.glass-table thead th:last-child {
  border-radius: 0 var(--radius-lg) 0 0;
}

.glass-table tbody tr {
  transition: background var(--duration-fast) var(--ease-smooth);
}

.glass-table tbody tr:hover {
  background: var(--glass-hover);
}

.glass-table tbody td {
  padding: var(--space-3) var(--space-4);
  border-bottom: 1px solid var(--border-divider);
  color: var(--text-primary);
  font-size: var(--text-sm);
}

/* ── Badge pill ── */
.badge {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 10px;
  border-radius: var(--radius-pill);
  font-size: var(--text-xs);
  font-weight: 600;
  line-height: 1.5;
}

.badge-success {
  background: var(--status-success-bg);
  color: var(--status-success);
  border: 1px solid rgba(52, 211, 153, 0.20);
}

.badge-warning {
  background: var(--status-warning-bg);
  color: var(--status-warning);
  border: 1px solid rgba(251, 191, 36, 0.20);
}

.badge-error {
  background: var(--status-error-bg);
  color: var(--status-error);
  border: 1px solid rgba(248, 113, 113, 0.20);
}

.badge-info {
  background: var(--status-info-bg);
  color: var(--status-info);
  border: 1px solid rgba(96, 165, 250, 0.20);
}

.badge-accent {
  background: rgba(124, 92, 252, 0.12);
  color: var(--accent-light);
  border: 1px solid rgba(124, 92, 252, 0.20);
}

.badge-neutral {
  background: var(--glass-raised);
  color: var(--text-secondary);
  border: 1px solid var(--glass-border);
}

/* ── Button styles ── */
.btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 8px 16px;
  border-radius: var(--radius-md);
  font-size: var(--text-sm);
  font-weight: 500;
  font-family: var(--font-body);
  cursor: pointer;
  transition: all var(--duration-fast) var(--ease-smooth);
  border: none;
  outline: none;
}

.btn:disabled {
  opacity: 0.5;
  cursor: not-allowed;
}

.btn-primary {
  background: var(--gradient-accent);
  color: white;
  box-shadow: 0 4px 12px var(--accent-glow);
}

.btn-primary:hover:not(:disabled) {
  transform: translateY(-1px);
  box-shadow: 0 6px 20px var(--accent-glow);
}

.btn-primary:active:not(:disabled) {
  transform: translateY(0);
}

.btn-secondary {
  background: var(--glass-card);
  color: var(--text-secondary);
  border: 1px solid var(--glass-border);
  backdrop-filter: var(--blur-subtle);
}

.btn-secondary:hover:not(:disabled) {
  background: var(--glass-raised);
  color: var(--text-primary);
  border-color: var(--glass-border-hover);
}

.btn-ghost {
  background: transparent;
  color: var(--text-secondary);
}

.btn-ghost:hover:not(:disabled) {
  background: var(--glass-hover);
  color: var(--text-primary);
}

.btn-danger {
  background: var(--status-error-bg);
  color: var(--status-error);
  border: 1px solid rgba(248, 113, 113, 0.20);
}

.btn-danger:hover:not(:disabled) {
  background: rgba(248, 113, 113, 0.20);
}

.btn-sm {
  padding: 4px 10px;
  font-size: var(--text-xs);
  border-radius: var(--radius-sm);
}

.btn-icon {
  padding: 6px;
  border-radius: var(--radius-sm);
}

/* ── Modal / Dialog ── */
.modal-backdrop {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, 0.40);
  backdrop-filter: blur(4px);
  z-index: 50;
  display: flex;
  align-items: center;
  justify-content: center;
  animation: fadeIn var(--duration-fast) var(--ease-smooth);
}

.modal-content {
  background: rgba(20, 16, 40, 0.85);
  backdrop-filter: var(--blur-panel);
  -webkit-backdrop-filter: var(--blur-panel);
  border: 1px solid var(--glass-border);
  border-radius: var(--radius-2xl);
  box-shadow: var(--shadow-lg);
  padding: var(--space-8);
  width: 100%;
  max-width: 480px;
  animation: scaleIn var(--duration-normal) var(--ease-spring);
}

/* ── Section heading pattern ── */
.section-heading {
  font-family: var(--font-body);
  font-size: var(--text-xs);
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.08em;
  color: var(--text-muted);
}

/* ── Stat card ── */
.stat-card {
  padding: var(--space-5) var(--space-6);
  border-radius: var(--radius-xl);
  background: var(--glass-card);
  backdrop-filter: var(--blur-card);
  -webkit-backdrop-filter: var(--blur-card);
  border: 1px solid var(--glass-border);
  box-shadow: var(--shadow-card);
  transition: transform var(--duration-normal) var(--ease-spring),
              border-color var(--duration-normal) var(--ease-smooth);
}

.stat-card:hover {
  transform: translateY(-2px);
  border-color: var(--glass-border-hover);
}

.stat-card .stat-label {
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--text-muted);
  text-transform: uppercase;
  letter-spacing: 0.06em;
}

.stat-card .stat-value {
  font-family: var(--font-heading);
  font-size: var(--text-2xl);
  font-weight: 800;
  color: var(--text-primary);
  margin-top: var(--space-1);
}

/* ── Animations ── */
@keyframes fadeIn {
  from { opacity: 0; }
  to   { opacity: 1; }
}

@keyframes scaleIn {
  from { opacity: 0; transform: scale(0.95) translateY(8px); }
  to   { opacity: 1; transform: scale(1) translateY(0); }
}

@keyframes slideInLeft {
  from { opacity: 0; transform: translateX(-16px); }
  to   { opacity: 1; transform: translateX(0); }
}

@keyframes slideInUp {
  from { opacity: 0; transform: translateY(12px); }
  to   { opacity: 1; transform: translateY(0); }
}

@keyframes shimmer {
  0%   { background-position: -200% 0; }
  100% { background-position: 200% 0; }
}

.animate-fade-in   { animation: fadeIn var(--duration-normal) var(--ease-smooth); }
.animate-scale-in  { animation: scaleIn var(--duration-normal) var(--ease-spring); }
.animate-slide-in  { animation: slideInUp var(--duration-normal) var(--ease-spring); }

.skeleton {
  background: linear-gradient(
    90deg,
    var(--glass-card) 25%,
    var(--glass-raised) 50%,
    var(--glass-card) 75%
  );
  background-size: 200% 100%;
  animation: shimmer 1.5s ease-in-out infinite;
  border-radius: var(--radius-md);
}

/* ── Scrollbar ── */
::-webkit-scrollbar {
  width: 6px;
  height: 6px;
}

::-webkit-scrollbar-track {
  background: transparent;
}

::-webkit-scrollbar-thumb {
  background: var(--glass-raised);
  border-radius: var(--radius-pill);
}

::-webkit-scrollbar-thumb:hover {
  background: rgba(255, 255, 255, 0.16);
}

/* ── Card stagger animation ── */
.stagger-grid > * {
  animation: slideInUp var(--duration-normal) var(--ease-spring) both;
}
.stagger-grid > *:nth-child(1) { animation-delay: 0ms; }
.stagger-grid > *:nth-child(2) { animation-delay: 60ms; }
.stagger-grid > *:nth-child(3) { animation-delay: 120ms; }
.stagger-grid > *:nth-child(4) { animation-delay: 180ms; }
.stagger-grid > *:nth-child(5) { animation-delay: 240ms; }
.stagger-grid > *:nth-child(6) { animation-delay: 300ms; }
```

### Updated `index.css`

```css
@import "./styles/tokens.css";
@import "./styles/glass.css";

@tailwind base;
@tailwind components;
@tailwind utilities;

body {
  font-family: var(--font-body);
  color: var(--text-primary);
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  background: var(--gradient-canvas);
  min-height: 100vh;
}
```

---

## 6. Tailwind Config Alignment

Update [`tailwind.config.js`](file:///d:/DataX/apps/web/tailwind.config.js) to expose the new tokens:

```js
/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        glass: {
          panel:  "var(--glass-panel)",
          card:   "var(--glass-card)",
          raised: "var(--glass-raised)",
          input:  "var(--glass-input)",
          hover:  "var(--glass-hover)",
        },
        border: {
          glass:      "var(--glass-border)",
          "glass-hov":"var(--glass-border-hover)",
          focus:      "var(--glass-border-focus)",
          divider:    "var(--border-divider)",
        },
        text: {
          primary:   "var(--text-primary)",
          secondary: "var(--text-secondary)",
          muted:     "var(--text-muted)",
          inverse:   "var(--text-inverse)",
        },
        accent: {
          DEFAULT: "var(--accent)",
          light:   "var(--accent-light)",
          dark:    "var(--accent-dark)",
          glow:    "var(--accent-glow)",
        },
        status: {
          success:      "var(--status-success)",
          "success-bg": "var(--status-success-bg)",
          warning:      "var(--status-warning)",
          "warning-bg": "var(--status-warning-bg)",
          error:        "var(--status-error)",
          "error-bg":   "var(--status-error-bg)",
          info:         "var(--status-info)",
          "info-bg":    "var(--status-info-bg)",
        },
        /* backward compat aliases */
        surface: {
          0: "transparent",
          1: "var(--glass-panel)",
          2: "var(--glass-card)",
          3: "var(--glass-raised)",
        },
        ink: {
          primary:   "var(--text-primary)",
          secondary: "var(--text-secondary)",
          tertiary:  "var(--text-muted)",
          inverse:   "var(--text-inverse)",
        },
      },
      borderRadius: {
        sm:    "var(--radius-sm)",
        md:    "var(--radius-md)",
        lg:    "var(--radius-lg)",
        xl:    "var(--radius-xl)",
        "2xl": "var(--radius-2xl)",
        pill:  "var(--radius-pill)",
      },
      boxShadow: {
        sm:   "var(--shadow-sm)",
        md:   "var(--shadow-md)",
        lg:   "var(--shadow-lg)",
        glow: "var(--shadow-glow)",
        card: "var(--shadow-card)",
      },
      fontFamily: {
        heading: "var(--font-heading)",
        body:    "var(--font-body)",
        mono:    "var(--font-mono)",
        sans:    "var(--font-body)",
      },
      fontSize: {
        xs:    "var(--text-xs)",
        sm:    "var(--text-sm)",
        base:  "var(--text-base)",
        md:    "var(--text-md)",
        lg:    "var(--text-lg)",
        xl:    "var(--text-xl)",
        "2xl": "var(--text-2xl)",
        "3xl": "var(--text-3xl)",
      },
      spacing: {
        1:  "var(--space-1)",
        2:  "var(--space-2)",
        3:  "var(--space-3)",
        4:  "var(--space-4)",
        5:  "var(--space-5)",
        6:  "var(--space-6)",
        8:  "var(--space-8)",
        10: "var(--space-10)",
        12: "var(--space-12)",
        16: "var(--space-16)",
      },
      backdropBlur: {
        panel:  "24px",
        card:   "16px",
        subtle: "8px",
      },
      transitionTimingFunction: {
        spring: "cubic-bezier(0.34, 1.56, 0.64, 1)",
        smooth: "cubic-bezier(0.4, 0, 0.2, 1)",
      },
    },
  },
  plugins: [],
};
```

---

## 7. Layout Shell — AppLayout

### File: [`AppLayout.tsx`](file:///d:/DataX/apps/web/src/components/AppLayout.tsx)

#### Current Problems
- Sidebar uses opaque `bg-[var(--surface-1)]` with sharp edges
- No gradient canvas background
- Unicode characters for icons instead of Lucide
- No top bar / header bar
- Collapse/expand is bare-bones

#### Target Layout (from reference images)

```
┌──────────────────────────────────────────────────────────────────┐
│ GRADIENT CANVAS                                                  │
│ ┌─────────┐ ┌──────────────────────────────────────────────────┐ │
│ │ SIDEBAR  │ │ TOPBAR (Search + Icons + Avatar)                │ │
│ │ Frosted  │ ├──────────────────────────────────────────────────┤ │
│ │ Glass    │ │                                                  │ │
│ │          │ │   CONTENT AREA                                   │ │
│ │ Menu     │ │   (Glass cards laid out here)                    │ │
│ │ ● Home   │ │                                                  │ │
│ │ ○ Reports│ │                                                  │ │
│ │ ○ Templ. │ │                                                  │ │
│ │          │ │                                                  │ │
│ │─────────│ │                                                  │ │
│ │ Config   │ │                                                  │ │
│ │ ○ System │ │                                                  │ │
│ │ ○ Sources│ │                                                  │ │
│ │ ○ Users  │ │                                                  │ │
│ │ ○ Audit  │ │                                                  │ │
│ │          │ │                                                  │ │
│ │─────────│ │                                                  │ │
│ │ User 🔵  │ │                                                  │ │
│ └─────────┘ └──────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────┘
```

#### Changes Required

1. **Outer wrapper**: `bg-canvas` class (gradient background) instead of `bg-[var(--surface-0)]`
2. **Sidebar**: Apply `glass-panel` + rounded right corners (`rounded-2xl`) + `m-3` inner margin for floating effect
3. **Replace Unicode icons** with Lucide icons:
   - `◦` → `<LayoutDashboard />` for Dashboard
   - `◤` → `<FileText />` for Reports
   - `☰` → `<BookTemplate />` for Templates
   - `⚙` → `<Settings />` for System
   - `◆` → `<Database />` for Data Sources
   - `☺` → `<Users />` for Users
   - `●` → `<ScrollText />` for Audit
4. **Active nav item**: Use `gradient-accent` background with `rounded-lg` instead of flat accent bg
5. **Add top bar**: Search input + notification icon + user avatar across the top
6. **Sidebar user section**: Show avatar circle with initials, glass-raised background
7. **Nav section labels** ("Menu", "Configuration"): Match reference style with uppercase muted labels
8. **Content area padding**: `p-6` with rounded inner container

#### Detailed Tailwind Class Mapping

| Element | Old Classes | New Classes |
|---|---|---|
| Root container | `flex h-screen overflow-hidden bg-[var(--surface-0)]` | `flex h-screen overflow-hidden bg-canvas` |
| Sidebar `<aside>` | `bg-[var(--surface-1)] border-r border-[var(--border-default)]` | `glass-panel m-3 rounded-2xl flex flex-col` |
| Nav link (inactive) | `text-[var(--ink-secondary)] hover:bg-[var(--surface-2)]` | `text-[var(--text-secondary)] hover:bg-[var(--glass-hover)] rounded-lg` |
| Nav link (active) | `bg-[var(--accent)] text-white` | `bg-gradient-to-r from-[#7C5CFC] to-[#5C9DFC] text-white rounded-lg shadow-glow` |
| Section label | `text-[10px] font-semibold uppercase text-[var(--ink-tertiary)]` | `section-heading px-5 mb-2` |
| User panel | `border-t border-[var(--border-default)] p-2` | `glass-raised m-2 p-3 rounded-xl` |

---

## 8. Page-by-Page Updates

### 8.1 Login Page

**File**: [`LoginPage.tsx`](file:///d:/DataX/apps/web/src/features/auth/LoginPage.tsx)

| Aspect | Current | Target |
|---|---|---|
| Background | `bg-[var(--surface-bg)]` | `bg-canvas` (full gradient) |
| Card | Opaque `bg-[var(--surface-card)]` with flat border | `modal-content` style glass card with glow |
| Title | Plain text | Gradient text or logo + subtitle |
| Inputs | Flat dark inputs | `glass-input` class with focus glow |
| Button | Flat accent | `btn btn-primary` with gradient + shadow |
| Error alert | Red flat bg | `badge-error` styled alert with icon |

**Additional**: Add decorative gradient orbs behind the card for visual depth:
```jsx
{/* Decorative orbs */}
<div className="absolute top-1/4 left-1/4 w-64 h-64 bg-[#7C5CFC] rounded-full filter blur-[120px] opacity-20" />
<div className="absolute bottom-1/4 right-1/3 w-48 h-48 bg-[#5C9DFC] rounded-full filter blur-[100px] opacity-15" />
```

---

### 8.2 Dashboard Page

**File**: [`DashboardPage.tsx`](file:///d:/DataX/apps/web/src/features/dashboard/DashboardPage.tsx)

| Aspect | Current | Target |
|---|---|---|
| Page title | Plain `text-2xl font-bold` | `font-heading text-xl font-bold` + welcome subtitle |
| Quick action cards | Opaque `bg-[var(--surface-1)]` with 4px radius | `glass-card` with Lucide icons, 20px radius |
| System status card | Single flat card | Grid of `stat-card` components |
| Permissions section | Flat pills | `badge-neutral` pills in a glass card |
| Skeleton loading | Flat gray divs | `.skeleton` shimmer class |

**New Layout Pattern — Bento Grid**:
```
┌──────────┬──────────┬──────────┬──────────┐
│ Reports  │Templates │ Sources  │ + New    │  ← Quick action cards (glass-card, icons)
├──────────┴──────────┴──────────┴──────────┤
│                                            │
│  System Status — 2x3 stat-card grid        │
│  ┌────────┐ ┌────────┐ ┌────────┐         │
│  │ API ✓  │ │ Oracle │ │ Uptime │         │
│  ├────────┤ ├────────┤ ├────────┤         │
│  │ Memory │ │ Pool   │ │Version │         │
│  └────────┘ └────────┘ └────────┘         │
│                                            │
├────────────────────────────────────────────┤
│ Your Permissions — badge pills             │
└────────────────────────────────────────────┘
```

---

### 8.3 Reports Page

**File**: [`ReportsPage.tsx`](file:///d:/DataX/apps/web/src/features/reports/ReportsPage.tsx)

| Aspect | Current | Target |
|---|---|---|
| Header row | Plain h1 + flat button | `PageHeader` component with gradient accent button |
| Search input | `bg-[var(--surface-2)]` flat | `SearchInput` component with search icon |
| Table wrapper | `bg-[var(--surface-1)]` opaque | `GlassCard` wrapper with `padding="none"` |
| Table | Standard `<table>` | Apply `glass-table` class |
| Status badge | Inline `bg-green-900/50` | `Badge` component: `<Badge variant="success">PUBLISHED</Badge>` |
| Action buttons | Inline flat buttons | `btn btn-sm btn-primary` / `btn-secondary` |
| Create modal | `bg-black/50` backdrop + flat card | `Modal` component |
| Modal inputs | Flat dark | `glass-input` |
| Modal buttons | Flat | `btn btn-primary` + `btn btn-secondary` |
| Pagination | Inline flat | Glass pagination bar (see Design Pattern #5) |

---

### 8.4 Data Sources Page

**File**: [`DataSourcesPage.tsx`](file:///d:/DataX/apps/web/src/features/datasources/DataSourcesPage.tsx)

Same pattern as Reports Page. Additionally:
- "Active" / "Inactive" badges → `Badge` with `variant="success"` / `"error"`
- Deactivate button → `btn btn-sm btn-danger`
- Register modal → `Modal` component
- Available objects list → scrollable `glass-raised` container

---

### 8.5 Admin Dashboard Page

**File**: [`AdminDashboardPage.tsx`](file:///d:/DataX/apps/web/src/features/admin/AdminDashboardPage.tsx)

| Aspect | Current | Target |
|---|---|---|
| Status cards (`StatusCard`) | `bg-[var(--surface-2)]` flat boxes | `StatCard` component using `stat-card` class |
| Restart section | Plain bordered div | `GlassCard` with warning gradient border |
| Restart button | `bg-red-800` flat | `btn btn-danger` |
| Info message | `bg-blue-900/30` flat | `GlassCard` with `badge-info` accent |

**StatusCard component update**:
```jsx
function StatusCard({ icon, label, value, color }) {
  return (
    <div className="stat-card group">
      <div className="flex items-center gap-2 mb-2">
        <div className={`p-2 rounded-lg bg-[var(--glass-raised)] ${color}`}>
          {icon}
        </div>
        <span className="stat-label">{label}</span>
      </div>
      <div className="stat-value">{value}</div>
    </div>
  );
}
```

---

### 8.6 User Management Page

**File**: [`UserManagementPage.tsx`](file:///d:/DataX/apps/web/src/features/admin/UserManagementPage.tsx)

Follows the same table pattern as Reports Page:
- Wrap table in `GlassCard` with `padding="none"`
- Use `glass-table` class
- Role pills → `Badge` with `variant="accent"`
- Status → `Badge` with `variant="success"` / `"error"`
- Action buttons → `btn btn-sm btn-secondary` / `btn-danger`
- Both modals → `Modal` component
- Checkbox inputs → styled with accent color
- Search input → `SearchInput` component

---

### 8.7 Audit Log Page

**File**: [`AuditLogPage.tsx`](file:///d:/DataX/apps/web/src/features/admin/AuditLogPage.tsx)

| Aspect | Current | Target |
|---|---|---|
| Filter inputs/selects | Flat dark | `glass-input` |
| Table header | `bg-[var(--surface-2)]` | Glass table sticky header |
| Category text | Colored by category | `Badge` component per category |
| Outcome badge | Inline colored span | `Badge` component with appropriate variant |
| Empty state | Plain text | `EmptyState` component |

---

### 8.8 Template Library Page

**File**: [`TemplateLibraryPage.tsx`](file:///d:/DataX/apps/web/src/features/templates/TemplateLibraryPage.tsx)

- Template cards: use `glass-card` with hover → `glass-border-hover`
- Compatibility badges: use `Badge` component
- Action buttons: `btn btn-sm btn-primary` (Run), `btn-secondary` (Duplicate), `btn-danger` (Delete)
- Empty state: `EmptyState` component

---

### 8.9 SQL Builder Page

**File**: [`SqlBuilderPage.tsx`](file:///d:/DataX/apps/web/src/features/builder-sql/SqlBuilderPage.tsx)

| Aspect | Current | Target |
|---|---|---|
| Header bar | `bg-[var(--surface-1)]` flat | `glass-panel` with subtle bottom border glow |
| Tab bar | Flat bottom-border tabs | Glass pill tabs with active accent gradient |
| Split pane divider | `border-r` | Subtle glass border with drag handle |
| Action buttons | Mixed flat styles | `btn btn-primary` (Describe), `btn btn-secondary` (Save), gradient green (Publish) |
| Unsaved badge | `bg-yellow-900/50` | `Badge` with `variant="warning"` |
| CodeMirror editor | Standard theme | Custom dark glass theme (extend CodeMirror theme) |

**Tab Design Pattern**:
```jsx
<button
  className={`px-4 py-2 text-sm font-medium rounded-lg transition-all ${
    active
      ? "bg-gradient-to-r from-[#7C5CFC] to-[#5C9DFC] text-white shadow-glow"
      : "text-[var(--text-secondary)] hover:bg-[var(--glass-hover)]"
  }`}
>
  {label}
</button>
```

---

### 8.10 Visual Builder Page

**File**: [`VisualBuilderPage.tsx`](file:///d:/DataX/apps/web/src/features/builder-visual/VisualBuilderPage.tsx)

| Aspect | Current | Target |
|---|---|---|
| Step indicator | Flat inline buttons | Connected pill steps with line connector and check icon |
| Active step | `bg-[var(--accent)]` flat | Gradient accent pill with glow |
| Completed step | `bg-green-900/50` flat | Checkmark circle with success gradient |
| Footer nav | Flat bordered bar | `glass-panel` footer |

**Step indicator design**:
```
  ✓ Source ── ✓ Columns ── ● Filters ── ○ Parameters ── ○ Sorting ── ○ Review
```
Each step: pill-shaped, glass bg, connected by a subtle line. Active = accent gradient. Completed = green check.

---

### 8.11 Report Runner Page

**File**: [`ReportRunnerPage.tsx`](file:///d:/DataX/apps/web/src/features/runner/ReportRunnerPage.tsx)

| Aspect | Current | Target |
|---|---|---|
| Header bar | `bg-[var(--surface-2)]` | `glass-panel` with version badge as `Badge variant="neutral"` |
| Filters panel | Flat nested border | `GlassCard` expandable panel |
| Parameters section | Flat bottom-border | `glass-raised` inline panel |
| Results info bar | Text stats | Stats in `Badge variant="neutral"` + export button as `btn btn-secondary` |
| Data table | Plain table | `GlassCard` wrapping `glass-table` |
| Empty state | Plain text | `EmptyState` component |
| Cancel button | `bg-[var(--status-error)]` | `btn btn-danger` |
| Run button | `bg-[var(--accent)]` | `btn btn-primary` with gradient |

---

## 9. Shared Component Updates

### 9.1 Runner Components

All files in [`src/components/runner/`](file:///d:/DataX/apps/web/src/components/runner/):

| Component | Key Changes |
|---|---|
| **DataTable** | Wrap in `glass-card`, use `glass-table` class, sort indicators as accent-colored arrows |
| **Pagination** | `glass-raised` bar, pill-shaped page buttons, accent active page |
| **FilterBuilder** | Groups use `glass-raised` bg, conditions are `glass-card` rows, operators are `glass-input` selects |
| **SortBuilder** | `glass-raised` rows, directional arrows as accent colored |
| **ColumnSelector** | Checkbox list inside `glass-card`, checked items get subtle accent left border |
| **ParametersPanel** | Inline `glass-raised` form with `glass-input` fields |
| **ExportButton** | `btn btn-secondary btn-sm` with download icon |
| **SaveTemplateDialog** | `Modal` component, `glass-input` fields |
| **LargeInputDialog** | `Modal` component, `glass-input` textarea |
| **CompatibilityBanner** | `GlassCard` with `Badge` warning/error accent border |

### 9.2 SQL Builder Components

All files in [`src/components/sql/`](file:///d:/DataX/apps/web/src/components/sql/):

| Component | Key Changes |
|---|---|
| **SQLEditor** | Custom CodeMirror theme using glass colors, glass-card wrapper |
| **ColumnMetaTable** | `glass-table` pattern |
| **FilterFieldTable** | `glass-table` pattern |
| **ParameterTable** | `glass-table` pattern |
| **TestPanel** | `glass-card` wrapper, result display in `glass-raised` |
| **WarningsPanel** | Warning items use `Badge variant="warning"`, `glass-raised` rows |

### 9.3 Visual Builder Step Components

All files in [`src/features/builder-visual/`](file:///d:/DataX/apps/web/src/features/builder-visual/):

| Component | Key Changes |
|---|---|
| **SourceStep** | Source selection cards as `glass-card` with hover border-glow |
| **ColumnsStep** | Column list as `glass-table` with drag handles |
| **FiltersStep** | Reuse updated FilterBuilder pattern |
| **ParametersStep** | `glass-card` parameter editors |
| **SortingStep** | `glass-raised` sort rules with directional icons |
| **ReviewStep** | Summary sections in `glass-card` blocks, publish CTA as `btn btn-primary` |

---

## 10. Motion & Animation Enhancements

### Page Transitions

Each page content should fade in:
```jsx
<div className="animate-fade-in">
  {/* page content */}
</div>
```

### Card Stagger Animation

For grids of cards (dashboard, quick actions), add `stagger-grid` class to the grid container:
```jsx
<div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-6 stagger-grid">
  {/* cards will animate in with staggered delay */}
</div>
```

### Hover Micro-Interactions

| Element | Hover Effect |
|---|---|
| Glass cards | `translateY(-2px)` + brighter border |
| Stat cards | `translateY(-2px)` + subtle glow shadow |
| Nav items | Background slide-in from left |
| Buttons | `translateY(-1px)` + shadow expansion |
| Table rows | Background opacity increase |
| Badges | Subtle scale(1.02) |
| Sidebar toggle | Rotate icon 180° |

### Loading States

Replace all `animate-pulse` with the `.skeleton` shimmer class:
```jsx
{/* Before */}
<div className="animate-pulse h-4 bg-[var(--surface-2)] rounded w-1/3" />

{/* After */}
<div className="skeleton h-4 w-1/3" />
```

---

## 11. New Components to Create

### 11.1 `GlassCard` — Reusable glass container

**File**: `src/components/ui/GlassCard.tsx`

```tsx
interface GlassCardProps {
  children: React.ReactNode;
  className?: string;
  hover?: boolean;
  padding?: 'none' | 'sm' | 'md' | 'lg';
}

export function GlassCard({ children, className, hover = true, padding = 'md' }: GlassCardProps) {
  const padClass = { none: '', sm: 'p-4', md: 'p-6', lg: 'p-8' }[padding];
  return (
    <div className={`glass-card ${padClass} ${hover ? '' : ''} ${className ?? ''}`}>
      {children}
    </div>
  );
}
```

### 11.2 `StatCard` — Dashboard metric card

**File**: `src/components/ui/StatCard.tsx`

```tsx
interface StatCardProps {
  icon: React.ReactNode;
  label: string;
  value: string | number;
  trend?: { value: string; positive: boolean };
  accentColor?: string;
}

export function StatCard({ icon, label, value, trend, accentColor = 'text-accent' }: StatCardProps) {
  return (
    <div className="stat-card">
      <div className="flex items-center gap-2 mb-2">
        <div className={`p-2 rounded-lg bg-[var(--glass-raised)] ${accentColor}`}>
          {icon}
        </div>
        <span className="stat-label">{label}</span>
      </div>
      <div className="stat-value">{value}</div>
      {trend && (
        <div className={`text-xs mt-1 ${trend.positive ? 'text-[var(--status-success)]' : 'text-[var(--status-error)]'}`}>
          {trend.positive ? '↑' : '↓'} {trend.value}
        </div>
      )}
    </div>
  );
}
```

### 11.3 `Badge` — Universal status pill

**File**: `src/components/ui/Badge.tsx`

```tsx
type BadgeVariant = 'success' | 'warning' | 'error' | 'info' | 'accent' | 'neutral';

interface BadgeProps {
  variant?: BadgeVariant;
  children: React.ReactNode;
  className?: string;
}

export function Badge({ variant = 'neutral', children, className }: BadgeProps) {
  return (
    <span className={`badge badge-${variant} ${className ?? ''}`}>
      {children}
    </span>
  );
}
```

### 11.4 `Modal` — Glass modal wrapper

**File**: `src/components/ui/Modal.tsx`

```tsx
interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
  maxWidth?: string;
}

export function Modal({ open, onClose, title, children, footer, maxWidth = 'max-w-md' }: ModalProps) {
  if (!open) return null;
  return (
    <div className="modal-backdrop" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className={`modal-content ${maxWidth}`}>
        <h2 className="text-lg font-heading font-semibold mb-4 text-[var(--text-primary)]">{title}</h2>
        {children}
        {footer && <div className="flex justify-end gap-3 mt-6">{footer}</div>}
      </div>
    </div>
  );
}
```

### 11.5 `SearchInput` — Glass search field with icon

**File**: `src/components/ui/SearchInput.tsx`

```tsx
import { Search } from 'lucide-react';

interface SearchInputProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}

export function SearchInput({ value, onChange, placeholder = 'Search...' }: SearchInputProps) {
  return (
    <div className="relative">
      <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
      <input
        type="text"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="glass-input w-full pl-10 pr-4 py-2.5 text-sm"
      />
    </div>
  );
}
```

### 11.6 `PageHeader` — Consistent page title bar

**File**: `src/components/ui/PageHeader.tsx`

```tsx
interface PageHeaderProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}

export function PageHeader({ title, subtitle, actions }: PageHeaderProps) {
  return (
    <div className="flex items-center justify-between mb-6">
      <div>
        <h1 className="font-heading text-xl font-bold text-[var(--text-primary)]">{title}</h1>
        {subtitle && <p className="text-sm text-[var(--text-secondary)] mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex items-center gap-3">{actions}</div>}
    </div>
  );
}
```

### 11.7 `EmptyState` — Illustrated empty placeholder

**File**: `src/components/ui/EmptyState.tsx`

```tsx
interface EmptyStateProps {
  icon?: React.ReactNode;
  title: string;
  description?: string;
  action?: React.ReactNode;
}

export function EmptyState({ icon, title, description, action }: EmptyStateProps) {
  return (
    <div className="glass-card flex flex-col items-center justify-center py-16 text-center">
      {icon && <div className="text-[var(--text-muted)] mb-4">{icon}</div>}
      <h3 className="text-md font-medium text-[var(--text-primary)] mb-1">{title}</h3>
      {description && <p className="text-sm text-[var(--text-secondary)] max-w-sm">{description}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
```

### 11.8 `TopBar` — Global header with search

**File**: `src/components/TopBar.tsx`

```tsx
import { Search, Bell, Moon } from 'lucide-react';
import { useAuthStore } from '@/stores/useAuthStore';

export function TopBar() {
  const user = useAuthStore((s) => s.user);
  const initials = (user?.displayName || user?.username || 'U')
    .split(' ').map(w => w[0]).join('').slice(0, 2).toUpperCase();

  return (
    <header className="glass-panel flex items-center justify-between px-6 py-3 m-3 mb-0 rounded-2xl">
      <div className="relative flex-1 max-w-md">
        <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-[var(--text-muted)]" />
        <input
          type="text"
          placeholder="Type in to search..."
          className="glass-input w-full pl-10 pr-4 py-2 text-sm rounded-xl"
        />
      </div>
      <div className="flex items-center gap-4">
        <button className="btn-icon btn-ghost p-2 rounded-lg">
          <Bell size={18} className="text-[var(--text-secondary)]" />
        </button>
        <button className="btn-icon btn-ghost p-2 rounded-lg">
          <Moon size={18} className="text-[var(--text-secondary)]" />
        </button>
        <div className="w-9 h-9 rounded-full bg-gradient-to-br from-[#7C5CFC] to-[#5C9DFC] flex items-center justify-center text-white text-xs font-semibold">
          {initials}
        </div>
      </div>
    </header>
  );
}
```

---

## 12. Design Pattern Library

### Pattern 1: Page Layout

Every page inside AppLayout should follow:

```jsx
<div className="p-6 max-w-6xl mx-auto animate-fade-in">
  <PageHeader title="..." subtitle="..." actions={<button className="btn btn-primary">...</button>} />
  {/* Content */}
</div>
```

### Pattern 2: Data Table Page

```jsx
<GlassCard padding="none">
  <div className="p-4 border-b border-[var(--border-divider)]">
    <SearchInput value={search} onChange={setSearch} placeholder="Search..." />
  </div>
  <div className="overflow-auto">
    <table className="glass-table">
      <thead>...</thead>
      <tbody>...</tbody>
    </table>
  </div>
  <div className="p-4 border-t border-[var(--border-divider)]">
    {/* Pagination */}
  </div>
</GlassCard>
```

### Pattern 3: Form Modal

```jsx
<Modal open={show} onClose={() => setShow(false)} title="Create Report"
  footer={
    <>
      <button className="btn btn-secondary" onClick={() => setShow(false)}>Cancel</button>
      <button className="btn btn-primary" onClick={handleSubmit}>Create</button>
    </>
  }
>
  <div className="space-y-4">
    <div>
      <label className="block text-sm text-[var(--text-secondary)] mb-1.5">Name</label>
      <input className="glass-input w-full px-3 py-2.5 text-sm" />
    </div>
  </div>
</Modal>
```

### Pattern 4: Stat Dashboard

```jsx
<div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 stagger-grid">
  <StatCard icon={<Database size={18} />} label="Tables" value={42} accentColor="text-blue-400" />
  <StatCard icon={<Users size={18} />} label="Active Users" value={12} accentColor="text-green-400" />
  ...
</div>
```

### Pattern 5: Pagination Bar

```jsx
<div className="flex items-center justify-between px-4 py-3">
  <span className="text-xs text-[var(--text-muted)]">
    Showing 1–20 of 148
  </span>
  <div className="flex items-center gap-1">
    <button className="btn btn-sm btn-ghost" disabled>Previous</button>
    <button className="btn btn-sm bg-[var(--accent)] text-white rounded-lg">1</button>
    <button className="btn btn-sm btn-ghost">2</button>
    <button className="btn btn-sm btn-ghost">3</button>
    <button className="btn btn-sm btn-ghost">Next</button>
  </div>
</div>
```

### Pattern 6: Builder Header Bar

```jsx
<div className="glass-panel flex items-center justify-between px-4 py-2.5 m-3 mb-0 rounded-2xl">
  <div className="flex items-center gap-3">
    <Link to="/reports" className="btn btn-icon btn-ghost">
      <ArrowLeft size={16} />
    </Link>
    <div>
      <h1 className="text-sm font-heading font-semibold">{reportName}</h1>
      <span className="text-[10px] text-[var(--text-muted)] font-mono">{reportCode}</span>
    </div>
    {isDirty && <Badge variant="warning">Unsaved</Badge>}
  </div>
  <div className="flex items-center gap-2">
    {/* action buttons */}
  </div>
</div>
```

---

## 13. File-by-File Checklist

### Phase 1 — Foundation (Do First)

| # | File | Action | Priority |
|---|---|---|---|
| 1 | [`index.html`](file:///d:/DataX/apps/web/index.html) | Add Google Fonts link tags | 🔴 Critical |
| 2 | [`tokens.css`](file:///d:/DataX/apps/web/src/styles/tokens.css) | Replace entirely with new tokens (Section 4) | 🔴 Critical |
| 3 | `src/styles/glass.css` **(NEW)** | Create glassmorphism utility classes (Section 5) | 🔴 Critical |
| 4 | [`index.css`](file:///d:/DataX/apps/web/src/index.css) | Add `@import "./styles/glass.css"`, update body styles | 🔴 Critical |
| 5 | [`tailwind.config.js`](file:///d:/DataX/apps/web/tailwind.config.js) | Update with new color/radius/shadow tokens (Section 6) | 🔴 Critical |

### Phase 2 — UI Components (Do Second)

| # | File | Action | Priority |
|---|---|---|---|
| 6 | `src/components/ui/GlassCard.tsx` **(NEW)** | Create reusable glass card | 🔴 Critical |
| 7 | `src/components/ui/Badge.tsx` **(NEW)** | Create badge component | 🔴 Critical |
| 8 | `src/components/ui/Modal.tsx` **(NEW)** | Create glass modal | 🔴 Critical |
| 9 | `src/components/ui/StatCard.tsx` **(NEW)** | Create stat card | 🟡 High |
| 10 | `src/components/ui/SearchInput.tsx` **(NEW)** | Create glass search input | 🟡 High |
| 11 | `src/components/ui/PageHeader.tsx` **(NEW)** | Create page header | 🟡 High |
| 12 | `src/components/ui/EmptyState.tsx` **(NEW)** | Create empty state | 🟢 Medium |
| 13 | `src/components/TopBar.tsx` **(NEW)** | Create top bar | 🟡 High |

### Phase 3 — Shell (Do Third)

| # | File | Action | Priority |
|---|---|---|---|
| 14 | [`AppLayout.tsx`](file:///d:/DataX/apps/web/src/components/AppLayout.tsx) | Glassmorphism sidebar + topbar + gradient canvas (Section 7) | 🔴 Critical |
| 15 | [`App.tsx`](file:///d:/DataX/apps/web/src/App.tsx) | Update root bg class to `bg-canvas` | 🔴 Critical |

### Phase 4 — Pages (Do Fourth)

| # | File | Action | Priority |
|---|---|---|---|
| 16 | [`LoginPage.tsx`](file:///d:/DataX/apps/web/src/features/auth/LoginPage.tsx) | Full glassmorphism redesign (Section 8.1) | 🔴 Critical |
| 17 | [`DashboardPage.tsx`](file:///d:/DataX/apps/web/src/features/dashboard/DashboardPage.tsx) | Bento grid + stat cards + glass cards (Section 8.2) | 🔴 Critical |
| 18 | [`ReportsPage.tsx`](file:///d:/DataX/apps/web/src/features/reports/ReportsPage.tsx) | Glass table + modal + badges (Section 8.3) | 🔴 Critical |
| 19 | [`DataSourcesPage.tsx`](file:///d:/DataX/apps/web/src/features/datasources/DataSourcesPage.tsx) | Same table pattern as Reports (Section 8.4) | 🟡 High |
| 20 | [`AdminDashboardPage.tsx`](file:///d:/DataX/apps/web/src/features/admin/AdminDashboardPage.tsx) | Stat cards + glass card restart section (Section 8.5) | 🟡 High |
| 21 | [`UserManagementPage.tsx`](file:///d:/DataX/apps/web/src/features/admin/UserManagementPage.tsx) | Glass table + modals (Section 8.6) | 🟡 High |
| 22 | [`AuditLogPage.tsx`](file:///d:/DataX/apps/web/src/features/admin/AuditLogPage.tsx) | Glass table + filter bar + badges (Section 8.7) | 🟡 High |
| 23 | [`TemplateLibraryPage.tsx`](file:///d:/DataX/apps/web/src/features/templates/TemplateLibraryPage.tsx) | Glass card list (Section 8.8) | 🟡 High |
| 24 | [`SqlBuilderPage.tsx`](file:///d:/DataX/apps/web/src/features/builder-sql/SqlBuilderPage.tsx) | Glass header + pill tabs + split pane (Section 8.9) | 🟡 High |
| 25 | [`VisualBuilderPage.tsx`](file:///d:/DataX/apps/web/src/features/builder-visual/VisualBuilderPage.tsx) | Glass step indicator + footer (Section 8.10) | 🟡 High |
| 26 | [`ReportRunnerPage.tsx`](file:///d:/DataX/apps/web/src/features/runner/ReportRunnerPage.tsx) | Glass header + filter panel + result table (Section 8.11) | 🟡 High |

### Phase 5 — Shared Components & Polish (Do Fifth)

| # | File | Action | Priority |
|---|---|---|---|
| 27 | [`DataTable.tsx`](file:///d:/DataX/apps/web/src/components/runner/DataTable.tsx) | Apply `glass-table` + `glass-card` wrapper | 🟡 High |
| 28 | [`Pagination.tsx`](file:///d:/DataX/apps/web/src/components/runner/Pagination.tsx) | Glass pagination bar pattern | 🟡 High |
| 29 | [`FilterBuilder.tsx`](file:///d:/DataX/apps/web/src/components/runner/FilterBuilder.tsx) | `glass-raised` groups, `glass-input` controls | 🟡 High |
| 30 | [`SortBuilder.tsx`](file:///d:/DataX/apps/web/src/components/runner/SortBuilder.tsx) | `glass-raised` rows | 🟢 Medium |
| 31 | [`ColumnSelector.tsx`](file:///d:/DataX/apps/web/src/components/runner/ColumnSelector.tsx) | `glass-card` wrapper + accent checkboxes | 🟢 Medium |
| 32 | [`ParametersPanel.tsx`](file:///d:/DataX/apps/web/src/components/runner/ParametersPanel.tsx) | `glass-raised` + `glass-input` | 🟢 Medium |
| 33 | [`ExportButton.tsx`](file:///d:/DataX/apps/web/src/components/runner/ExportButton.tsx) | `btn btn-secondary btn-sm` | 🟢 Medium |
| 34 | [`SaveTemplateDialog.tsx`](file:///d:/DataX/apps/web/src/components/runner/SaveTemplateDialog.tsx) | `Modal` component wrapper | 🟢 Medium |
| 35 | [`LargeInputDialog.tsx`](file:///d:/DataX/apps/web/src/components/runner/LargeInputDialog.tsx) | `Modal` component wrapper | 🟢 Medium |
| 36 | [`CompatibilityBanner.tsx`](file:///d:/DataX/apps/web/src/components/runner/CompatibilityBanner.tsx) | `GlassCard` + warning/error border | 🟢 Medium |
| 37 | [`SQLEditor.tsx`](file:///d:/DataX/apps/web/src/components/sql/SQLEditor.tsx) | Glass-themed CodeMirror wrapper | 🟢 Medium |
| 38 | [`ColumnMetaTable.tsx`](file:///d:/DataX/apps/web/src/components/sql/ColumnMetaTable.tsx) | `glass-table` pattern | 🟢 Medium |
| 39 | [`FilterFieldTable.tsx`](file:///d:/DataX/apps/web/src/components/sql/FilterFieldTable.tsx) | `glass-table` pattern | 🟢 Medium |
| 40 | [`ParameterTable.tsx`](file:///d:/DataX/apps/web/src/components/sql/ParameterTable.tsx) | `glass-table` pattern | 🟢 Medium |
| 41 | [`TestPanel.tsx`](file:///d:/DataX/apps/web/src/components/sql/TestPanel.tsx) | `glass-card` wrapper | 🟢 Medium |
| 42 | [`WarningsPanel.tsx`](file:///d:/DataX/apps/web/src/components/sql/WarningsPanel.tsx) | `glass-raised` warning rows | 🟢 Medium |
| 43 | [`SourceStep.tsx`](file:///d:/DataX/apps/web/src/features/builder-visual/SourceStep.tsx) | `glass-card` source tiles | 🟢 Medium |
| 44 | [`ColumnsStep.tsx`](file:///d:/DataX/apps/web/src/features/builder-visual/ColumnsStep.tsx) | `glass-table` column list | 🟢 Medium |
| 45 | [`FiltersStep.tsx`](file:///d:/DataX/apps/web/src/features/builder-visual/FiltersStep.tsx) | Reuse updated FilterBuilder | 🟢 Medium |
| 46 | [`ParametersStep.tsx`](file:///d:/DataX/apps/web/src/features/builder-visual/ParametersStep.tsx) | `glass-card` parameter forms | 🟢 Medium |
| 47 | [`SortingStep.tsx`](file:///d:/DataX/apps/web/src/features/builder-visual/SortingStep.tsx) | `glass-raised` sort rules | 🟢 Medium |
| 48 | [`ReviewStep.tsx`](file:///d:/DataX/apps/web/src/features/builder-visual/ReviewStep.tsx) | Summary `glass-card` blocks | 🟢 Medium |

---

## Summary

**Total files to modify**: 26 existing files
**Total new files to create**: 10 (1 CSS + 9 TSX components)
**Estimated effort**: ~2–3 focused sessions

### Migration Strategy

1. **Phase 1 — Foundation** (Items 1–5): Design tokens + glass utilities + Tailwind config. Everything will look slightly broken but functional.
2. **Phase 2 — Components** (Items 6–13): Create reusable UI primitives. No pages break.
3. **Phase 3 — Shell** (Items 14–15): AppLayout + App. The biggest visual shift — gradient canvas + glass sidebar appears.
4. **Phase 4 — Pages** (Items 16–26): Update each page to use new components and patterns. Most impactful.
5. **Phase 5 — Polish** (Items 27–48): Shared components adopt glass patterns. Final consistency pass.

> **Key Rule**: The backward-compat aliases in `tokens.css` mean the old `--surface-*`, `--ink-*`, `--border-default` names still work during migration. Pages will function throughout; they'll just look "half-migrated" until their specific class updates land.
