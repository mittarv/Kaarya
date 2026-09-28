import { Router } from "express";
import compensationRouter from "./employee-compensation.routes.js";
import componentRouter from "./salary-component.routes.js";
import templateRouter from "./salary-template.routes.js";
import reimbursementCategoryRouter from "./reimbursement-category.routes.js";
import reimbursementClaimRouter from "./reimbursement-claim.routes.js";

const router = Router();

router.use("/salary-components", componentRouter);
router.use("/salary-templates", templateRouter);
router.use("/compensations", compensationRouter);
router.use("/reimbursement-categories", reimbursementCategoryRouter);
router.use("/reimbursement-claims", reimbursementClaimRouter);

export default router;
