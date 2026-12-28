import { useState } from "react";

export function personInitials(
  firstName?: string | null,
  lastName?: string | null,
  email?: string,
) {
  const first = firstName?.trim();
  const last = lastName?.trim();
  if (first && last) {
    return `${first[0]}${last[0]}`.toUpperCase();
  }
  if (first) {
    return first.slice(0, 2).toUpperCase();
  }
  if (last) {
    return last.slice(0, 2).toUpperCase();
  }
  return email?.[0]?.toUpperCase() || "?";
}

type PersonAvatarProps = {
  firstName?: string | null;
  lastName?: string | null;
  email?: string;
  avatarUrl?: string | null;
  size?: "sm" | "md" | "lg";
  className?: string;
};

export function PersonAvatar({
  firstName,
  lastName,
  email,
  avatarUrl,
  size = "md",
  className,
}: PersonAvatarProps) {
  const [imageFailed, setImageFailed] = useState(false);
  const initials = personInitials(firstName, lastName, email);
  const showPhoto = Boolean(avatarUrl) && !imageFailed;
  const classes = ["person-avatar", `is-${size}`, className].filter(Boolean).join(" ");

  if (showPhoto) {
    return (
      <span className={classes}>
        <img
          src={avatarUrl!}
          alt=""
          referrerPolicy="no-referrer"
          onError={() => setImageFailed(true)}
        />
      </span>
    );
  }

  return (
    <span className={classes} aria-hidden>
      {initials}
    </span>
  );
}

/** For lists that carry one full name instead of its parts. */
export function NamedAvatar({
  name,
  avatarUrl,
  className,
}: {
  name: string;
  avatarUrl?: string | null;
  className?: string;
}) {
  const [firstName, lastName] = name.trim().split(/\s+/);
  return (
    <PersonAvatar
      firstName={firstName}
      lastName={lastName}
      avatarUrl={avatarUrl}
      className={className}
    />
  );
}
