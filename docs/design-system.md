# Kaarya design system

This is the visual standard for `apps/web` and `apps/superadmin`. Build new screens from these tokens and classes. Do not invent a second button, dropdown, or palette.

The Figma file [HRMS Design System](https://www.figma.com/design/w1LZQj97QZBmxssR4KcdML/HRMS---Design-System?node-id=0-1) is a color reference. Its primary (`#2a3878`) matches `--primary` in the organization app. Its type styles use Inter. Kaarya does not. Headings stay Poppins. Body text and controls stay Plus Jakarta Sans. Do not add Inter, Roboto, or Lato.

Tokens live in `:root` in `apps/web/src/index.css`. Use the CSS variables. Do not paste a hex that already has a token.

## Type

| Use                                          | Family            | Token       |
| -------------------------------------------- | ----------------- | ----------- |
| Body, labels, buttons, inputs, tables, menus | Plus Jakarta Sans | `--sans`    |
| `h1`–`h6`                                    | Poppins           | `--heading` |

Named scales are in `packages/config/tailwind/typography.css`. Product screens use these sizes:

| Role          | Size / line height  | Weight            |
| ------------- | ------------------- | ----------------- |
| Page title    | 24px / 32px         | 600–700           |
| Section title | 20px / 28px         | 600               |
| Body          | 16px / 24px         | 400               |
| Control label | 0.92rem, weight 600 | Plus Jakarta Sans |
| Helper text   | 0.8rem / 1.4        | 500, `--muted`    |
| Table text    | 0.92rem             | 400, header 700   |
| Small button  | 0.875rem / 1.2      | 650               |

Workspace page titles stay at 24px. Do not use the 40px display heading on an operational screen.

## Color

| Role                          | Token                                                   | Value                           |
| ----------------------------- | ------------------------------------------------------- | ------------------------------- |
| Primary                       | `--primary`                                             | `#2a3878`                       |
| Primary hover                 | `--primary-hover`                                       | `#354796`                       |
| Primary pressed               | `--primary-pressed`                                     | `#202b60`                       |
| Text on primary               | `--on-primary`                                          | `#ffffff`                       |
| Page background               | `--bg`                                                  | `#f7f8fc`                       |
| Surface                       | `--surface`                                             | `#ffffff`                       |
| Text                          | `--text`                                                | `#000f2d`                       |
| Secondary text                | `--muted`                                               | `#62677b`                       |
| Border                        | `--line`                                                | `#e5e7eb`                       |
| Link and focus                | `--link`, `--focus`                                     | `#2a3878`, `#354796`            |
| Disabled fill                 | `--primary-disabled`                                    | `#d0d5dd`                       |
| Disabled label                | `--primary-disabled-text`                               | `#a1acc5`                       |
| Danger                        | `--danger`                                              | `#b42318`                       |
| Danger surface / line / text  | `--danger-surface`, `--danger-line`, `--danger-text`    | `#fef2f2`, `#fca5a5`, `#991b1b` |
| Warning                       | `--warning`                                             | `#f59e0b`                       |
| Warning surface / line / text | `--warning-surface`, `--warning-line`, `--warning-text` | `#fffbeb`, `#fde68a`, `#b45309` |
| Success                       | `--success`                                             | `#059669`                       |
| Success surface / line / text | `--success-surface`, `--success-line`, `--success-text` | `#ecfdf5`, `#a7f3d0`, `#065f46` |

Required markers and field errors use `#b42346`.

Instance branding may repaint `--primary` at runtime. Controls still read `var(--primary)`. Do not hardcode `#2a3878` on a control that should follow the organization color.

## Space and radius

| Token                | Value                           | Use                                           |
| -------------------- | ------------------------------- | --------------------------------------------- |
| `--touch`            | 2.75rem (44px)                  | Minimum height of inputs and the large button |
| `--btn-radius`       | 0.5rem (8px)                    | Buttons                                       |
| Field radius         | 0.9rem                          | Text inputs, native selects, textareas        |
| Dropdown trigger     | 0.85rem                         | `.custom-select-trigger`                      |
| Dropdown menu        | 0.9rem                          | `.custom-select-menu`                         |
| Menu item            | 0.7rem                          | Option buttons                                |
| `--radius`           | 0.9rem–1.4rem                   | Dialogs                                       |
| `--gap`              | 0.75rem–1.5rem                  | Stacks of sections                            |
| Label-to-control gap | 0.35rem                         | `label` and `.field`                          |
| Focus ring           | 2px solid `--focus`, offset 2px | Keyboard focus                                |

## Button

Use `.btn-primary` for the main action and `.btn-secondary` for the next action. One primary button per toolbar or dialog footer.

Shared rules for `.btn-primary` and `.btn-secondary`:

- Display: inline flex, centered, gap `0.4rem`
- Min height: `2.25rem`
- Padding: `0.45rem 0.95rem`
- Radius: `--btn-radius` (8px)
- Font: Plus Jakarta Sans, `0.875rem`, weight 650, line-height 1.2
- White space: nowrap

|                        | Background                            | Text           | Border               |
| ---------------------- | ------------------------------------- | -------------- | -------------------- |
| Primary                | `--primary`                           | `--on-primary` | `--primary`          |
| Primary hover / focus  | `--primary-hover`                     | `--on-primary` | `--primary-hover`    |
| Secondary              | `--surface`                           | `--text`       | `--line`             |
| Secondary hover        | 7% `--primary` mixed into `--surface` | `--text`       | `--line`             |
| Secondary danger       | `#fff8f7`                             | `#b42318`      | `#f0c2bc`            |
| Secondary danger hover | `#fdeceb`                             | `#9f1d14`      | `#f0c2bc`            |
| Disabled               | unchanged fill, opacity 0.55          |                | cursor `not-allowed` |

Danger is `.btn-secondary.is-danger`. Do not make a destructive action the primary blue button.

The large `.btn` is for auth and setup only: padding `0.8rem 1.2rem`, min-height `--touch`, weight 700, no border, fill `--primary`. Hover uses `--primary-hover`. Pressed uses `--primary-pressed`. Disabled uses `--primary-disabled` and `--primary-disabled-text`. `.btn.ghost` is transparent with a `--line` border and `--text` label. `.btn.btn-sm` uses the same padding as `.btn-primary` (`0.45rem 0.95rem`) at `0.88rem`.

A busy button keeps its label and adds `.is-busy` (`cursor: wait`). Do not swap the label for a spinner-only control.

`.text-btn` is a link-styled action: no border, no padding, weight 600, color `--link`. `.text-btn.is-danger` is `#dc2626`.

## Dropdown

Use `Select` in `apps/web/src/ui/Select.tsx`. Do not style a new menu per page.

**Trigger** (`.custom-select-trigger`)

- Width 100%, flex, align center, gap `0.6rem`
- Min height `--touch` (44px)
- Padding `0.7rem 0.8rem 0.7rem 0.95rem`
- Border `1px solid var(--line)`, radius `0.85rem`
- Background `#ffffff`, text `--text`, font Plus Jakarta Sans, line-height 1.45
- Value truncates with ellipsis
- Placeholder (`.is-placeholder`) uses `--muted`
- Chevron is 1.4rem, absolute, `right: 0.55rem`, vertically centered, color `--muted`
- Disabled: opacity 0.65, cursor `not-allowed`

Compact trigger (`.custom-select.is-compact`): min-height `2.4rem`, padding `0.4rem 1.05rem 0.4rem 0.75rem`, font-size `0.88rem`.

**Menu** (`.custom-select-menu`)

- Opens `0.3rem` below the trigger, or above when `.is-open-above`
- Padding `0`, max-height `20rem`, internal scroll inside `.custom-select-list` with visible thin scrollbar
- Border `1px solid var(--line)`, radius `0.9rem`, background `var(--surface)`
- Shadow `0 12px 32px` at 14% `--navy`
- Portaled menus use `position: fixed` and `z-index: var(--z-popover)` so they sit above dialogs

**Option**

- Full width, left aligned, padding `0.52rem 0.7rem`, radius `0.65rem`
- Font Plus Jakarta Sans, color `--text`, line-height 1.4, wraps long labels cleanly
- Hover / keyboard focus (`.is-highlighted`): tinted surface with `1px solid var(--line)` border
- Selected (`.is-on`): background 12% `--primary` mixed into `--surface`, border 26% `--primary`
- Label: `0.875rem`, weight 500 (600 when selected). Description under it: `0.78rem`, weight 400, `--muted`, one line with ellipsis

**Search inside the menu** (when searchable, or when there are more than 8 options)

- Pinned above `.custom-select-list` in `.custom-select-search-wrap` so it stays visible while options scroll
- Padding `0.45rem 0.65rem`, radius `0.65rem`, font-size `0.875rem`
- Border `1px solid var(--line)`, subtle tinted surface with leading search icon

A native `select` is only for places that already use one. It matches the text field: min-height 44px, radius `0.9rem`, padding `0.75rem 0.9rem`, extra right padding `2.4rem`, and the chevron sits `0.9rem` from the right.

## Text field

`input` (except color, checkbox, radio, and file), `textarea`, and native `select`:

- Width 100%, min-height `--touch`
- Border `1px solid var(--line)`, radius `0.9rem`
- Background `--surface`, text `--text`
- Padding `0.75rem 0.9rem`
- Font Plus Jakarta Sans, inherited size
- Placeholder `--muted`
- Textarea min-height `6rem`, resize vertical

**Label** sits above the control. `label` and `.field` are a grid with `0.35rem` gap, `0.92rem`, weight 600. Required fields show a `*` in `#b42346` (`.req`, or the automatic marker). Helper text (`.field-help`) is `0.8rem`, weight 500, `--muted`, and spans the full row.

**Error** (`.field-error`) sits under the control that failed: `#b42346`, `0.88rem`, weight 600, margin 0. Keep the value the user typed.

Focus uses the shared ring: `outline: 2px solid var(--focus)` and `outline-offset: 2px`.

## Checkbox

- `1.15rem` square, radius `0.32rem`, border `1.5px`
- Unchecked: surface fill, border 28% `--navy` mixed into `--line`
- Checked: fill and border `--primary`, white check
- Disabled: opacity 0.5
- The label sits beside it, not inside the box (`.check` is `auto 1fr` with `0.6rem` gap)

## Callout

Use `Callout` (`apps/web/src/ui/Callout.tsx`) and `.app-callout`.

- Grid: icon, body, close
- Padding `0.95rem 1.05rem 1rem 1.1rem`, gap `0.75rem 0.9rem`, radius `1.15rem`
- Left accent bar 3px, icon circle `2.25rem`
- Title `0.95rem`, weight 700, `--text`
- Copy `0.84rem`, line-height 1.5, `--muted`

| Tone    | Class          | Accent               |
| ------- | -------------- | -------------------- |
| Default | `.app-callout` | `--teal` (`#2a3878`) |
| Info    | `.is-info`     | `#455ac3`            |
| Warning | `.is-warning`  | `#d97706`            |
| Danger  | `.is-danger`   | `#e11d48`            |

## Snackbar

Use `Snackbar` and `.app-snackbar`.

- Fixed to the bottom center, max-width `32rem`
- Padding `0.85rem 1.15rem`, gap `0.85rem`, radius `0.85rem`
- Message `0.92rem`, weight 500, line-height 1.4
- Success: `--success-surface` background, `--success-line` border, `--success-text` copy, `--success` icon
- Error: `--danger-surface`, `--danger-line`, `--danger-text`, `--danger` icon

## Dialog

Use the existing dialog components (`ConfirmDialog`, `FormModal`, `GuideModal`).

- Overlay: 45% `--navy`, padding `1rem`
- Panel (`.guide-modal`): surface, radius `--radius`, padding `1.2rem 1.3rem 1.3rem`
- Width `min(36rem, 100%)`, wide `min(52rem, 100%)`
- Max height `min(88svh, 44rem)` so the footer stays on screen
- Shadow `0 24px 70px` at 28% `--navy`
- Title is an `h2` in Poppins
- Primary action on the right, secondary on its left. Destructive confirm uses `.btn-secondary.is-danger`

Menus stay above dialogs: `--z-overlay` is 1000, `--z-popover` is 10100.

## Table

Use `.data-table` inside `.table-wrap`.

| Part                       | Standard                                                                                                  |
| -------------------------- | --------------------------------------------------------------------------------------------------------- |
| Outer outline              | `1px solid #d5d9e0`, `12px` radius, white surface                                                         |
| Header background and text | `#f7f9fc` background; `#53627d` text                                                                      |
| Header type and spacing    | 13px, weight 500, line-height 1.4, padding `14px 20px`                                                    |
| Body background            | White for every cell and row; no alternating gray rows or gray hover fill                                 |
| Body type and spacing      | 14px, line-height 1.45, normal weight 400, padding `16px 20px`                                            |
| Row divider                | `1px solid #e9edf2`                                                                                       |
| Pagination footer          | White surface, light top divider, row range on the left, controls on the right                            |
| Page controls              | Previous, current page, next; 34px square controls with 6px corners; active fill `#1e3a52` and white text |

The shared implementation is at the end of `apps/web/src/index.css`. Keep the
specific header colors above even when other page-level color tokens differ.
Do not add per-table zebra striping, bold body defaults, or different cell
padding. Column headers stay visible in a bounded table viewport: the header
and body are one table, the header background is opaque (`#f7f9fc`), and
pagination sits outside the scrolling rows. Preserve semantic emphasis on
individual values only when the data calls for it. Keep empty-state text
centered and muted.

`.data-table` currently has a `44rem` minimum width for tables without
pagination. A table using `useResponsivePageSize` must fit its container without
horizontal scrolling: the shared responsive-pagination class removes the
minimum width and wraps cell content to fit. Keep paginated rows in normal page
flow so the footer remains below them. Wide, non-paginated tables may retain
horizontal overflow when needed to keep their columns readable.

### Responsive table pagination

- Use `useResponsivePageSize` from `apps/web/src/lib/useResponsivePageSize.ts`
  for each paginated Karya table. Determine the page size from the table's
  available viewport height and measured header/row heights, then cap it at 10.
  The hook may return fewer than 10 rows. It must never return more.
- A table page shows at most 10 data rows. More than 10 matching rows are
  paginated. When 10 or fewer matching rows all fit, omit the pager and keep
  the table layout the same.
- Paginated tables wrap cell content when the columns fit. Allow horizontal
  scrolling only for a genuinely wide table, in the same container as the
  sticky header so columns stay aligned.
- Recalculate on viewport and observed layout resize. Include changing filters,
  tabs, and table data in the measurement key when they change which table is
  visible or its row height.
- Pass the calculated size to server pagination and refetch when it changes.
  For client-side data, recalculate the visible slice. Keep range text, totals,
  current page, and previous/next states in sync; clamp the page when a new size
  or filter reduces the number of pages.
- Keep the compact pager at the row-range footer. Show only previous, current,
  and next controls, including the current page with disabled arrows when there
  is just one page.

## Scrollbars

Use the shared Karya scrollbar variables in `apps/web/src/index.css`:

| Token               | Value         | Use                                                |
| ------------------- | ------------- | -------------------------------------------------- |
| `--scrollbar-size`  | `4px`         | Extra-thin vertical and horizontal scrollbar width |
| `--scrollbar-thumb` | `#5267BF`     | Thumb color                                        |
| `--scrollbar-track` | `transparent` | Track color                                        |

Thumbs are rounded and use the same color on hover. Keep scrollbars subtle and
visible only where content overflows. Do not hide a scrollbar when it is needed
to reach content. Prefer pagination for long data tables and reserve horizontal
scrolling for narrow screens or genuinely wide tables.

In the Karya web app, only a centered 40% segment of the WebKit thumb is colored;
the native thumb hit area and scroll ratio remain unchanged. Hide WebKit
scrollbar arrow buttons. These visual changes do not alter content height or
scrolling behavior.

## What to keep doing

- One primary action per view. Secondary actions use `.btn-secondary` or `.text-btn`.
- Read color, type, and radius from the tokens above.
- Reuse `Select`, `Callout`, `Snackbar`, `FieldLabel`, and the dialog components.
- Show an action only when the user has that permission.
- Keep keyboard focus visible.

Do not add a new hex palette, a new font, a new corner radius for the same control, or a one-off dropdown.
