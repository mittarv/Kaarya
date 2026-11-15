import type { SVGProps } from "react";

type IconProps = SVGProps<SVGSVGElement>;

const base = {
  width: 18,
  height: 18,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.75,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
  "aria-hidden": true,
};

export function IconOverview(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M4.5 15.5a8 8 0 1 1 15 0" />
      <circle cx="12" cy="15.5" r="2" />
      <path d="M12 13.5V8" />
    </svg>
  );
}

export function IconGauge(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M4.5 15.5a8 8 0 1 1 15 0" />
      <circle cx="12" cy="15.5" r="2" />
      <path d="M12 13.5V8" />
    </svg>
  );
}

export function IconEntitiesBuilding(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M3 21h18" />
      <path d="M5 21V11l4-3v13" />
      <path d="M9 21V4a1 1 0 0 1 1-1h7a1 1 0 0 1 1 1v17" />
      <path d="M13 7h2M13 11h2M13 15h2M6.5 13h.01M6.5 17h.01" />
    </svg>
  );
}

export function IconGitFork(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="12" cy="18" r="2.5" />
      <circle cx="6.5" cy="6" r="2.5" />
      <circle cx="17.5" cy="6" r="2.5" />
      <path d="M12 12v3.5" />
      <path d="M6.5 8.5v1.5a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2V8.5" />
    </svg>
  );
}

export function IconBriefcaseAlert(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M16 20H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v4" />
      <path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M3 13h9" />
      <circle cx="18" cy="18" r="3.5" />
      <path d="M18 16.5v1.5" />
      <path d="M18 20h.01" />
    </svg>
  );
}

export function IconShieldCheck(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

export function IconEmail(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="m3 7 9 6 9-6" />
    </svg>
  );
}

export function IconOrganizations(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M3 21h18" />
      <path d="M5 21V7l7-4 7 4v14" />
      <path d="M9 21v-6h6v6" />
      <path d="M9 9h.01M15 9h.01M9 13h.01M15 13h.01" />
    </svg>
  );
}

export function IconAuthentication(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

export function IconBranding(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="13.5" cy="6.5" r="2.5" />
      <circle cx="17.5" cy="10.5" r="2.5" />
      <circle cx="8.5" cy="7.5" r="3.5" />
      <circle cx="6.5" cy="15.5" r="2.5" />
      <circle cx="14.5" cy="16.5" r="3" />
    </svg>
  );
}

export function IconCalendars(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  );
}

export function IconPolicies(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <path d="M14 2v6h6" />
      <path d="M8 13h8M8 17h6" />
    </svg>
  );
}

export function IconDepartments(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="2" y="7" width="20" height="14" rx="2" />
      <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" />
      <path d="M2 13h20" />
    </svg>
  );
}

export function IconUam(props: IconProps) {
  return (
    <svg
      width="12"
      height="13"
      viewBox="0 0 12 13"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      {...props}
    >
      <path
        d="M9.601 1.30978C8.4971 0.760562 7.14634 0.4375 5.68748 0.4375C4.22864 0.4375 2.87788 0.760562 1.77401 1.30978C1.23269 1.57912 0.962028 1.71379 0.699767 2.13721C0.4375 2.56063 0.4375 2.97061 0.4375 3.79058V5.82581C0.4375 9.14113 3.0872 10.9844 4.62179 11.7739C5.04972 11.9941 5.26369 12.1042 5.68748 12.1042C6.11127 12.1042 6.32524 11.9941 6.75323 11.7739C8.2878 10.9844 10.9375 9.14113 10.9375 5.82581V3.79058C10.9375 2.97062 10.9375 2.56064 10.6752 2.13721C10.4129 1.71378 10.1423 1.57912 9.601 1.30978Z"
        strokeWidth="0.875"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke={props.stroke || "currentColor"}
      />
      <path
        d="M5.68617 5.6888C6.33052 5.6888 6.85284 5.16649 6.85284 4.52214C6.85284 3.8778 6.33052 3.35547 5.68617 3.35547C5.04188 3.35547 4.51953 3.8778 4.51953 4.52214C4.51953 5.16649 5.04188 5.6888 5.68617 5.6888ZM5.68617 5.6888V7.14714M5.68617 7.14714V8.02214C5.68617 8.34431 5.94739 8.60547 6.26951 8.60547H6.85284M5.68617 7.14714H6.56117"
        strokeWidth="0.875"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke={props.stroke || "currentColor"}
      />
    </svg>
  );
}

