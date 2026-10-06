import { useCallback, useEffect, useRef, useState } from "react";
import { useLocation } from "react-router-dom";
import { Bell, CheckCheck } from "lucide-react";
import { ORG_DATA_EVENT } from "../lib/org-events";
import {
  fetchNotifications,
  fetchUnreadCount,
  markAllNotificationsRead,
  markNotificationRead,
  NOTIFICATIONS_EVENT,
  unreadBadgeLabel,
  type NotificationItem,
} from "../lib/notifications";
import { NotificationRow } from "./NotificationRow";

const POLL_MS = 30_000;
const PANEL_LIMIT = 8;

type Props = {
  orgBase: string;
  onOpen: (to: string) => void;
};

export default function NotificationBell({ orgBase, onOpen }: Props) {
  const location = useLocation();
  const [count, setCount] = useState(0);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<NotificationItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const openRef = useRef(open);
  openRef.current = open;

  const loadList = useCallback(async () => {
    setLoading(true);
    try {
      const page = await fetchNotifications({ limit: PANEL_LIMIT });
      setItems(page.data);
      setCount(page.unreadCount);
      setFailed(false);
    } catch {
      setFailed(true);
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshCount = useCallback(async () => {
    try {
      const next = await fetchUnreadCount();
      setCount((previous) => {
        if (next !== previous && openRef.current) void loadList();
        return next;
      });
    } catch {
      /* keep the last known count; the next poll retries */
    }
  }, [loadList]);

  useEffect(() => {
    void refreshCount();
    const tick = () => {
      if (document.visibilityState === "visible") void refreshCount();
    };
    const timer = window.setInterval(tick, POLL_MS);
    const onChange = () => void refreshCount();
    window.addEventListener("focus", onChange);
    window.addEventListener(ORG_DATA_EVENT, onChange);
    window.addEventListener(NOTIFICATIONS_EVENT, onChange);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onChange);
      window.removeEventListener(ORG_DATA_EVENT, onChange);
      window.removeEventListener(NOTIFICATIONS_EVENT, onChange);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [refreshCount]);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname, location.search]);

  useEffect(() => {
    if (!open) return;
    void loadList();
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open, loadList]);

  const openItem = async (item: NotificationItem) => {
    if (!item.isRead) {
      setItems(
        (rows) => rows?.map((row) => (row.id === item.id ? { ...row, isRead: true } : row)) ?? rows,
      );
      setCount((value) => Math.max(0, value - 1));
      void markNotificationRead(item.id).catch(() => void refreshCount());
    }
    setOpen(false);
    if (item.linkPath) onOpen(`${orgBase}/${item.linkPath.replace(/^\//, "")}`);
  };

  const markAll = async () => {
    setItems((rows) => rows?.map((row) => ({ ...row, isRead: true })) ?? rows);
    setCount(0);
    try {
      await markAllNotificationsRead();
    } catch {
      void refreshCount();
    }
  };

  const label = count ? `Notifications, ${count} unread` : "Notifications";

  return (
    <div className={`notif-bell${open ? " is-open" : ""}`} ref={rootRef}>
      <button
        type="button"
        className="workspace-icon-btn notif-bell-btn"
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <Bell size={16} strokeWidth={2.2} />
        {count ? (
          <span className="notif-bell-badge" aria-hidden>
            {unreadBadgeLabel(count)}
          </span>
        ) : null}
      </button>
      {open ? (
        <div className="notif-panel" role="dialog" aria-label="Notifications">
          <div className="notif-panel-head">
            <strong>Notifications</strong>
            {count ? (
              <button type="button" className="notif-link-btn" onClick={() => void markAll()}>
                <CheckCheck size={14} strokeWidth={2.2} aria-hidden />
                Mark all read
              </button>
            ) : null}
          </div>
          <div className="notif-panel-body">
            {items === null && loading ? (
              <div className="notif-skeleton" role="status" aria-label="Loading notifications">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="notif-skeleton-row">
                    <span className="notif-skeleton-icon" aria-hidden />
                    <div className="notif-skeleton-copy">
                      <span className="notif-skeleton-bar is-title" aria-hidden />
                      <span className="notif-skeleton-bar is-body" aria-hidden />
                      <span className="notif-skeleton-bar is-meta" aria-hidden />
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
            {items === null && failed ? (
              <p className="notif-empty">Could not load notifications.</p>
            ) : null}
            {items?.length === 0 ? <p className="notif-empty">You're all caught up.</p> : null}
            {items?.length ? (
              <ul className="notif-list">
                {items.map((item) => (
                  <li key={item.id}>
                    <NotificationRow item={item} compact onOpen={() => void openItem(item)} />
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <button
            type="button"
            className="notif-panel-foot"
            onClick={() => {
              setOpen(false);
              onOpen(`${orgBase}/notifications`);
            }}
          >
            View all notifications
          </button>
        </div>
      ) : null}
    </div>
  );
}
