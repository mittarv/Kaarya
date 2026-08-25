import { Router } from "express";
import {
  COLOR_CATALOG,
  COLOR_PRESETS,
  MAX_PICKED_COLORS,
  MIN_PICKED_COLORS,
} from "../../lib/colors.js";
import { getModuleCatalog } from "../registry.js";
import { serializeCountries } from "../../lib/countries.js";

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

publicRouter.get("/countries", (_req, res) => {
  res.json({ success: true, data: serializeCountries() });
});

export default publicRouter;