export function IconSignOut(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="M16 17l5-5-5-5" />
      <path d="M21 12H9" />
    </svg>
  );
}

export function IconChevronsLeft(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M11 17 6 12l5-5" />
      <path d="M18 17l-5-5 5-5" />
    </svg>
  );
}

export function IconChevronsRight(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="m13 17 5-5-5-5" />
      <path d="m6 17 5-5-5-5" />
    </svg>
  );
}

export function IconPencil(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

export function IconArrowUpRight(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M7 17 17 7" />
      <path d="M8 7h9v9" />
    </svg>
  );
}

export function IconChevronRight(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="m9 18 6-6-6-6" />
    </svg>
  );
}

export function IconCopy(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="9" y="9" width="13" height="13" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

export function IconLock(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </svg>
  );
}

export function IconUnlock(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="3" y="11" width="18" height="11" rx="2" />
      <path d="M7 11V7a5 5 0 0 1 9.9-1" />
    </svg>
  );
}

export function IconFileText(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
      <polyline points="14 2 14 8 20 8" />
      <line x1="16" y1="13" x2="8" y2="13" />
      <line x1="16" y1="17" x2="8" y2="17" />
      <line x1="10" y1="9" x2="8" y2="9" />
    </svg>
  );
}

export function IconInfo(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </svg>
  );
}

export function IconX(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

export function IconCheck(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

export function IconArrowRight(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M5 12h14" />
      <path d="m13 6 6 6-6 6" />
    </svg>
  );
}

export function IconArrowLeft(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M19 12H5" />
      <path d="m11 18-6-6 6-6" />
    </svg>
  );
}

export function IconSearch(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3-3" />
    </svg>
  );
}

export function IconArchive(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="3" y="4" width="18" height="4" rx="1" />
      <path d="M5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8" />
      <path d="M10 12h4" />
    </svg>
  );
}

export function IconTrash(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M4 7h16" />
      <path d="M10 11v6" />
      <path d="M14 11v6" />
      <path d="M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12" />
      <path d="M9 7V5a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2" />
    </svg>
  );
}

export function IconUsers(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

export function IconSend(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="m22 2-7 20-4-9-9-4Z" />
      <path d="M22 2 11 13" />
    </svg>
  );
}

export function IconShield(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  );
}

export function IconUserPlus(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M19 8v6" />
      <path d="M22 11h-6" />
    </svg>
  );
}

export function IconKey(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="7.5" cy="15.5" r="3.5" />
      <path d="m11 12 9-9" />
      <path d="m17 3 4 4" />
    </svg>
  );
}

export function IconMailCheck(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M22 13V7a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h8" />
      <path d="m22 7-10 6L2 7" />
      <path d="m16 19 2 2 4-4" />
    </svg>
  );
}

export function IconWarning(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="m10.29 3.86-8.49 14.7A1.5 1.5 0 0 0 3.1 21h17.8a1.5 1.5 0 0 0 1.3-2.44l-8.49-14.7a1.5 1.5 0 0 0-2.62 0Z" />
      <path d="M12 9v4" />
      <path d="M12 17h.01" />
    </svg>
  );
}

export function IconChevronDown(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

export function IconChevronUp(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="m18 15-6-6-6 6" />
    </svg>
  );
}

export function IconHelp(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="12" cy="12" r="10" />
      <path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" />
      <path d="M12 17h.01" />
    </svg>
  );
}

export function IconBell(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}

export function IconBuilding(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="4" y="2" width="16" height="20" rx="2" />
      <path d="M9 22v-3a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v3" />
      <path d="M8 6h2M14 6h2M8 10h2M14 10h2M8 14h2M14 14h2" />
    </svg>
  );
}

export function IconFolder(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.93a2 2 0 0 1-1.66-.9l-.82-1.2A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
    </svg>
  );
}

export function IconCircle(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="12" cy="12" r="9" />
    </svg>
  );
}

