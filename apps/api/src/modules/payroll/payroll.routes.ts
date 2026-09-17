import { Router } from "express";
import compensationRouter from "./employee-compensation.routes.js";
import componentRouter from "./salary-component.routes.js";
import templateRouter from "./salary-template.routes.js";

const router = Router();

router.use("/salary-components", componentRouter);
router.use("/salary-templates", templateRouter);
router.use("/compensations", compensationRouter);

export default router;
