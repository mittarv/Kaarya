import { useEffect, useState } from "react";
import { getToken } from "../lib/api";
import { readStoredOrganizationId } from "../lib/org-routes";

export default function AnnouncementImage({
  announcementId,
  alt,
  className = "announcement-inline-image",
}: {
  announcementId: string;
  alt: string;
  className?: string;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let objectUrl: string | null = null;
    const controller = new AbortController();

    const load = async () => {
      setFailed(false);
      setSrc(null);
      try {
        const headers = new Headers();
        const token = getToken();
        if (token) headers.set("Authorization", `Bearer ${token}`);
        const orgId = readStoredOrganizationId();
        if (orgId) headers.set("x-organization-id", orgId);

        const response = await fetch(`/api/org/announcements/${announcementId}/image`, {
          headers,
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) {
          if (active) setFailed(true);
          return;
        }
        const blob = await response.blob();
        if (!active) return;
        objectUrl = URL.createObjectURL(blob);
        setSrc(objectUrl);
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
        if (active) setFailed(true);
      }
    };

    void load();

    return () => {
      active = false;
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [announcementId]);

  if (failed || !src) return null;

  return (
    <div className="announcement-inline-image-wrap">
      <img src={src} alt={alt} className={className} loading="lazy" />
    </div>
  );
}
