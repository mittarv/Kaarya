import { beforeEach, expect, it, vi } from "vitest";

const { notifySafely, findPayslips, loadMember } = vi.hoisted(() => ({
  notifySafely: vi.fn(),
  findPayslips: vi.fn(),
  loadMember: vi.fn(),
}));

vi.mock("../../../lib/prisma.js", () => ({
  prisma: { payslip: { findMany: findPayslips }, membership: { findFirst: vi.fn() } },
}));
vi.mock("../../../lib/notification-recipients.js", () => ({
  loadMemberRecipient: loadMember,
  resolvePermissionHolders: vi.fn(),
}));
vi.mock("../notification.service.js", () => ({
  notifyAfter: vi.fn((_type, work) => work()),
  notifySafely,
}));

import { notifyPayslipsPublished } from "./payroll.js";

const hotel = {
  componentId: "b:2",
  section: "reimbursement",
  label: "Reimbursement (Hotel (2 nights))",
  calculated: 1650,
  amount: 1500 as number | null,
  reason: "Room service not covered",
};
const plain = "You can view the breakdown and download it as a PDF.";

const publish = async (lineChanges: unknown) => {
  findPayslips.mockResolvedValue([{ id: "p1", currency: "INR", lineChanges }]);
  await notifyPayslipsPublished(
    { id: "r1", entityId: "o1", label: "December 2026" },
    [{ id: "p1", membershipId: "m1" }],
    { membershipId: "admin", name: "Admin" },
  );
  return notifySafely.mock.calls[0]![0].content();
};

beforeEach(() => {
  vi.clearAllMocks();
  loadMember.mockResolvedValue({ membershipId: "m1", reason: "employee" });
});

it("tells the employee in Kaarya what was paid and why, and keeps it out of the email", async () => {
  const content = await publish([hotel]);
  expect(content.title).toBe("Your payslip for December 2026 is ready");
  expect(content.body).toBe(
    "Hotel (2 nights): ₹1,500.00 paid of ₹1,650.00 claimed. Reason: Room service not covered",
  );
  expect(content.emailBody).toBe(plain);
});

it("says nothing about claims left out or salary lines changed", async () => {
  const content = await publish([
    { ...hotel, amount: null },
    { ...hotel, section: "earning", label: "Bonus" },
  ]);
  expect(content.body).toBe(plain);
  expect(content.emailBody).toBe(plain);
});
