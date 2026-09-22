import { useMemo } from "react";
import { Navigate, useNavigate } from "react-router-dom";
import {
  homePathForMembership,
  readUser,
  roleLabelForMembership,
  selectOrganization,
} from "../lib/auth";
import AuthScreen from "../ui/AuthScreen";
import Button from "../ui/Button";

export default function SelectEntityPage() {
  const navigate = useNavigate();
  const user = readUser();
  const memberships = user?.memberships ?? [];

  const sorted = useMemo(
    () =>
      [...memberships].toSorted((a, b) =>
        a.organization.name.localeCompare(b.organization.name, undefined, { sensitivity: "base" }),
      ),
    [memberships],
  );

  if (!user) {
    return <Navigate to="/login" replace />;
  }

  if (memberships.length === 0) {
    return <Navigate to="/login" replace />;
  }

  if (memberships.length === 1) {
    return <Navigate to={homePathForMembership(memberships[0]!)} replace />;
  }

  return (
    <AuthScreen
      title="Choose an entity"
      subtitle="This email is linked to more than one company. Pick where you want to continue."
    >
      <ul className="entity-picker-list">
        {sorted.map((membership) => (
          <li key={membership.membershipId || membership.organization.id}>
            <button
              type="button"
              className="entity-picker-item"
              onClick={() => {
                navigate(selectOrganization(membership.organization.id, user), { replace: true });
              }}
            >
              <strong>{membership.organization.name}</strong>
              <span className="hint">{roleLabelForMembership(membership)}</span>
            </button>
          </li>
        ))}
      </ul>
      <Button type="button" variant="ghost" onClick={() => navigate("/login", { replace: true })}>
        Use a different account
      </Button>
    </AuthScreen>
  );
}
