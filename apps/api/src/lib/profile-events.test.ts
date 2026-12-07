import { describe, expect, it, vi } from "vitest";
import { emitProfileUpdated, subscribeProfileUpdated } from "./profile-events.js";

describe("profile-events broker", () => {
  it("delivers updates only to the matching organization and membership and stops after unsubscribe", () => {
    const listenerA = vi.fn();
    const listenerB = vi.fn();
    const unsubA = subscribeProfileUpdated("org-1", "mem-1", listenerA);
    const unsubB = subscribeProfileUpdated("org-1", "mem-2", listenerB);

    emitProfileUpdated({ organizationId: "org-1", membershipId: "mem-1", kind: "document" });
    expect(listenerA).toHaveBeenCalledTimes(1);
    expect(listenerA).toHaveBeenCalledWith(
      expect.objectContaining({
        organizationId: "org-1",
        membershipId: "mem-1",
        kind: "document",
      }),
    );
    expect(listenerB).not.toHaveBeenCalled();

    unsubA();
    emitProfileUpdated({ organizationId: "org-1", membershipId: "mem-1", kind: "profile_change" });
    expect(listenerA).toHaveBeenCalledTimes(1);
    unsubB();
  });
});
