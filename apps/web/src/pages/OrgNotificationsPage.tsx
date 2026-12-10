import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { CheckCheck } from "lucide-react";
import { useAppSnackbar } from "../lib/app-snackbar";
import {
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  NOTIFICATIONS_EVENT,
  type NotificationItem,
} from "../lib/notifications";
import Button from "../ui/Button";
import { NotificationRow } from "../ui/NotificationRow";

type Filter = "all" | "unread";

const PAGE_SIZE = 20;

export default function OrgNotificationsPage({ orgBase }: { orgBase: string }) {
  const navigate = useNavigate();
  const { showError } = useAppSnackbar();
  const showErrorRef = useRef(showError);
  showErrorRef.current = showError;
  const [filter, setFilter] = useState<Filter>("all");
  const [items, setItems] = useState<NotificationItem[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);

  const load = useCallback(async () => {
    try {
      const page = await fetchNotifications({ limit: PAGE_SIZE, unread: filter === "unread" });
      setItems(page.data);
      setCursor(page.nextCursor);
      setUnreadCount(page.unreadCount);
    } catch (err) {
      setItems((current) => current ?? []);
      showErrorRef.current(err instanceof Error ? err.message : "Could not load notifications.");
    }
  }, [filter]);

  useEffect(() => {
    setItems(null);
    void load();
  }, [load]);

  useEffect(() => {
    const onChange = () => void load();
    window.addEventListener(NOTIFICATIONS_EVENT, onChange);
    return () => window.removeEventListener(NOTIFICATIONS_EVENT, onChange);
  }, [load]);

  const loadMore = async () => {
    if (!cursor) return;
    setLoadingMore(true);
    try {
      const page = await fetchNotifications({
        limit: PAGE_SIZE,
        cursor,
        unread: filter === "unread",
      });
      setItems((current) => [...(current ?? []), ...page.data]);
      setCursor(page.nextCursor);
      setUnreadCount(page.unreadCount);
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not load more notifications.");
    } finally {
      setLoadingMore(false);
    }
  };

  const openItem = async (item: NotificationItem) => {
    if (!item.isRead) {
      try {
        await markNotificationRead(item.id);
      } catch {
        /* navigation matters more than the read flag */
      }
    }
    if (item.linkPath) navigate(`${orgBase}/${item.linkPath.replace(/^\//, "")}`);
  };

  const markAll = async () => {
    try {
      await markAllNotificationsRead();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Could not mark notifications as read.");
    }
  };

  return (
    <div className="org-stack org-stack-compact notif-page">
      <header className="la-page-head">
        <div>
          <h1>Notifications</h1>
          <p className="lede">
            Requests waiting on you and updates about your own records, newest first.
          </p>
        </div>
        {unreadCount ? (
          <div className="la-page-head-actions">
            <Button type="button" variant="ghost" onClick={() => void markAll()}>
              <CheckCheck size={15} strokeWidth={2.2} aria-hidden />
              Mark all as read
            </Button>
          </div>
        ) : null}
      </header>
      <div className="la-subnav" role="tablist" aria-label="Notification filter">
        {(
          [
            ["all", "All"],
            ["unread", unreadCount ? `Unread (${unreadCount})` : "Unread"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={filter === id}
            className={`la-subnav-btn${filter === id ? " is-active" : ""}`}
            onClick={() => setFilter(id)}
          >
            {label}
          </button>
        ))}
      </div>
      <section className="card card-compact notif-page-card">
        {items === null ? (
          <div className="notif-skeleton" role="status" aria-label="Loading notifications">
            {[1, 2, 3, 4, 5].map((n) => (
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
        {items?.length === 0 ? (
          <p className="notif-empty">
            {filter === "unread" ? "No unread notifications." : "Nothing here yet."}
          </p>
        ) : null}
        {items?.length ? (
          <ul className="notif-list">
            {items.map((item) => (
              <li key={item.id}>
                <NotificationRow item={item} onOpen={() => void openItem(item)} />
              </li>
            ))}
          </ul>
        ) : null}
        {cursor ? (
          <div className="notif-more">
            <Button
              type="button"
              variant="ghost"
              disabled={loadingMore}
              onClick={() => void loadMore()}
            >
              {loadingMore ? "Loading…" : "Load more"}
            </Button>
          </div>
        ) : null}
      </section>
    </div>
  );
}
