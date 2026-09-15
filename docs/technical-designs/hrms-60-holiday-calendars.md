# HRMS-60 — Holiday Calendars (Organization + Country)

**Ticket:** HRMS-60 · Configure Holiday Calendars at Organization & Country Level  
**Plane:** `mitt-arv` / HRMS  
**Schema stance:** Evolve existing `HolidayCalendar` / `Holiday` tables — no parallel model.  
**Naming:** In this product, **organization** means the instance (superadmin / `/god`). A tenant workspace is an **entity**. Holiday calendars are organization-scoped, not entity-scoped.

---

## 1. Purpose

Organization admins configure **instance-owned holiday calendars** keyed by **Country + Year**. Holidays live inside a calendar with typed classification (`public` | `company` | `optional`). Employee assignment, payroll, and attendance consumption are **out of scope**; the model must leave clean extension points for those later.

---

## 2. Current baseline vs ticket

| Concern         | Previous (entity Policies)                   | HRMS-60 target                                                  |
| --------------- | -------------------------------------------- | --------------------------------------------------------------- |
| Ownership       | Entity `organizationId` (+ optional company) | **Organization (instance) only** — no entity FK                 |
| Country         | Optional free text                           | **Required ISO-3166-1 alpha-2**                                 |
| Uniqueness      | None / entity+country+year                   | `@@unique([country, year])` at organization scope               |
| Status          | Column exists; UI barely uses it             | Active/Inactive + filter; only Active for future applicability  |
| Holiday shape   | `name`, `date`, `optional` bool              | `name`, `date`, **`holidayType`**, `description?`               |
| Duplicate dates | Not enforced                                 | Unique `(calendarId, date)`                                     |
| CRUD            | Create calendar, add/delete holiday only     | Full calendar CRUD + status; holiday edit                       |
| Module layout   | Nested inside policies / entity module       | Dedicated `instance/holiday-calendar/` module                   |
| Listing         | Nested cards                                 | Table: Name · Country · Year · Status · Holiday count · Actions |
| UI              | Entity Policies → Holidays                   | Superadmin **Calendar settings** side-panel item                |

---

## 3. Architecture (modular)

```
apps/superadmin
  modules/calendars/CalendarSettingsPage.tsx  ← Calendar settings nav
  modules/admin/nav.ts                        ← "Calendar settings"
apps/web
  pages/OrgPoliciesPage.tsx                   ← leave + shifts only
apps/api
  modules/instance/holiday-calendar/
    holiday-calendar.routes.ts   ← HTTP surface (superadmin)
    holiday-calendar.validation.ts
    serialize-holiday-calendar.ts
    holiday-calendar.constants.ts
    holiday-calendar.validation.test.ts
  app.ts  →  mount /api/platform/holiday-calendars
```

**AuthZ:** `requireAuth` + `requireSuperadmin` (organization admin). Entity `leave.*` permissions are not used here.

---

## 4. Data model

### 4.1 `HolidayCalendar`

| Column     | Notes                                               |
| ---------- | --------------------------------------------------- |
| `id`       | UUID                                                |
| `name`     | Display label                                       |
| `year`     | Int 2000–2100                                       |
| `country`  | **Required** `CHAR(2)` ISO code (catalog-validated) |
| `status`   | `active` \| `inactive`                              |
| timestamps | `createdAt`, `updatedAt`                            |

**Removed:** entity `organizationId`, `companyId`.

**Constraint:** `UNIQUE (country, year)` — one calendar per country/year for the organization (instance).

### 4.2 `Holiday`

| Column                       | Notes                                                  |
| ---------------------------- | ------------------------------------------------------ |
| `calendarId`, `name`, `date` | Existing                                               |
| `holidayType`                | `public` \| `company` \| `optional` (catalog constant) |
| `description`                | Optional ≤ 500 chars                                   |
| timestamps                   | Existing                                               |

**Constraint:** `UNIQUE (calendarId, date)`.

### 4.3 Extension points (not built now)

- Entity/employee assignment to a calendar
- Import adapters (government feeds)
- Region/state calendars as child scope later

---

## 5. API contracts

Base: `/api/platform/holiday-calendars`  
AuthZ: platform superadmin only.

| Method | Path            | Behavior                                                                                 |
| ------ | --------------- | ---------------------------------------------------------------------------------------- |
| GET    | `/`             | List + `search`, `status`, `year`, `country`; includes `holidayCount`                    |
| POST   | `/`             | Create; require name/year/country/status; unique country+year                            |
| GET    | `/:id`          | Detail with holidays                                                                     |
| PUT    | `/:id`          | Update; **block country change** if holidays exist (unless `confirmCountryChange: true`) |
| PATCH  | `/:id/status`   | active/inactive                                                                          |
| DELETE | `/:id`          | Cascade holidays (Prisma)                                                                |
| POST   | `/:id/holidays` | Add; reject duplicate date; date year must match calendar year                           |
| PUT    | `/holidays/:id` | Edit holiday                                                                             |
| DELETE | `/holidays/:id` | Remove                                                                                   |

Envelope: `{ success, data, message?, fields?, code? }`.

---

## 6. UI

Superadmin side panel → **Calendar settings** (`/god/platform/calendars`):

1. Toolbar: search, status filter, year filter, country filter, Add calendar
2. Table listing per ticket
3. Row actions: Open / Edit / Activate|Deactivate / Delete
4. Detail panel: holiday table with type + description; Add / Edit / Remove
5. Country via `/api/catalog/countries` select (ISO), not free text

Entity **Policies** keeps Leave types and Shift types only.

---

## 7. Validation rules (server-enforced)

- Name/year/country/status required on calendar
- Country must resolve via country catalog (`isSupportedCountry`)
- Holiday name/date/type required
- Duplicate date → `409` `holiday_date_exists`
- Duplicate country+year → `409` `calendar_scope_exists`
- Holiday date year ≠ calendar year → `400`

---

## 8. Delivery

1. Design (this doc)
2. Migration + platform module + tests
3. Superadmin Calendar settings + remove entity Holidays tab
4. PR against `dev`

### Definition of done

- [x] Organization can maintain independent calendars per country/year
- [x] Types Public/Company/Optional
- [x] No company / entity FK on calendar
- [x] Listing columns + search/filter
- [x] Duplicate date blocked
- [x] Superadmin Calendar settings nav entry
