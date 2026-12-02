import type { Request, Response, Router } from "express";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockBiometricService } = vi.hoisted(() => {
  const mockBiometricService = {
    getDeviceBySerialNumber: vi.fn(),
    getActiveDevicesBySerialNumber: vi
      .fn()
      .mockResolvedValue([{ id: "dev-1", organizationId: "org-1", timezone: "Asia/Kolkata" }]),
    recordDeviceHeartbeat: vi.fn().mockResolvedValue(undefined),
    recordRawPunches: vi.fn().mockResolvedValue({ insertedCount: 1 }),
    processPendingPunches: vi.fn().mockResolvedValue({ processed: 1 }),
    takePendingDeviceCommands: vi.fn().mockResolvedValue("OK\n"),
    acknowledgeDeviceCommands: vi.fn().mockResolvedValue(undefined),
  };
  return { mockBiometricService };
});

vi.mock("./biometric.service.js", () => mockBiometricService);

import admsRouter from "./adms.routes.js";

type Layer = {
  route?: {
    path: string | string[];
    methods: Record<string, boolean>;
    stack: Array<{ handle: (req: Request, res: Response, next?: any) => unknown }>;
  };
};

const handlerFor = (router: Router, method: string, path: string) => {
  const layer = (router.stack as Layer[]).find((row) => {
    if (!row.route) return false;
    const matchesPath = Array.isArray(row.route.path)
      ? row.route.path.includes(path)
      : row.route.path === path;
    return matchesPath && row.route.methods[method.toLowerCase()];
  });
  const stack = layer?.route?.stack ?? [];
  return stack[stack.length - 1]!.handle;
};

