type NotificationRow = {
  id: string;
  type: string;
  reason: string;
  title: string;
  body: string | null;
  entityType: string | null;
  entityId: string | null;
  linkPath: string | null;
  readAt: Date | null;
  createdAt: Date;
  actor?: {
    user: { firstName: string; lastName: string; email: string; avatarUrl: string | null } | null;
  } | null;
};

export const serializeNotification = (row: NotificationRow) => ({
  id: row.id,
  type: row.type,
  reason: row.reason,
  title: row.title,
  body: row.body,
  entityType: row.entityType,
  entityId: row.entityId,
  linkPath: row.linkPath,
  isRead: row.readAt !== null,
  readAt: row.readAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
  actor: row.actor?.user
    ? {
        name:
          [row.actor.user.firstName, row.actor.user.lastName].filter(Boolean).join(" ") ||
          row.actor.user.email,
        firstName: row.actor.user.firstName,
        lastName: row.actor.user.lastName,
        avatarUrl: row.actor.user.avatarUrl,
      }
    : null,
});
