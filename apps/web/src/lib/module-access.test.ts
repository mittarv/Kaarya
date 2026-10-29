import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  accessModuleEnabled,
  attendanceModuleEnabled,
  employeesModuleEnabled,
  isModuleEnabled,
  knowledgeModuleEnabled,
  leaveModuleEnabled,
  payrollModuleEnabled,
  rewardsModuleEnabled,
} from "./module-access";

describe("module access helpers", () => {
  it("evaluates module presence and enabled status correctly", () => {
    assert.equal(isModuleEnabled(undefined, "rewards"), false);
    assert.equal(isModuleEnabled([], "rewards"), false);
    assert.equal(isModuleEnabled([{ id: "payroll" }], "rewards"), false);

    // Enabled implicitly (no enabled property, defaults to active)
    assert.equal(isModuleEnabled([{ id: "rewards" }], "rewards"), true);

    // Enabled explicitly true
    assert.equal(isModuleEnabled([{ id: "rewards", enabled: true }], "rewards"), true);

    // Explicitly disabled
    assert.equal(isModuleEnabled([{ id: "rewards", enabled: false }], "rewards"), false);
  });

  it("checks specific module gates", () => {
    const modules = [
      { id: "rewards", enabled: true },
      { id: "attendance", enabled: false },
      { id: "leave", enabled: true },
      { id: "payroll", enabled: true },
      { id: "access", enabled: false },
      { id: "knowledge", enabled: true },
      { id: "employees", enabled: true },
    ];

    assert.equal(rewardsModuleEnabled(modules), true);
    assert.equal(attendanceModuleEnabled(modules), true);
    assert.equal(leaveModuleEnabled(modules), true);
    assert.equal(payrollModuleEnabled(modules), true);
    assert.equal(accessModuleEnabled(modules), false);
    assert.equal(knowledgeModuleEnabled(modules), true);
    assert.equal(employeesModuleEnabled(modules), true);
  });

  it("checks unified time_leave gate for attendance and leave", () => {
    const active = [{ id: "time_leave", enabled: true }];
    assert.equal(attendanceModuleEnabled(active), true);
    assert.equal(leaveModuleEnabled(active), true);
    assert.equal(isModuleEnabled(active, "time_leave"), true);

    const inactive = [{ id: "time_leave", enabled: false }];
    assert.equal(attendanceModuleEnabled(inactive), false);
    assert.equal(leaveModuleEnabled(inactive), false);
    assert.equal(isModuleEnabled(inactive, "time_leave"), false);
  });
});
