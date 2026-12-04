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
| Dropdown trigger     | 8px                             | Single-select dropdown controls               |
| Dropdown menu        | 2px                             | Single-select dropdown menus                  |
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

Use `RowActions` for table rows. With one action, show its icon in a single button with an accessible name and tooltip. With two or more actions, show one horizontal three-dot button. The menu lists each available action with its icon and label. Keep the permission and record-status checks in the page that supplies the actions.

| Action     | Icon                      | Color   |
| ---------- | ------------------------- | ------- |
| View       | Eye                       | Neutral |
| Edit       | Pencil with underline     | Primary |
| Deactivate | Circle with diagonal line | Danger  |
| Delete     | Trash can                 | Danger  |
| Approve    | Check                     | Success |
| Reject     | Cross                     | Danger  |
| Cancel     | Circle with diagonal line | Danger  |

Filter toolbars use the same 40px control height for search, dropdowns, and date fields. Wrap controls onto additional rows as space narrows and keep the dropdown aligned with its trigger.

## Dropdown

Use `Select` in `apps/web/src/ui/Select.tsx` for Web dropdowns. Both frontends
load the shared dropdown styling from `@hrms/config/tailwind/dropdowns.css`.

**Trigger** (`.custom-select-trigger`)

- Width 100%, flex, align center, gap `0.6rem`
- Min height `--touch` (44px)
- Padding `0.7rem 0.8rem 0.7rem 0.95rem`
- Border `1px solid var(--line)`, radius `8px`
- White surface in light mode, theme surface in dark mode, 14px Plus Jakarta Sans text
- Value truncates with ellipsis
- Placeholder (`.is-placeholder`) uses `--muted`
- Chevron is 1.4rem, absolute, `right: 0.55rem`, vertically centered, color `--muted`
- Disabled: opacity 0.65, cursor `not-allowed`

Compact trigger (`.custom-select.is-compact`): min-height `2.4rem`, padding `0.4rem 1.05rem 0.4rem 0.75rem`, font-size `0.88rem`.

**Menu** (`.custom-select-menu`)

- Matches the trigger’s outer width and left edge. Portaled menus shift only as needed to fit the viewport.
- Opens `0.3rem` below the trigger, or above when `.is-open-above`
- Padding `0`, max-height `20rem`, internal scroll inside `.custom-select-list` with visible thin scrollbar
- Border `1px solid var(--line)`, radius `2px`, 90% white surface in light mode
- Shadow `0 4px 16px` at 16% black
- Portaled menus use `position: fixed` and `z-index: var(--z-popover)` so they sit above dialogs

**Option**

- Full width, left aligned, minimum height 41px, padding `8px 12px`
- Font Plus Jakarta Sans, color `--text`, line-height 1.4, wraps long labels cleanly
- Hover, keyboard highlight, and selection use a subtle primary tint
- Label: 14px, weight 500. Description under it: `0.78rem`, weight 400, `--muted`, one line with ellipsis

**Search inside the menu** (when searchable, or when there are more than 8 options)

- Pinned above `.custom-select-list` in `.custom-select-search-wrap` so it stays visible while options scroll
- Padding `0.45rem 0.65rem`, radius `8px`, font-size `0.875rem`
- The icon and text share a single `1px solid var(--line)` border. The border uses `--focus` when the input is focused.

A native single-select uses the shared trigger styling while keeping its form behavior.
Browsers that support customizable native pickers use the shared menu styling. Other
browsers use their built-in option popup.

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

For plain text inputs, reuse `TextInput` with the existing label and helper text. Pass `invalid` for the error state and use `aria-describedby` to connect the input to its message. Forms supply validation and submission behavior.

**Search field** uses `SearchField` in `apps/web/src/ui/SearchField.tsx`. The input and icon share one border. The page supplies its own label, value, change handler, and any Enter-to-search behavior.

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

Use `useAppSnackbar` for success and error feedback in Web and Superadmin. Both apps
render the provider from `@hrms/snackbar` once at the app root.

- Call `showSuccess(title, description?)` or `showError(title, description?)`.
- Use a short title and add a description when the user needs details or a next step.
- The snackbar sits at the bottom center with an 8px radius. Its width fits the content
  up to 32rem, with room for wrapping and safe-area spacing on narrow screens.
- Success uses a green surface and check icon. Error uses a red surface and alert icon.
  Both variants include a labeled close button and dismiss after five seconds. The timer
  restarts after the pointer or keyboard focus leaves the snackbar.
- Display field validation near the affected inputs and keep unavailable screens or data
  failures visible where users can retry.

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
padding. On full Karya pages, the workspace scrolls and column headers stick
to its top while the table is in view. In bounded dialogs and editors, the
headers stick to the table viewport. Keep the header and body in one table,
use an opaque header background (`#f7f9fc`), and place pagination below the
rows. Preserve semantic emphasis on individual values only when the data
calls for it. Keep empty-state text centered and muted.

`.data-table` currently has a `44rem` minimum width for tables without
pagination. Wide tables can scroll horizontally in the same container as the
sticky header when that is needed to keep their columns readable.

### Table pagination

- Every Karya and superadmin data table shows 10 rows per page. Do not shrink
  the page to the number of rows that fit in the viewport.
- More than 10 matching rows are paginated. When 10 or fewer rows match, omit
  the pager and keep the table layout the same.
- Paginated tables wrap cell content when the columns fit. Allow horizontal
  scrolling only for a genuinely wide table, in the same container as the
  sticky header so columns stay aligned.
- Apply filters and sorting before the visible page. Reset or clamp the current
  page when filters, sorting, or the result set change. Keep range text, totals,
  current page, and previous/next states in sync.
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
