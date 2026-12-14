export const ORG_DATA_EVENT = "hrms-org-data-change";
export const ANNOUNCEMENTS_CHANGED_EVENT = "hrms-announcements-change";
export const ANNOUNCEMENTS_UNREAD_EVENT = "hrms-announcements-unread";
export const ANNOUNCEMENTS_OPEN_EVENT = "hrms-announcements-open";
export const ANNOUNCEMENTS_CHANNEL = "hrms-announcements";

export const notifyOrgDataChanged = () => {
  window.dispatchEvent(new Event(ORG_DATA_EVENT));
};

export const notifyAnnouncementsChanged = () => {
  window.dispatchEvent(new Event(ANNOUNCEMENTS_CHANGED_EVENT));
  notifyOrgDataChanged();
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const channel = new BroadcastChannel(ANNOUNCEMENTS_CHANNEL);
      channel.postMessage({ type: "changed", at: Date.now() });
      channel.close();
    } catch {
      /* ignore BroadcastChannel unsupported environments */
    }
  }
};

export const publishAnnouncementsUnread = (unreadCount: number) => {
  window.dispatchEvent(
    new CustomEvent<{ unreadCount: number }>(ANNOUNCEMENTS_UNREAD_EVENT, {
      detail: { unreadCount },
    }),
  );
};

export const requestOpenAnnouncements = () => {
  window.dispatchEvent(new Event(ANNOUNCEMENTS_OPEN_EVENT));
};
