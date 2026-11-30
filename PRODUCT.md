# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

<!-- inferred from repo; not confirmed by the user this session -->

- Primary: an ops/infrastructure engineer on call, already running Uptime Kuma, who opens this dashboard during or after an incident to see *what is down right now* and *what is about to expire*.
- Situation: short, repeated glances at a browser — desktop at a desk, and often a phone while away from it. Time-to-answer matters more than depth of exploration.
- Job to be done: "Tell me in one screen which monitors are down, how bad the fleet looks, and which TLS certificates or domains will lapse in the next three weeks — without me logging into Uptime Kuma and reading its UI."

## Product Purpose

A read-only companion dashboard for an existing Uptime Kuma instance. It reads the Kuma database directly and presents three focused views:

1. Down monitors, with last-down time, ping, heartbeat counts, error message, and error-category filters.
2. TLS certificates expiring within 21 days.
3. Domains expiring within 21 days.

Success is a responder getting an actionable answer from one glance, and never seeing a number the data does not support.

## Positioning

It is a *lens*, not a second monitoring stack: no agent, no probes, no writes, no credential of its own beyond a read-only DB user. A neighboring product could not truthfully copy "reads your existing Kuma database and shows only the three things you must act on today".

## Operating Context

- The database is external and owned by Uptime Kuma: MariaDB/MySQL or SQLite (`DB_TYPE`, `DB_PATH`, or `DB_HOST/DB_PORT/DB_NAME/DB_USER/DB_PASS`). The project is strictly **read-only** against it — schema changes are forbidden.
- Domain facts come from a `domain_expiry` table (`domain`, `expiry`, `last_expiry_notification_sent`) read the same read-only way as Kuma's own tables.
- Refresh is automatic: frontend polls every 5 s; the API caches responses for 5 s and serves stale cache instead of an error when the DB read fails.
- Deployed as two Docker services behind nginx (static frontend + Express API on `/api`); local dev is two terminal processes.

## Capabilities and Constraints

Endpoints (contract lives in `shared/index.ts`):

- `GET /api/down-monitors` → `{ total, data, stats }`; `stats` is a per-status aggregate of the fleet (up / down / pending / maintenance / unknown / pause / active), with `active` propagated parent→child.
- `GET /api/ssl-expired` → `{ total, data, active_tls_monitored }`; `data` only holds certificates expiring within **21 days**; `active_tls_monitored` is the whole active TLS fleet and is *not* filtered by the 21-day window.
- `GET /api/domain-expired` → `{ total, data, active_domains_monitored }`; same 21-day window rule; `active_domains_monitored` is `COUNT(DISTINCT domain)` across the table.

Known constraints (engineering commitments already made — preserve them):

- Error categories (`DNS`, `REFUSED`, `UNREACHABLE`, `TIMEOUT`, `TLS`, `HTTP_5XX`, `HTTP_4XX`, `OTHER`) are matched from the heartbeat message text in `frontend/src/lib/errors.ts`.
- Navigation is tab state (`dashboard` | `ssl` | `domain`), not a router. "Teams" and "Settings" are decorative and have no behavior.
- Every source file stays under 200 lines; shared presentation logic lives in `lib/expiry.ts`, shared markup in shared components — no duplicated page markup.
- No new dependency, feature, or service without the user's explicit permission.
- Frontend trust boundary: every API response is runtime-validated before it reaches React; no `as` casting of `res.json()`.

Explicitly undecided / not backed by data:

- `Global Uptime` on the dashboard is a **mock value** computed in `hooks/useDashboardState.ts`; it is not from the API. Footer `v2.4.0` is static decoration.
- No uptime history, incident timeline, alerting, or write actions exist or are planned.

## Brand Commitments

- Product name in the UI: **Down Monitors** — exactly two words, capital D and M, matching the sidebar wordmark and footer. Logo mark is `BrandLogoIcon`; brand accent is `brand-500` (`#2563EB`) defined in `frontend/src/index.css`.
- No legacy product/brand token may appear in source, docs, or rendered UI: `grep -rin 'up[p]ly' . --exclude-dir={node_modules,.git,dist}` must return zero rows (the bracketed pattern matches the old token without reintroducing it as a literal — keep the brackets when quoting this check). Renaming the brand touches two places at once — the export in `components/navIcons.tsx` and every call site — so grep call sites before renaming.
- "Uptime Kuma Dashboard" / "Uptime Kuma" is the **upstream** product name (document `<title>`, H1 in `Header.tsx`), not this product's brand. It stays unless explicitly changed.
- Voice: plain, operational, unembellished. Labels name the thing ("Filter by error", "Active TLS Monitored"), never tease or market.
- Both light and dark themes are first-class; every color token must have a dark counterpart.

## Evidence on Hand

- The real data shape and semantics are documented in `shared/index.ts` and `AGENTS.md`; those are the authority for any number shown.
- No customers, testimonials, case studies, press, benchmarks, or screenshots exist. Do not invent any.
- `AGENTS.md` is the engineering contract (architecture, endpoints, module map, container layout) and outranks README where they differ.

## Product Principles

1. **Read-only truth.** Nothing here mutates the monitoring system, and no number is shown that the database does not produce.
2. **One glance, then act.** Ranking, badges, and color exist to point at what needs attention in the next few seconds — not to be explored.
3. **Absence is explicit.** A failed read keeps the last good data and says so; a missing value is omitted, never coerced to zero.
4. **Small, shared pieces.** Every repeated UI job has exactly one module; duplication is a defect, not a shortcut.
5. **Operational calm.** The interface stays quiet at rest so that red means something.

## Accessibility & Inclusion

- Badge color pairs carry a documented WCAG 2.1 AA contrast contract (light and dark) in `frontend/src/lib/errors.ts`; any new color pair must meet it in both themes.
- Live updates are announced politely; filtering and loading states are exposed to assistive tech (see the `aria-live` region in `App.tsx`).
- Status is never conveyed by color alone — every badge carries a text label.
