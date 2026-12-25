import { Router } from "express";
import { requireAuth, requireOrgMember } from "../../middleware/auth.js";
import { requireModuleEnabled } from "../../middleware/module-enabled.js";
import compensationRouter from "./employee-compensation.routes.js";
import componentRouter from "./salary-component.routes.js";
import templateRouter from "./salary-template.routes.js";
import reimbursementCategoryRouter from "./reimbursement-category.routes.js";
import reimbursementClaimRouter from "./reimbursement-claim.routes.js";
import payrollRunRouter from "./payroll-run.routes.js";
import payrollEmployeeRouter from "./payroll-employee.routes.js";
import importedPayslipAdminRouter from "./imported-payslip-admin.routes.js";
import form16Router from "./form16.routes.js";

import billablesRouter from "./billables-read.routes.js";

const router = Router();
router.use(requireAuth, requireOrgMember);

router.use("/billables", billablesRouter);
router.use("/runs", payrollRunRouter);
router.use("/employees", payrollEmployeeRouter);
router.use("/imported-payslips", importedPayslipAdminRouter);
router.use("/salary-components", componentRouter);
router.use("/salary-templates", templateRouter);
router.use("/compensations", compensationRouter);
router.use("/reimbursement-categories", reimbursementCategoryRouter);
router.use("/reimbursement-claims", reimbursementClaimRouter);
router.use("/form16", requireModuleEnabled("payroll"), form16Router);

export default router;