export function IconEye(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export function IconEyeOff(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M9.88 9.88a3 3 0 1 0 4.24 4.24" />
      <path d="M10.73 5.08A10.43 10.43 0 0 1 12 5c7 0 10 7 10 7a13.16 13.16 0 0 1-1.67 2.68" />
      <path d="M6.61 6.61A13.526 13.526 0 0 0 2 12s3 7 10 7a9.74 9.74 0 0 0 5.39-1.61" />
      <line x1="2" x2="22" y1="2" y2="22" />
    </svg>
  );
}

export function IconMenu(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <line x1="3" y1="6" x2="21" y2="6" />
      <line x1="3" y1="12" x2="21" y2="12" />
      <line x1="3" y1="18" x2="21" y2="18" />
    </svg>
  );
}

export function IconDotsVertical(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <circle cx="12" cy="5" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="19" r="1.5" fill="currentColor" stroke="none" />
    </svg>
  );
}

export function IconPower(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M12 2v10" />
      <path d="M18.36 6.64a9 9 0 1 1-12.73 0" />
    </svg>
  );
}

export function IconCalendar(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <rect x="3" y="4" width="18" height="18" rx="2" ry="2" />
      <line x1="16" y1="2" x2="16" y2="6" />
      <line x1="8" y1="2" x2="8" y2="6" />
      <line x1="3" y1="10" x2="21" y2="10" />
    </svg>
  );
}

export function IconArrowUpDown(props: IconProps) {
  return (
    <svg
      width={12}
      height={12}
      viewBox="0 0 12 12"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      {...props}
    >
      <path
        d="M3.5 2V10"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke={props.stroke || "#53627D"}
      />
      <path
        d="M8.5 9.5V2"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke={props.stroke || "#53627D"}
      />
      <path
        d="M5 3.49999C5 3.49999 3.89526 2.00001 3.49999 2C3.10471 2 2 3.5 2 3.5"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke={props.stroke || "#53627D"}
      />
      <path
        d="M10 8.5C10 8.5 8.89525 10 8.5 10C8.1047 10 7 8.5 7 8.5"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke={props.stroke || "#53627D"}
      />
    </svg>
  );
}

export function IconFigmaEdit(props: IconProps) {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      {...props}
    >
      <path
        d="M9.38117 2.59046C9.87797 2.05222 10.1264 1.7831 10.3903 1.62612C11.0272 1.24734 11.8114 1.23556 12.459 1.59504C12.7273 1.74403 12.9833 2.00558 13.4954 2.52867C14.0074 3.05176 14.2635 3.31331 14.4093 3.58745C14.7612 4.24891 14.7497 5.05002 14.3789 5.70063C14.2252 5.97027 13.9618 6.22402 13.4349 6.7315L7.16577 12.7697C6.16729 13.7314 5.66803 14.2123 5.04407 14.456C4.42011 14.6997 3.73417 14.6818 2.36227 14.6459L2.17562 14.641C1.75797 14.6301 1.54915 14.6246 1.42776 14.4868C1.30637 14.3491 1.32294 14.1364 1.35609 13.711L1.37409 13.48C1.46737 12.2825 1.51401 11.6838 1.74784 11.1456C1.98166 10.6074 2.38499 10.1705 3.19165 9.2965L9.38117 2.59046Z"
        strokeLinejoin="round"
        stroke={props.stroke || "#1E293B"}
      />
      <path
        d="M8.66797 2.6665L13.3346 7.33317"
        strokeLinejoin="round"
        stroke={props.stroke || "#1E293B"}
      />
      <path
        d="M9.33203 14.6665H14.6654"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke={props.stroke || "#1E293B"}
      />
    </svg>
  );
}

