import { Router } from "express";
import {
  COLOR_CATALOG,
  COLOR_PRESETS,
  MAX_PICKED_COLORS,
  MIN_PICKED_COLORS,
} from "../../lib/colors.js";
import { listCountries } from "../../lib/country-catalog.js";
import { getModuleCatalog } from "../registry.js";

const publicRouter = Router();

publicRouter.get("/colors", (_req, res) => {
  res.json({
    success: true,
    data: {
      catalog: COLOR_CATALOG,
      presets: COLOR_PRESETS,
      min: MIN_PICKED_COLORS,
      max: MAX_PICKED_COLORS,
    },
  });
});

publicRouter.get("/modules", (_req, res) => {
  res.json({ success: true, data: getModuleCatalog() });
});

publicRouter.get("/countries", async (_req, res, next) => {
  try {
    const countries = await listCountries();
    res.json({ success: true, data: countries });
  } catch (error) {
    next(error);
  }
});

export default publicRouter;
