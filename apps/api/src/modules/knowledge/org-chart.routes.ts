import { Router } from "express";
import { prisma } from "../../lib/prisma.js";
import { requireAuth, requirePermission, type AuthedRequest } from "../../middleware/auth.js";

const router = Router();

/**
 * GET /api/org/org-chart
 * Flat node list built from Membership.reportsToMembershipId. Only employed,
 * non-exited members are returned; the client assembles the tree.
 */
router.get("/", requireAuth, requirePermission("people.read"), async (req: AuthedRequest, res) => {
  const members = await prisma.membership.findMany({
    where: {
      organizationId: req.organizationId!,
      isEmployed: true,
      employmentStatus: { not: "exited" },
    },
    select: {
      id: true,
      reportsToMembershipId: true,
      user: {
        select: { id: true, firstName: true, lastName: true, email: true, avatarUrl: true },
      },
      department: { select: { name: true } },
      designation: { select: { name: true } },
    },
    orderBy: [{ user: { firstName: "asc" } }, { user: { lastName: "asc" } }],
  });

  const nodes = members.map((member) => ({
    membershipId: member.id,
    userId: member.user.id,
    name:
      [member.user.firstName, member.user.lastName].filter(Boolean).join(" ") || member.user.email,
    email: member.user.email,
    avatarUrl: member.user.avatarUrl,
    department: member.department?.name ?? null,
    designation: member.designation?.name ?? null,
    reportsToMembershipId: member.reportsToMembershipId,
  }));

  res.json({ success: true, data: { nodes } });
});

export default router;
