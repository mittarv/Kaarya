# HRMS-60 — Holiday Calendars (Organization + Country)

**Ticket:** HRMS-60 · Configure Holiday Calendars at Organization & Country Level  
**Plane:** `mitt-arv` / HRMS  
**Schema stance:** Evolve existing `HolidayCalendar` / `Holiday` tables — no parallel model.  
**Audience:** Open-source modular HRMS (pluggable org config, no hard-coded country or company coupling).

---

## 1. Purpose

Admins configure **organization-owned holiday calendars** keyed by **Organization + Country + Year**. Holidays live inside a calendar with typed classification (`public` | `company` | `optional`). Employee assignment, payroll, and attendance consumption are **out of scope**; the model must leave clean extension points for those later.

---

## 2. Current baseline vs ticket

| Concern         | Today (`origin/dev`)                      | HRMS-60 target                                                  |
| --------------- | ----------------------------------------- | --------------------------------------------------------------- |
| Ownership       | `organizationId` (+ optional `companyId`) | **Org only** — drop company coupling                            |
| Country         | Optional free text                        | **Required ISO-3166-1 alpha-2**                                 |
| Uniqueness      | None                                      | `@@unique([organizationId, country, year])`                     |
| Status          | Column exists; UI barely uses it          | Active/Inactive + filter; only Active for future applicability  |
| Holiday shape   | `name`, `date`, `optional` bool           | `name`, `date`, **`holidayType`**, `description?`               |
| Duplicate dates | Not enforced                              | Unique `(calendarId, date)`                                     |
| CRUD            | Create calendar, add/delete holiday only  | Full calendar CRUD + status; holiday edit                       |
| Module layout   | Nested inside `policies.routes.ts`        | Dedicated `holiday-calendar/` module                            |
| Listing         | Nested cards                              | Table: Name · Country · Year · Status · Holiday count · Actions |

---

## 3. Architecture (modular)

```
apps/web
  ui/OrgHolidayCalendars.tsx     ← Policies → Holidays tab panel (isolated)
  lib/types.ts                   ← HolidayCalendar / Holiday types
apps/api
  modules/organization/holiday-calendar/
    holiday-calendar.routes.ts   ← HTTP surface
    holiday-calendar.validation.ts
    holiday-calendar.serialize.ts
    holiday-calendar.constants.ts
    holiday-calendar.validation.test.ts
  app.ts  →  mount /api/org/holiday-calendars
  policies.routes.ts             ← leave + shifts only (holidays extracted)
```

**Why extract:** Policies today mixes leave, holidays, and shifts. Open-source consumers should enable/replace holiday calendars without touching leave/shift code. Permissions stay `leave.view` / `leave.edit` for MVP (existing UAM); catalog split to `holidays.*` can follow without schema change.

---

## 4. Data model

### 4.1 `HolidayCalendar`

| Column                 | Notes                                               |
| ---------------------- | --------------------------------------------------- |
| `id`, `organizationId` | Tenant scope                                        |
| `name`                 | Display label                                       |
| `year`                 | Int 2000–2100                                       |
| `country`              | **Required** `CHAR(2)` ISO code (catalog-validated) |
| `status`               | `active` \| `inactive`                              |
| timestamps             | `createdAt`, `updatedAt`                            |

**Removed:** `companyId` — calendars are org master data; future employee↔calendar assignment does not need department/company inheritance.

**Constraint:** `UNIQUE (organizationId, country, year)`.

### 4.2 `Holiday`

| Column                       | Notes                                                  |
| ---------------------------- | ------------------------------------------------------ |
| `calendarId`, `name`, `date` | Existing                                               |
| `holidayType`                | `public` \| `company` \| `optional` (catalog constant) |
| `description`                | Optional ≤ 500 chars                                   |
| timestamps                   | Existing                                               |

**Removed:** `optional` boolean (migrated: `true` → `optional`, `false` → `public`).

**Constraint:** `UNIQUE (calendarId, date)`.

### 4.3 Extension points (not built now)

- `Membership.holidayCalendarId` or assignment table for employee binding
- Import adapters (government feeds) behind an interface
- Region/state calendars as child scope later

---

## 5. API contracts

Base: `/api/org/holiday-calendars`  
AuthZ: `leave.view` (read), `leave.edit` (write). Always filter by `req.organizationId`.

| Method | Path            | Behavior                                                                                 |
| ------ | --------------- | ---------------------------------------------------------------------------------------- |
| GET    | `/`             | List + `search`, `status`, `year`, `country`; includes `holidayCount`                    |
| POST   | `/`             | Create; require name/year/country/status; unique org+country+year                        |
| GET    | `/:id`          | Detail with holidays                                                                     |
| PUT    | `/:id`          | Update; **block country change** if holidays exist (unless `confirmCountryChange: true`) |
| PATCH  | `/:id/status`   | active/inactive                                                                          |
| DELETE | `/:id`          | Cascade holidays (Prisma); audit                                                         |
| POST   | `/:id/holidays` | Add; reject duplicate date; date year should match calendar year                         |
| PUT    | `/holidays/:id` | Edit holiday (scoped via calendar.organizationId)                                        |
| DELETE | `/holidays/:id` | Remove                                                                                   |

Envelope: `{ success, data, message?, fields?, code? }`.

Audit actions: `HOLIDAY_CALENDAR_CREATED|UPDATED|STATUS_CHANGED|DELETED`, `HOLIDAY_CREATED|UPDATED|DELETED`.

---

## 6. UI

Policies → Holidays tab hosts `OrgHolidayCalendars`:

1. Toolbar: search, status filter, year filter, Add calendar
2. Table listing per ticket
3. Row actions: Open / Edit / Activate|Deactivate / Delete
4. Detail fold or modal: holiday table with type + description; Add / Edit / Remove
5. Country via shared `CountrySelect` (ISO), not free text

---

## 7. Validation rules (server-enforced)

- Name/year/country/status required on calendar
- Country must resolve via country catalog (`resolveCountryCode`)
- Holiday name/date/type required
- Duplicate date → `409` `holiday_date_exists`
- Duplicate org+country+year → `409` `calendar_scope_exists`
- Holiday date year ≠ calendar year → `400`

---

## 8. Delivery

1. Design (this doc)
2. Migration + module + tests
3. UI panel + wire Policies tab
4. PR against `dev`

### Definition of done

- [ ] Org can maintain independent calendars per country/year
- [ ] Types Public/Company/Optional
- [ ] No company FK on calendar
- [ ] Listing columns + search/filter
- [ ] Duplicate date blocked
- [ ] Country change guarded when holidays exist
- [ ] Unit tests for validation helpers
- [ ] CI green

---

## 9. Risks

| Risk                                    | Mitigation                                                                |
| --------------------------------------- | ------------------------------------------------------------------------- |
| Existing rows with null country         | Migration backfill to `XX` + force edit, or delete empty orphan calendars |
| Open PRs using company-scoped calendars | None on `dev`; document break of unused `companyId`                       |
| Permission naming                       | Keep `leave.*` for now; document follow-up catalog split                  |
