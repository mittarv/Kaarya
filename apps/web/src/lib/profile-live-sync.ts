import { getToken } from "./api";
import { readSessionItem, SESSION_ORG_KEY } from "./session-store";

export type CrossTabProfileUpdate = {
  userId?: string | null;
  membershipId?: string | null;
  at?: number;
};

const CHANNEL_NAME = "hrms-profile-updates";

/** Broadcasts a profile/document decision across same-browser tabs for zero-latency refresh. */
export const notifyProfileUpdatedCrossTab = (detail: CrossTabProfileUpdate) => {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return;
  try {
    const channel = new BroadcastChannel(CHANNEL_NAME);
    channel.postMessage({ ...detail, at: Date.now() });
    channel.close();
  } catch {
    // BroadcastChannel is best-effort
  }
};

type LiveSyncOptions = {
  eventsPath: string;
  userId?: string | null;
  membershipId?: string | null;
  onUpdate: () => void;
  signal: AbortSignal;
};

/**
 * Subscribes to instant server-sent `profile_updated` events and same-browser
 * `BroadcastChannel` notifications so approvals/rejections update immediately without reload.
 */
export const subscribeProfileLiveUpdates = ({
  eventsPath,
  userId,
  membershipId,
  onUpdate,
  signal,
}: LiveSyncOptions) => {
  let channel: BroadcastChannel | null = null;
  if (typeof window !== "undefined" && typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent<CrossTabProfileUpdate | undefined>) => {
        if (signal.aborted) return;
        const msg = event.data;
        if (!msg) {
          onUpdate();
          return;
        }
        const matchesUser = Boolean(userId && msg.userId && msg.userId === userId);
        const matchesMember = Boolean(
          membershipId && msg.membershipId && msg.membershipId === membershipId,
        );
        if (matchesUser || matchesMember || (!msg.userId && !msg.membershipId)) {
          onUpdate();
        }
      };
    } catch {
      channel = null;
    }
  }

  let reconnectTimer: number | null = null;
  let activeStreamController: AbortController | null = null;
  let attempt = 0;

  const connect = async () => {
    while (!signal.aborted) {
      activeStreamController = new AbortController();
      const onParentAbort = () => activeStreamController?.abort();
      signal.addEventListener("abort", onParentAbort, { once: true });

      try {
        const headers = new Headers({
          Accept: "text/event-stream",
          "Cache-Control": "no-cache",
        });
        const token = getToken();
        if (token) {
          headers.set("Authorization", `Bearer ${token}`);
        }
        const organizationId = readSessionItem(SESSION_ORG_KEY);
        if (organizationId) {
          headers.set("x-organization-id", organizationId);
        }

        const response = await fetch(eventsPath, {
          headers,
          credentials: "include",
          cache: "no-store",
          signal: activeStreamController.signal,
        });

        if (!response.ok || !response.body) {
          throw new Error(`SSE status ${response.status}`);
        }

        attempt = 0;
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";

        while (!signal.aborted && !activeStreamController.signal.aborted) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split(/\r?\n\r?\n/);
          buffer = frames.pop() ?? "";
          for (const frame of frames) {
            if (frame.includes("event: profile_updated")) {
              onUpdate();
            }
          }
        }
      } catch {
        // Reconnect below unless aborted
      } finally {
        signal.removeEventListener("abort", onParentAbort);
      }

      if (signal.aborted) break;
      const delay = Math.min(5000, 1000 * 2 ** Math.min(attempt, 2));
      attempt += 1;
      await new Promise<void>((resolve) => {
        reconnectTimer = window.setTimeout(() => {
          reconnectTimer = null;
          resolve();
        }, delay);
      });
    }
  };

  void connect();

  return () => {
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    activeStreamController?.abort();
    channel?.close();
  };
};
