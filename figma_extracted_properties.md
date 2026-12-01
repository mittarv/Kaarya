# Rewards & Recognition — Figma Extracted Properties & Specifications

This document provides the complete element-wise extraction of all visible Figma properties from the screen recording video (`video_under_20mb.mp4` / `media_1795772596984_1975bb4f.mp4`).

---

## 1. Top Navigation & Control Bar

### Layer: `Frame 427319515` (Main Tab Bar Container)

- **Type:** Frame / Container
- **Layout:** Horizontal (Flex row, space-between alignment)
- **Width:** `1,071px`
- **Height:** `51px`
- **Corner Radius:** `8px`
- **Background / Fill:** `#FFFFFF`
- **Border / Stroke:** `1px solid #E7EAF1` (All sides, Inner alignment)
- **Position:** Nested under main content column below the hero banner

---

## 2. Navigation Tabs

### Layer: `Frame 427319505` (Winners Tab — Selected / Active State)

- **Type:** Frame (Auto layout)
- **Layout Flow:** `Horizontal`
- **Width:** `Fixed (161px)`
- **Height:** `Fixed (41px)`
- **Corner Radius:** `8px`
- **Border Left:** `2.5px solid #455AC3` (Left side, Inner alignment)
- **Padding:** `12px`
- **Gap:** `8px`
- **Background / Fill:** `#E2E7FF`
- **Typography:**
  - **Font Family:** `Inter`
  - **Font Size:** `14px`
  - **Font Weight:** `600` (Semi-bold)
  - **Color:** `#455AC3`
- **Icon:** Trophy outline (`18px × 18px`, `#455AC3`)

### Layer: `Frame 427319506` (Nominations Tab — Default State)

- **Type:** Frame (Auto layout)
- **Layout Flow:** `Horizontal`
- **Width:** `Hug (140px)`
- **Height:** `Hug (37px)`
- **Corner Radius:** `8px`
- **Padding:** `Top: 8px`, `Right: 12px`, `Bottom: 8px`, `Left: 12px`
- **Gap:** `12px`
- **Background / Fill:** `#FFFFFF`
- **Border:** None

### Layer: `Text Nominations`

- **Type:** Text
- **Content:** `"Nominations"`
- **Width:** `83px`
- **Height:** `17px`
- **Font Family:** `Inter`
- **Font Weight:** `400` (Regular)
- **Font Size:** `14px`
- **Line Height:** `100%`
- **Letter Spacing:** `0%`
- **Color:** `#6B7280`

### Layer: `Group` (Nominations Icon)

- **Type:** Vector Group
- **Width:** `14.22px`
- **Height:** `15.97px`
- **Top:** `2.63px`
- **Left:** `4.38px`
- **Border / Stroke:** `1.5px solid #6B7280` (All sides, Center alignment)

### Layer: `Text Voting`

- **Type:** Text
- **Content:** `"Voting"`
- **Width:** `43px`
- **Height:** `17px`
- **Font Family:** `Inter`
- **Font Weight:** `400` (Regular)
- **Font Size:** `14px`
- **Line Height:** `100%`
- **Letter Spacing:** `0%`
- **Color:** `#6B7280`

### Layer: `Group` (Voting Icon)

- **Type:** Vector Group
- **Width:** `17.5px`
- **Height:** `16.68px`
- **Top:** `2.57px`
- **Left:** `1.75px`
- **Border / Stroke:** `1.5px solid #6B7280` (All sides, Center alignment)

### Layer: `Text My Award`

- **Type:** Text
- **Content:** `"My Award"`
- **Width:** `66px`
- **Height:** `17px`
- **Font Family:** `Inter`
- **Font Weight:** `400` (Regular)
- **Font Size:** `14px`
- **Line Height:** `100%`
- **Letter Spacing:** `0%`
- **Color:** `#6B7280`

### Layer: `award-05` (My Award Icon)

- **Type:** Vector / Icon Component
- **Width:** `21px`
- **Height:** `21px`
- **Stroke / Color:** `1.5px solid #6B7280`

---

## 3. View Controls & Year Dropdown

### Layer: `Selected year`

- **Type:** Frame / Component
- **Layout Flow:** `Vertical`
- **Width:** `Fixed (66px)`
- **Height:** `Hug (34px)`
- **Position:** `Top: 8px`, `Left: 792px`
- **Corner Radius:** `8px`
- **Padding:** `Top: 1px`, `Bottom: 1px`
- **Gap:** `10px`
- **Background / Fill:** `#F6F6F6`
- **Border:** `1px solid #E5E8F2`

### Layer: Grid / List View Toggle Switch

- **Container:** Segmented control pill
- **Active View Indicator:** `28px × 28px`, `#FFFFFF` with subtle shadow
- **Icon Dimensions:** `16px × 16px`
- **Active Color:** `#455AC3`
- **Inactive Color:** `#9CA3AF`

---

## 4. Month Winner Sections & Employee Cards

### Month Container Section

- **Layout:** 2-column responsive grid (`grid-template-columns: repeat(2, minmax(0, 1fr))`)
- **Gap:** `20px`
- **Background / Fill:** `#FFFFFF`
- **Border:** `1px solid #E5E8F2`
- **Corner Radius:** `16px`
- **Padding:** `20px 20px 22px 20px`
- **Month Heading:**
  - **Font Family:** `Inter`
  - **Font Size:** `16px`
  - **Font Weight:** `600`
  - **Color:** `#202139`

### Layer: `Finalist card` (Employee Profile Card)

- **Layout:** 2 cards per month side-by-side (`grid-template-columns: repeat(2, minmax(0, 1fr))`, `gap: 12px`)
- **Card Dimensions:** `min-height: 98px`, `height: 100%` (consistent matching heights)
- **Corner Radius:** `16px`
- **Border:** `1px solid #E3E5F4`
- **Background / Fill:** `#FFFFFF`
- **Padding:** `12px 14px 12px 12px`
- **Internal Alignment:** Horizontal layout with `gap: 12px` and `align-items: center`

### Layer: `Initials avatar`

- **Width:** `47px`
- **Height:** `61px`
- **Corner Radius:** `10px`
- **Background / Fill:** `#E9E9FE`
- **Text Color:** `#10204A`
- **Font Family:** `Inter`
- **Font Size:** `18px`
- **Font Weight:** `700`

### Layer: `Text Finalist name`

- **Font Family:** `Inter`
- **Font Size:** `15px`
- **Font Weight:** `600`
- **Line Height:** `1.3` (prevents ascender clipping on capital letters)
- **Color:** `#202139`
- **Margin / Spacing:** `padding-right: 36px` to clear the top-right badge

### Layer: `Text Team and role` (Designation)

- **Font Family:** `Inter`
- **Font Size:** `13px`
- **Font Weight:** `400`
- **Line Height:** `1.35`
- **Color:** `#74748F`

### Layer: `Text Votes`

- **Font Family:** `Inter`
- **Font Size:** `13px`
- **Font Weight:** `600`
- **Line Height:** `1.3`
- **Color:** `#455AC3`

### Layer: `Vector 3` (Recognition Award Badge)

- **Position:** `position: absolute; top: -0.6px; right: 0;`
- **Width:** `38.58px`
- **Height:** `32.89px`
- **Corner Radius:** `0 16px 0 12px`
- **Employee's Choice:**
  - **Background:** `#FFF1D6`
  - **Icon:** Trophy (`20px × 18px`, Stroke: `#C97D2A`)
- **Leadership Choice:**
  - **Background:** `#E1ECFF`
  - **Icon:** Ribbon / Medal (`16px × 18px`, Stroke: `#5482F1`)
