import { EventEmitter } from "node:events";
import type { Request, Response } from "express";

export type ProfileUpdateEvent = {
  organizationId: string;
  membershipId: string;
  kind: "profile_change" | "document" | "profile";
  timestamp: string;
};

const emitter = new EventEmitter();
emitter.setMaxListeners(0);

const channelFor = (organizationId: string, membershipId: string) =>
  `profile:${organizationId}:${membershipId}`;

/** Emits a real-time notification when an employee's profile fields or documents change or are decided. */
export const emitProfileUpdated = (input: {
  organizationId: string;
  membershipId: string;
  kind?: ProfileUpdateEvent["kind"];
}) => {
  const payload: ProfileUpdateEvent = {
    organizationId: input.organizationId,
    membershipId: input.membershipId,
    kind: input.kind ?? "profile",
    timestamp: new Date().toISOString(),
  };
  emitter.emit(channelFor(input.organizationId, input.membershipId), payload);
};

/** Subscribes to real-time updates for a single employee membership and returns an unsubscribe handler. */
export const subscribeProfileUpdated = (
  organizationId: string,
  membershipId: string,
  listener: (event: ProfileUpdateEvent) => void,
) => {
  const channel = channelFor(organizationId, membershipId);
  emitter.on(channel, listener);
  return () => {
    emitter.off(channel, listener);
  };
};

/** Attaches an SSE stream that pushes `profile_updated` events immediately on changes/decisions. */
export const attachProfileEventsStream = (
  req: Request,
  res: Response,
  organizationId: string,
  membershipId: string,
) => {
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();
  res.write(": connected\n\n");

  const unsubscribe = subscribeProfileUpdated(organizationId, membershipId, (payload) => {
    if (res.writableEnded) return;
    res.write(`event: profile_updated\ndata: ${JSON.stringify(payload)}\n\n`);
  });

  const keepAlive = setInterval(() => {
    if (!res.writableEnded) {
      res.write(": ping\n\n");
    }
  }, 25_000);
  keepAlive.unref?.();

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    clearInterval(keepAlive);
    unsubscribe();
  };

  req.on("close", cleanup);
  req.on("error", cleanup);
};
