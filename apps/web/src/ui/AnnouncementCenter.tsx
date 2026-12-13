import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Check, Megaphone, X } from "lucide-react";
import { api } from "../lib/api";
import { unreadBadgeLabel } from "../lib/notifications";
import { useBodyScrollLock } from "../lib/useBodyScrollLock";

type Announcement = {
  id: string;
  title: string;
  content: string;
  publishedAt: string | null;
  read?: boolean;
  readAt?: string | null;
};

type FeedResponse = {
  success: true;
  data: { announcements: Announcement[]; unreadCount: number; unseenCount: number };
};

type PopupResponse = FeedResponse;

const loadFeed = () => api<FeedResponse>("/api/org/announcements/employee-feed");
const claimPopup = () =>
  api<PopupResponse>("/api/org/announcements/employee-popup", { method: "POST" });

const dateLabel = (value: string | null) => {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat(undefined, { dateStyle: "medium" }).format(date);
};

export default function AnnouncementCenter() {
  const [unreadCount, setUnreadCount] = useState(0);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [trackingFailed, setTrackingFailed] = useState(false);
  const [actionFailed, setActionFailed] = useState(false);
  const [dismissIds, setDismissIds] = useState<string[]>([]);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const loadedRef = useRef(false);
  useBodyScrollLock(open);

  const refresh = useCallback(async () => {
    try {
      const response = await claimPopup();
      setUnreadCount(response.data.unreadCount);
      setTrackingFailed(false);
      setLoadFailed(false);
      if (response.data.announcements.length) {
        const newIds = response.data.announcements.map((item) => item.id);
        setDismissIds((current) => Array.from(new Set([...current, ...newIds])));
        setAnnouncements((current) => {
          const newIdSet = new Set(newIds);
          return [
            ...response.data.announcements,
            ...current.filter((item) => !newIdSet.has(item.id)),
          ];
        });
        setOpen(true);
      }
    } catch {
      setTrackingFailed(true);
      try {
        const response = await loadFeed();
        setUnreadCount(response.data.unreadCount);
        setLoadFailed(false);
      } catch {
        setLoadFailed(true);
      }
    }
  }, []);

  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 30_000);
    const onFocus = () => void refresh();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [refresh]);

  const close = useCallback(() => {
    setOpen(false);
    if (dismissIds.length) {
      void api("/api/org/announcements/employee-dismiss", {
        method: "POST",
        body: JSON.stringify({ announcementIds: dismissIds }),
      }).catch(() => undefined);
    }
    setDismissIds([]);
    window.setTimeout(() => triggerRef.current?.focus(), 0);
  }, [dismissIds]);

  useEffect(() => {
    if (!open) return;
    dialogRef.current?.querySelector<HTMLButtonElement>("button")?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, close]);

  const openManually = async () => {
    if (open) {
      close();
      return;
    }
    setLoading(true);
    setLoadFailed(false);
    setTrackingFailed(false);
    setActionFailed(false);
    setOpen(true);
    setAnnouncements([]);
    setDismissIds([]);
    try {
      try {
        const claimed = await claimPopup();
        setDismissIds(claimed.data.announcements.map((item) => item.id));
        setTrackingFailed(false);
      } catch {
        setTrackingFailed(true);
      }
      const response = await loadFeed();
      setAnnouncements(response.data.announcements);
      setUnreadCount(response.data.unreadCount);
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  const markRead = async (item: Announcement) => {
    try {
      await api("/api/org/announcements/employee-read", {
        method: "POST",
        body: JSON.stringify({ announcementId: item.id }),
      });
      setAnnouncements((rows) =>
        rows.map((row) => (row.id === item.id ? { ...row, read: true } : row)),
      );
      setUnreadCount((count) => Math.max(0, count - (item.read ? 0 : 1)));
      setActionFailed(false);
    } catch {
      setActionFailed(true);
    }
  };

  const label = unreadCount ? `Announcements, ${unreadCount} unread` : "Announcements";

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`workspace-icon-btn announcement-center-trigger${open ? " is-open" : ""}`}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => void openManually()}
      >
        <Megaphone size={16} strokeWidth={2.2} aria-hidden />
        {unreadCount ? (
          <span className="notif-bell-badge" aria-hidden>
            {unreadBadgeLabel(unreadCount)}
          </span>
        ) : null}
      </button>
      {open
        ? createPortal(
            <div
              className="announcement-center-overlay"
              role="presentation"
              onMouseDown={(event) => {
                if (event.target === event.currentTarget) close();
              }}
            >
              <section
                ref={dialogRef}
                className="announcement-center-dialog"
                role="dialog"
                aria-modal="true"
                aria-labelledby="announcement-center-title"
              >
                <header className="announcement-center-head">
                  <h2 id="announcement-center-title">Announcements</h2>
                  <button
                    type="button"
                    className="workspace-icon-btn announcement-center-close"
                    aria-label="Close announcements"
                    onClick={close}
                  >
                    <X size={18} aria-hidden />
                  </button>
                </header>
                <div
                  className={`announcement-center-list${loading || announcements.length === 0 ? " is-state-only" : ""}`}
                >
                  {loading ? (
                    <div className="announcement-center-state-body">
                      <p className="announcement-center-state">Loading announcements…</p>
                    </div>
                  ) : null}
                  {!loading && loadFailed && announcements.length === 0 ? (
                    <div className="announcement-center-state-body">
                      <p className="announcement-center-state" role="alert">
                        Could not load announcements. Close and try again.
                      </p>
                    </div>
                  ) : null}
                  {!loading && !loadFailed && announcements.length === 0 ? (
                    <div className="announcement-center-state-body">
                      {trackingFailed ? (
                        <p className="announcement-center-state" role="alert">
                          Could not update announcement display status. You can still read
                          announcements.
                        </p>
                      ) : null}
                      {actionFailed ? (
                        <p className="announcement-center-state" role="alert">
                          Could not update the read status. Please try again.
                        </p>
                      ) : null}
                      <div className="announcement-center-empty-state">
                        <span className="announcement-center-icon" aria-hidden>
                          <Megaphone size={30} strokeWidth={2} />
                        </span>
                        <h3>No announcements</h3>
                        <p>There are no active announcements at the moment.</p>
                      </div>
                    </div>
                  ) : null}
                  {!loading && announcements.length > 0 ? (
                    <>
                      {loadFailed ? (
                        <p className="announcement-center-state" role="alert">
                          Could not load announcements. Close and try again.
                        </p>
                      ) : null}
                      {trackingFailed ? (
                        <p className="announcement-center-state" role="alert">
                          Could not update announcement display status. You can still read
                          announcements.
                        </p>
                      ) : null}
                      {actionFailed ? (
                        <p className="announcement-center-state" role="alert">
                          Could not update the read status. Please try again.
                        </p>
                      ) : null}
                      {announcements.map((item) => (
                        <article
                          className={`announcement-center-card${item.read ? " is-read" : ""}`}
                          key={item.id}
                        >
                          <div className="announcement-center-card-head">
                            <h3>{item.title}</h3>
                            <time dateTime={item.publishedAt ?? undefined}>
                              {dateLabel(item.publishedAt)}
                            </time>
                          </div>
                          <p className="announcement-center-content">{item.content}</p>
                          <div className="announcement-center-card-foot">
                            {item.read ? (
                              <span className="announcement-center-read-label">
                                <Check size={14} aria-hidden /> Read
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="text-btn"
                                onClick={() => void markRead(item)}
                              >
                                Mark as read
                              </button>
                            )}
                          </div>
                        </article>
                      ))}
                    </>
                  ) : null}
                </div>
                <footer className="announcement-center-foot">
                  <button
                    type="button"
                    className="announcement-center-close-action"
                    onClick={close}
                  >
                    Close
                  </button>
                </footer>
              </section>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
