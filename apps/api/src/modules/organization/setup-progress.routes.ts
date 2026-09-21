import { Router } from "express";
import { getOrgSetupProgress, markOrgAccessReviewed } from "../../lib/org-setup-progress.js";
import {
  requireAuth,
  requireAnyPermission,
  requirePermission,
  type AuthedRequest,
} from "../../middleware/auth.js";

const setupProgressRouter = Router();
const setupViewer = [
  requireAuth,
  requireAnyPermission("company.manage", "structure.manage", "roles.manage", "people.invite"),
] as const;
const accessAdmin = [requireAuth, requirePermission("roles.manage")] as const;

setupProgressRouter.get("/", ...setupViewer, async (req: AuthedRequest, res) => {
  const progress = await getOrgSetupProgress(req.organizationId!);
  res.json({ success: true, data: progress });
});

setupProgressRouter.post("/access-reviewed", ...accessAdmin, async (req: AuthedRequest, res) => {
  try {
    await markOrgAccessReviewed(req.organizationId!);
  } catch (error) {
    res.status(400).json({
      success: false,
      message: error instanceof Error ? error.message : "Could not mark access as reviewed.",
    });
    return;
  }
  const progress = await getOrgSetupProgress(req.organizationId!);
  res.json({
    success: true,
    message: "Access roles marked as reviewed.",
    data: progress,
  });
});

export default setupProgressRouter;
