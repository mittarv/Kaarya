import {
  Bell,
  BookOpen,
  CalendarDays,
  Clock3,
  LogOut,
  Megaphone,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { NotificationItem } from "../lib/notifications";
import { relativeUpdated } from "../lib/relative-updated";

const ICON_BY_PREFIX: Array<[string, LucideIcon]> = [
  ["leave.", CalendarDays],
  ["attendance.", Clock3],
  ["regularization.", Clock3],
  ["comp_off.", Clock3],
  ["reimbursement.", Wallet],
  ["exit.", LogOut],
  ["announcement.", Megaphone],
  ["policy.", BookOpen],
];

const iconFor = (type: string) =>
  ICON_BY_PREFIX.find(([prefix]) => type.startsWith(prefix))?.[1] ?? Bell;

type Props = {
  item: NotificationItem;
  compact?: boolean;
  onOpen: () => void;
};

export function NotificationRow({ item, compact = false, onOpen }: Props) {
  const Icon = iconFor(item.type);
  const when = relativeUpdated(Date.parse(item.createdAt));
  return (
    <button
      type="button"
      className={`notif-row${item.isRead ? "" : " is-unread"}${compact ? " is-compact" : ""}`}
      onClick={onOpen}
    >
      <span className="notif-row-icon" aria-hidden>
        <Icon size={15} strokeWidth={2.1} />
      </span>
      <span className="notif-row-copy">
        <span className="notif-row-title">{item.title}</span>
        {item.body ? <span className="notif-row-body">{item.body}</span> : null}
        <span className="notif-row-meta">
          {when}
          {!compact && item.actor?.name ? ` · ${item.actor.name}` : ""}
        </span>
      </span>
      {item.isRead ? null : <span className="notif-row-dot" aria-label="Unread" />}
    </button>
  );
}
