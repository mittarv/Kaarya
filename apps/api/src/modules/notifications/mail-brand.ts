import { env } from "../../config/env.js";
import { isHexColor, luminance, mix, type ColorScheme } from "../../lib/colors.js";
import {
  DEFAULT_INSTANCE_NAME,
  defaultInstanceColorScheme,
  getInstanceColorScheme,
  getInstanceName,
} from "../../lib/instance-branding.js";
import { logger } from "../../lib/logger.js";
import { prisma } from "../../lib/prisma.js";

export type MailColors = {
  primary: string;
  onPrimary: string;
  page: string;
  line: string;
  tint: string;
  ink: string;
  body: string;
  muted: string;
};

export type MailBrand = {
  name: string;
  logoUrl: string | null;
  colors: MailColors;
};

const PRODUCT_NAME = "Kaarya";
const INK = "#0f172a";

const tokenValue = (scheme: ColorScheme, key: string) => {
  const value = scheme.tokens.find((token) => token.key === key)?.value;
  return isHexColor(value) ? value.toLowerCase() : null;
};

/** Email clients render on white, so only the primary and a light surface carry the brand. */
export const mailColors = (scheme: ColorScheme): MailColors => {
  const primary = tokenValue(scheme, "primary") ?? "#111111";
  const surface = tokenValue(scheme, "surface");
  const page = surface && luminance(surface) > 0.85 ? surface : mix(primary, "#ffffff", 0.94);
  return {
    primary,
    onPrimary: luminance(primary) > 0.6 ? INK : "#ffffff",
    page,
    line: mix(page, INK, 0.1),
    tint: mix(primary, "#ffffff", 0.93),
    ink: INK,
    body: "#334155",
    muted: "#64748b",
  };
};

/** Inline data URLs are stripped by most mail clients, so only fetchable addresses are used. */
export const absoluteLogoUrl = (logoUrl: string | null | undefined) => {
  if (!logoUrl) return null;
  if (/^https?:\/\//i.test(logoUrl)) return logoUrl;
  if (logoUrl.startsWith("/")) return new URL(logoUrl, env.appUrl).toString();
  return null;
};

export const defaultMailBrand = (): MailBrand => ({
  name: PRODUCT_NAME,
  logoUrl: null,
  colors: mailColors(defaultInstanceColorScheme()),
});

export const resolveMailBrand = async (organizationId?: string | null): Promise<MailBrand> => {
  try {
    const [scheme, organization, primaryCompany, instanceName] = await Promise.all([
      getInstanceColorScheme(),
      organizationId
        ? prisma.organization.findUnique({
            where: { id: organizationId },
            select: { name: true, logoUrl: true },
          })
        : null,
      organizationId
        ? prisma.company.findFirst({
            where: { organizationId },
            orderBy: { createdAt: "asc" },
            select: { name: true, logoUrl: true },
          })
        : null,
      getInstanceName(),
    ]);
    const fallbackName = instanceName === DEFAULT_INSTANCE_NAME ? PRODUCT_NAME : instanceName;
    return {
      name: organization?.name || primaryCompany?.name || fallbackName,
      logoUrl: absoluteLogoUrl(organization?.logoUrl || primaryCompany?.logoUrl),
      colors: mailColors(scheme),
    };
  } catch (error) {
    logger.warn(
      { err: error instanceof Error ? error.message : String(error) },
      "Mail branding unavailable",
    );
    return defaultMailBrand();
  }
};
