import { api } from "./api";

export type NotificationItem = {
  id: string;
  type: string;
  reason: string;
  title: string;
  body: string | null;
  entityType: string | null;
  entityId: string | null;
  linkPath: string | null;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
  actor: {
    name: string;
    firstName: string | null;
    lastName: string | null;
    avatarUrl: string | null;
  } | null;
};

export type NotificationPage = {
  data: NotificationItem[];
  nextCursor: string | null;
  unreadCount: number;
};

/** Fired after read state changes so the bell and the full page stay in step. */
export const NOTIFICATIONS_EVENT = "hrms-notifications-change";

export const announceNotificationsChanged = () => {
  window.dispatchEvent(new Event(NOTIFICATIONS_EVENT));
};

export const fetchUnreadCount = async () => {
  const body = await api<{ success: true; data: { count: number } }>(
    "/api/org/notifications/unread-count",
  );
  return body.data.count;
};

export const fetchNotifications = async (
  options: {
    limit?: number;
    cursor?: string | null;
    unread?: boolean;
  } = {},
): Promise<NotificationPage> => {
  const params = new URLSearchParams();
  if (options.limit) params.set("limit", String(options.limit));
  if (options.cursor) params.set("cursor", options.cursor);
  if (options.unread) params.set("unread", "true");
  const query = params.toString();
  const body = await api<{ success: true } & NotificationPage>(
    `/api/org/notifications${query ? `?${query}` : ""}`,
  );
  return { data: body.data, nextCursor: body.nextCursor, unreadCount: body.unreadCount };
};

export const markNotificationRead = async (id: string) => {
  await api(`/api/org/notifications/${encodeURIComponent(id)}/read`, { method: "POST" });
  announceNotificationsChanged();
};

export const markAllNotificationsRead = async () => {
  await api("/api/org/notifications/read-all", { method: "POST" });
  announceNotificationsChanged();
};

export const unreadBadgeLabel = (count: number) => (count > 9 ? "9+" : String(count));
