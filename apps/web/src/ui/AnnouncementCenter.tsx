import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate } from "react-router-dom";
import { Check, Megaphone, X } from "lucide-react";
import { api } from "../lib/api";
import { unreadBadgeLabel } from "../lib/notifications";
import {
  ANNOUNCEMENTS_CHANGED_EVENT,
  ANNOUNCEMENTS_CHANNEL,
  ANNOUNCEMENTS_OPEN_EVENT,
  ORG_DATA_EVENT,
  publishAnnouncementsUnread,
} from "../lib/org-events";
import { useBodyScrollLock } from "../lib/useBodyScrollLock";
import AnnouncementImage from "./AnnouncementImage";

type Announcement = {
  id: string;
  title: string;
  content: string;
  hasImage?: boolean;
  imageFileName?: string | null;
  publishedAt: string | null;
  expiresAt?: string | null;
  read?: boolean;
  readAt?: string | null;
};

type FeedResponse = {
  success: true;
  data: {
    announcements: Announcement[];
    unreadCount: number;
    unseenCount: number;
    nextExpiresAt?: string | null;
    nextScheduledAt?: string | null;
  };
};

type PopupResponse = FeedResponse;

const MAX_TIMEOUT_MS = 2_147_483_647;
const EXPIRY_BUFFER_MS = 250;

const isStillActive = (item: Announcement, now = Date.now()) => {
  if (!item.expiresAt) return true;
  const expiresAtMs = Date.parse(item.expiresAt);
  return Number.isNaN(expiresAtMs) || expiresAtMs > now;
};