const makeRes = () => {
  const res = {
    statusCode: 200,
    body: null as unknown,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    type(_t: string) {
      return this;
    },
    send(payload: unknown) {
      this.body = payload;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res;
};

describe("adms.routes gatekeeping", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe("GET /cdata handshake", () => {
    it("rejects unregistered serial numbers with 404", async () => {
      mockBiometricService.getDeviceBySerialNumber.mockResolvedValue(null);
      const handler = handlerFor(admsRouter, "GET", "/cdata");
      const req = {
        query: { SN: "UNKNOWN-SN" },
        headers: {},
        socket: {},
      } as unknown as Request;
      const res = makeRes();

      await handler(req, res as unknown as Response);

      expect(res.statusCode).toBe(404);
      expect(res.body).toContain("not registered in Kaarya");
    });

    it("rejects disabled biometric module with 403", async () => {
      mockBiometricService.getDeviceBySerialNumber.mockResolvedValue({
        id: "dev-1",
        status: "online",
        organizationId: "org-1",
        timezone: "Asia/Kolkata",
        organization: {
          modules: [], // module not enabled
        },
      });
      const handler = handlerFor(admsRouter, "GET", "/cdata");
      const req = {
        query: { SN: "SN-1" },
        headers: {},
        socket: {},
      } as unknown as Request;
      const res = makeRes();

      await handler(req, res as unknown as Response);

      expect(res.statusCode).toBe(403);
      expect(res.body).toContain("Biometric module is disabled");
    });

    it("rejects disabled device status with 403", async () => {
      mockBiometricService.getDeviceBySerialNumber.mockResolvedValue({
        id: "dev-1",
        status: "disabled",
        organizationId: "org-1",
        timezone: "Asia/Kolkata",
        organization: {
          modules: [{ enabled: true }],
        },
      });
      const handler = handlerFor(admsRouter, "GET", "/cdata");
      const req = {
        query: { SN: "SN-1" },
        headers: {},
        socket: {},
      } as unknown as Request;
      const res = makeRes();

      await handler(req, res as unknown as Response);

      expect(res.statusCode).toBe(403);
      expect(res.body).toContain("is disabled in Kaarya");
    });

    it("allows active device with enabled module", async () => {
      mockBiometricService.getDeviceBySerialNumber.mockResolvedValue({
        id: "dev-1",
        status: "online",
        organizationId: "org-1",
        timezone: "Asia/Kolkata",
        attlogStamp: "0",
        operlogStamp: "0",
        organization: {
          modules: [{ enabled: true }],
        },
      });
      const handler = handlerFor(admsRouter, "GET", "/cdata");
      const req = {
        query: { SN: "SN-1" },
        headers: {},
        socket: {},
      } as unknown as Request;
      const res = makeRes();

      await handler(req, res as unknown as Response);

      expect(res.statusCode).toBe(200);
      expect(res.body).toContain("GET OPTION FROM: SN-1");
    });
  });

  describe("POST /cdata punch upload", () => {
    it("rejects disabled biometric module with 403 before saving punches", async () => {
      mockBiometricService.getDeviceBySerialNumber.mockResolvedValue({
        id: "dev-1",
        status: "online",
        organizationId: "org-1",
        timezone: "Asia/Kolkata",
        organization: {
          modules: [], // module disabled
        },
      });
      const handler = handlerFor(admsRouter, "POST", "/cdata");
      const req = {
        query: { SN: "SN-1", table: "ATTLOG" },
        body: "101\t2026-11-02 09:00:00\t0\t1\t0",
        headers: {},
        socket: {},
      } as unknown as Request;
      const res = makeRes();

      await handler(req, res as unknown as Response);

      expect(res.statusCode).toBe(403);
      expect(res.body).toContain("Biometric module is disabled");
      expect(mockBiometricService.recordRawPunches).not.toHaveBeenCalled();
    });

    it("rejects disabled device with 403 before saving punches", async () => {
      mockBiometricService.getDeviceBySerialNumber.mockResolvedValue({
        id: "dev-1",
        status: "disabled",
        organizationId: "org-1",
        timezone: "Asia/Kolkata",
        organization: {
          modules: [{ enabled: true }],
        },
      });
      const handler = handlerFor(admsRouter, "POST", "/cdata");
      const req = {
        query: { SN: "SN-1", table: "ATTLOG" },
        body: "101\t2026-11-02 09:00:00\t0\t1\t0",
        headers: {},
        socket: {},
      } as unknown as Request;
      const res = makeRes();

      await handler(req, res as unknown as Response);

      expect(res.statusCode).toBe(403);
      expect(res.body).toContain("is disabled in Kaarya");
      expect(mockBiometricService.recordRawPunches).not.toHaveBeenCalled();
    });

    it("accepts punches for active device and enabled module", async () => {
      mockBiometricService.getDeviceBySerialNumber.mockResolvedValue({
        id: "dev-1",
        status: "online",
        organizationId: "org-1",
        timezone: "Asia/Kolkata",
        organization: {
          modules: [{ enabled: true }],
        },
      });
      const handler = handlerFor(admsRouter, "POST", "/cdata");
      const req = {
        query: { SN: "SN-1", table: "ATTLOG" },
        body: "101\t2026-11-02 09:00:00\t0\t1\t0",
        headers: {},
        socket: {},
      } as unknown as Request;
      const res = makeRes();

      await handler(req, res as unknown as Response);

      expect(res.statusCode).toBe(200);
      expect(res.body).toBe("OK: 1\n");
      expect(mockBiometricService.recordRawPunches).toHaveBeenCalled();
    });

    it("sends a shared serial's upload to both organization registrations", async () => {
      const devices = [
        { id: "dev-1", organizationId: "org-1", timezone: "Asia/Kolkata" },
        { id: "dev-2", organizationId: "org-2", timezone: "Asia/Kolkata" },
      ];
      mockBiometricService.getDeviceBySerialNumber.mockResolvedValue({
        ...devices[0],
        status: "online",
        organization: { modules: [{ enabled: true }] },
      });
      mockBiometricService.getActiveDevicesBySerialNumber.mockResolvedValue(devices);
      const handler = handlerFor(admsRouter, "POST", "/cdata");
      const req = {
        query: { SN: "SN-1", table: "ATTLOG" },
        body: "101\t2026-11-02 09:00:00\t0\t1\t0",
        headers: {},
        socket: {},
      } as unknown as Request;
      const res = makeRes();

      await handler(req, res as unknown as Response);

      expect(res.statusCode).toBe(200);
      expect(mockBiometricService.recordRawPunches).toHaveBeenCalledWith(
        devices,
        expect.arrayContaining([expect.objectContaining({ deviceUserId: "101" })]),
        null,
      );
    });
  });

  describe("GET /getrequest command poll", () => {
    it("serves pending device commands for the serial number", async () => {
      mockBiometricService.getDeviceBySerialNumber.mockResolvedValue({
        id: "dev-1",
        organizationId: "org-1",
        status: "online",
        organization: {
          modules: [{ enabled: true }],
        },
      });
      mockBiometricService.takePendingDeviceCommands.mockResolvedValue(
        "C:7:DATA UPDATE USERINFO PIN=245FSP\tName=Anantha\tPri=0\n",
      );
      const handler = handlerFor(admsRouter, "GET", "/getrequest");
      const req = {
        query: { SN: "SN-1" },
        headers: {},
        socket: {},
      } as unknown as Request;
      const res = makeRes();

      await handler(req, res as unknown as Response);

      expect(res.body).toBe("C:7:DATA UPDATE USERINFO PIN=245FSP\tName=Anantha\tPri=0\n");
      expect(mockBiometricService.takePendingDeviceCommands).toHaveBeenCalledWith("SN-1");
      expect(mockBiometricService.recordDeviceHeartbeat).toHaveBeenCalled();
    });

    it("withholds queued commands when the biometric module is disabled", async () => {
      mockBiometricService.getDeviceBySerialNumber.mockResolvedValue({
        id: "dev-1",
        organizationId: "org-1",
        status: "online",
        organization: {
          modules: [],
        },
      });
      const handler = handlerFor(admsRouter, "GET", "/getrequest");
      const req = {
        query: { SN: "SN-1" },
        headers: {},
        socket: {},
      } as unknown as Request;
      const res = makeRes();

      await handler(req, res as unknown as Response);

      expect(res.body).toBe("OK\n");
      expect(mockBiometricService.takePendingDeviceCommands).not.toHaveBeenCalled();
      expect(mockBiometricService.recordDeviceHeartbeat).not.toHaveBeenCalled();
    });

    it("withholds queued commands when the device is disabled", async () => {
      mockBiometricService.getDeviceBySerialNumber.mockResolvedValue({
        id: "dev-1",
        organizationId: "org-1",
        status: "disabled",
        organization: {
          modules: [{ enabled: true }],
        },
      });
      const handler = handlerFor(admsRouter, "GET", "/getrequest");
      const req = {
        query: { SN: "SN-1" },
        headers: {},
        socket: {},
      } as unknown as Request;
      const res = makeRes();

      await handler(req, res as unknown as Response);

      expect(res.body).toBe("OK\n");
      expect(mockBiometricService.takePendingDeviceCommands).not.toHaveBeenCalled();
    });
  });
});