export function IconFigmaTrash(props: IconProps) {
  return (
    <svg
      width={16}
      height={16}
      viewBox="0 0 16 16"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      {...props}
    >
      <path
        d="M2.98438 4.06679L3.54492 12.1179C3.60721 12.891 4.18916 14.3691 5.68056 14.5348C7.17197 14.7005 10.1682 14.6634 10.7146 14.6634C11.261 14.6634 12.6765 14.2757 12.6765 12.6706C12.6765 11.0504 11.3235 10.6279 10.4731 10.6423H8.03824M8.03824 10.6423C8.04177 10.4996 8.1023 10.3581 8.21984 10.2552L9.6593 8.99493M8.03824 10.6423C8.03444 10.7946 8.09544 10.9483 8.2213 11.0576L9.6593 12.3073M12.9814 3.88281L12.6695 8.98613"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke={props.stroke || "#B91C1C"}
      />
      <path
        d="M2 3.6639H5.36849M5.36849 3.6639H10.7037M5.36849 3.6639L5.77228 2.77919C6.06696 2.13352 6.2143 1.8107 6.47807 1.6086C6.53653 1.56381 6.59861 1.52393 6.66366 1.48938C6.9572 1.3335 7.3124 1.3335 8.02287 1.3335C8.71593 1.3335 9.06247 1.3335 9.3512 1.48311C9.41527 1.5163 9.47653 1.55462 9.53433 1.5977C9.79507 1.79194 9.94627 2.10337 10.2486 2.72624L10.7037 3.6639M10.7037 3.6639H14"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke={props.stroke || "#B91C1C"}
      />
    </svg>
  );
}

export function IconPlus(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <line x1="12" y1="5" x2="12" y2="19" />
      <line x1="5" y1="12" x2="19" y2="12" />
    </svg>
  );
}

export function IconChevronLeft(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="m15 18-6-6 6-6" />
    </svg>
  );
}

export function IconUploadTray(props: IconProps) {
  return (
    <svg {...base} {...props}>
      <path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2" />
      <polyline points="7 11 12 16 17 11" />
      <line x1="12" y1="4" x2="12" y2="16" />
    </svg>
  );
}

export function IconDeleteDepartment(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="33"
      height="36"
      viewBox="0 0 33 36"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      {...props}
    >
      <path
        d="M28.75 7.08203L27.7172 23.7905L27.717 23.7928C27.4531 28.0601 27.3211 30.1941 26.2513 31.7285C25.7222 32.4872 25.0412 33.1275 24.2512 33.6087C22.6535 34.582 20.515 34.582 16.2378 34.582C11.9552 34.582 9.81383 34.582 8.21508 33.6069C7.42467 33.1249 6.74333 32.4834 6.21447 31.7234C5.1448 30.1864 5.01575 28.0489 4.75768 23.774L3.75 7.08203"
        strokeWidth="2.5"
        strokeLinecap="round"
        stroke="#B63E45"
      />
      <path
        d="M1.25 7.08333H9.67153M9.67153 7.08333H23.0095M9.67153 7.08333L10.681 4.86877C11.4177 3.25258 11.7861 2.4445 12.4455 1.93862C12.5916 1.8265 12.7468 1.72668 12.9095 1.6402C13.6433 1.25 14.5313 1.25 16.3075 1.25C18.0402 1.25 18.9065 1.25 19.6283 1.6245C19.7885 1.70757 19.9417 1.8035 20.0862 1.91135C20.738 2.39753 21.116 3.1771 21.8718 4.73622L23.0095 7.08333M23.0095 7.08333H31.25"
        strokeWidth="2.5"
        strokeLinecap="round"
        stroke="#B63E45"
      />
      <path d="M12.082 25.416V15.416" strokeWidth="2.5" strokeLinecap="round" stroke="#B63E45" />
      <path d="M20.418 25.416V15.416" strokeWidth="2.5" strokeLinecap="round" stroke="#B63E45" />
    </svg>
  );
}

export function IconDeactivatePolicy(props: React.SVGProps<SVGSVGElement>) {
  return (
    <svg
      width="40"
      height="40"
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      {...props}
    >
      <path
        d="M36.6654 20.0007C36.6654 29.2053 29.2034 36.6673 19.9987 36.6673C10.7939 36.6673 3.33203 29.2053 3.33203 20.0007C3.33203 10.7959 10.7939 3.33398 19.9987 3.33398C29.2034 3.33398 36.6654 10.7959 36.6654 20.0007Z"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="#B63E45"
      />
      <path
        d="M31.6654 8.33398L8.33203 31.6673"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        stroke="#B63E45"
      />
    </svg>
  );
}