const earliestRefreshMs = (
  nextExpiresAt: string | null,
  nextScheduledAt: string | null,
  items: Announcement[],
) => {
  let earliest: number | null = null;
  const consider = (value?: string | null) => {
    if (!value) return;
    const ms = Date.parse(value);
    if (Number.isNaN(ms)) return;
    if (earliest === null || ms < earliest) earliest = ms;
  };
  consider(nextExpiresAt);
  consider(nextScheduledAt);
  for (const item of items) consider(item.expiresAt);
  return earliest;
};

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
  const location = useLocation();
  const navigate = useNavigate();
  const [unreadCount, setUnreadCount] = useState(0);
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [nextExpiresAt, setNextExpiresAt] = useState<string | null>(null);
  const [nextScheduledAt, setNextScheduledAt] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [unavailableAnnouncement, setUnavailableAnnouncement] = useState(false);
  const [trackingFailed, setTrackingFailed] = useState(false);
  const [actionFailed, setActionFailed] = useState(false);
  const [dismissIds, setDismissIds] = useState<string[]>([]);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const loadedRef = useRef(false);
  const openRef = useRef(open);
  openRef.current = open;
  useBodyScrollLock(open);

  const syncUnreadCount = useCallback((next: number) => {
    setUnreadCount(next);
    publishAnnouncementsUnread(next);
  }, []);

  const refresh = useCallback(async () => {
    try {
      const response = await claimPopup();
      syncUnreadCount(response.data.unreadCount);
      setNextExpiresAt(response.data.nextExpiresAt ?? null);
      setNextScheduledAt(response.data.nextScheduledAt ?? null);
      setTrackingFailed(false);
      setLoadFailed(false);
      if (response.data.announcements.length) {
        const newIds = response.data.announcements.map((item) => item.id);
        setDismissIds((current) => Array.from(new Set([...current, ...newIds])));
        if (openRef.current) {
          const feed = await loadFeed();
          setAnnouncements(feed.data.announcements);
          syncUnreadCount(feed.data.unreadCount);
          setNextExpiresAt(feed.data.nextExpiresAt ?? null);
          setNextScheduledAt(feed.data.nextScheduledAt ?? null);
        } else {
          setAnnouncements(response.data.announcements);
          setOpen(true);
        }
      } else if (openRef.current) {
        const feed = await loadFeed();
        setAnnouncements(feed.data.announcements);
        syncUnreadCount(feed.data.unreadCount);
        setNextExpiresAt(feed.data.nextExpiresAt ?? null);
        setNextScheduledAt(feed.data.nextScheduledAt ?? null);
      } else {
        setAnnouncements((current) => current.filter((item) => isStillActive(item)));
      }
    } catch {
      setTrackingFailed(true);
      try {
        const response = await loadFeed();
        syncUnreadCount(response.data.unreadCount);
        setNextExpiresAt(response.data.nextExpiresAt ?? null);
        setNextScheduledAt(response.data.nextScheduledAt ?? null);
        if (openRef.current) {
          setAnnouncements(response.data.announcements);
        } else {
          setAnnouncements((current) => current.filter((item) => isStillActive(item)));
        }
        setLoadFailed(false);
      } catch {
        setLoadFailed(true);
      }
    }
  }, [syncUnreadCount]);

  useEffect(() => {
    if (loadedRef.current) return;
    loadedRef.current = true;
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(
      () => {
        if (document.visibilityState === "visible") void refresh();
      },
      open ? 5_000 : 30_000,
    );
    const onFocus = () => void refresh();
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    const onAnnouncementsChange = () => void refresh();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener(ANNOUNCEMENTS_CHANGED_EVENT, onAnnouncementsChange);
    window.addEventListener(ORG_DATA_EVENT, onAnnouncementsChange);
    let channel: BroadcastChannel | null = null;
    if (typeof BroadcastChannel !== "undefined") {
      try {
        channel = new BroadcastChannel(ANNOUNCEMENTS_CHANNEL);
        channel.onmessage = () => void refresh();
      } catch {
        channel = null;
      }
    }
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener(ANNOUNCEMENTS_CHANGED_EVENT, onAnnouncementsChange);
      window.removeEventListener(ORG_DATA_EVENT, onAnnouncementsChange);
      channel?.close();
    };
  }, [open, refresh]);

  useEffect(() => {
    const targetMs = earliestRefreshMs(nextExpiresAt, nextScheduledAt, announcements);
    if (targetMs === null) return;
    const delay = targetMs - Date.now() + EXPIRY_BUFFER_MS;
    if (delay > MAX_TIMEOUT_MS) return;
    const timer = window.setTimeout(
      () => {
        void refresh();
      },
      Math.max(EXPIRY_BUFFER_MS, delay),
    );
    return () => window.clearTimeout(timer);
  }, [nextExpiresAt, nextScheduledAt, announcements, refresh]);

  const close = useCallback(() => {
    setOpen(false);
    setUnavailableAnnouncement(false);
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

  const openManually = async (targetAnnouncementId?: string | null) => {
    if (open) {
      close();
      return;
    }
    setLoading(true);
    setLoadFailed(false);
    setUnavailableAnnouncement(false);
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
      const rows = response.data.announcements;
      if (targetAnnouncementId) {
        const target = rows.find((item) => item.id === targetAnnouncementId);
        if (!target) {
          setUnavailableAnnouncement(true);
          setAnnouncements([]);
        } else {
          setUnavailableAnnouncement(false);
          setAnnouncements([target, ...rows.filter((item) => item.id !== targetAnnouncementId)]);
        }
      } else {
        setAnnouncements(rows);
      }
      syncUnreadCount(response.data.unreadCount);
      setNextExpiresAt(response.data.nextExpiresAt ?? null);
      setNextScheduledAt(response.data.nextScheduledAt ?? null);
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
      setUnreadCount((count) => {
        const next = Math.max(0, count - (item.read ? 0 : 1));
        publishAnnouncementsUnread(next);
        return next;
      });
      setActionFailed(false);
    } catch {
      setActionFailed(true);
      void refresh();
    }
  };

  const openManuallyRef = useRef(openManually);
  openManuallyRef.current = openManually;

  useEffect(() => {
    const onOpenRequested = () => {
      if (!openRef.current) {
        void openManuallyRef.current();
      }
    };
    window.addEventListener(ANNOUNCEMENTS_OPEN_EVENT, onOpenRequested);
    return () => window.removeEventListener(ANNOUNCEMENTS_OPEN_EVENT, onOpenRequested);
  }, []);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (params.get("announcements") !== "1") return;
    const targetAnnouncementId = params.get("announcementId");
    params.delete("announcements");
    params.delete("announcementId");
    const nextSearch = params.toString();
    navigate(`${location.pathname}${nextSearch ? `?${nextSearch}` : ""}`, { replace: true });
    if (!openRef.current) {
      void openManuallyRef.current(targetAnnouncementId);
    }
  }, [location.pathname, location.search, navigate]);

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
                  className={`announcement-center-list${loading || unavailableAnnouncement || announcements.length === 0 ? " is-state-only" : ""}`}
                >
                  {loading ? (
                    <div className="announcement-center-state-body">
                      <p className="announcement-center-state">Loading announcements…</p>
                    </div>
                  ) : null}
                  {!loading &&
                  loadFailed &&
                  announcements.length === 0 &&
                  !unavailableAnnouncement ? (
                    <div className="announcement-center-state-body">
                      <p className="announcement-center-state" role="alert">
                        Could not load announcements. Close and try again.
                      </p>
                    </div>
                  ) : null}
                  {!loading &&
                  !loadFailed &&
                  (unavailableAnnouncement || announcements.length === 0) ? (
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
                        {unavailableAnnouncement ? (
                          <>
                            <h3>Announcement unavailable</h3>
                            <p>
                              This announcement is no longer available or you do not have permission
                              to view it.
                            </p>
                          </>
                        ) : (
                          <>
                            <h3>No announcements</h3>
                            <p>There are no active announcements at the moment.</p>
                          </>
                        )}
                      </div>
                    </div>
                  ) : null}
                  {!loading && !unavailableAnnouncement && announcements.length > 0 ? (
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
                          {item.hasImage ? (
                            <AnnouncementImage
                              announcementId={item.id}
                              alt={item.title || item.imageFileName || "Announcement image"}
                            />
                          ) : null}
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
