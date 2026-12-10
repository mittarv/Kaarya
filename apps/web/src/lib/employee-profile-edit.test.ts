import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  cancelSectionEdit,
  keepDraftOnFailure,
  resolveSectionChange,
  sectionIsDirty,
} from "./employee-profile-edit.ts";

const jobKeys = ["firstName", "employeeNumber"];
const personalKeys = ["preferredName"];

describe("employee profile edit state", () => {
  it("edits one section and restores only that section on cancel", () => {
    const snapshot = { firstName: "Ada", employeeNumber: "1", preferredName: "A" };
    const form = { ...snapshot, firstName: "August", preferredName: "A" };
    assert.equal(sectionIsDirty(jobKeys, form, snapshot), true);
    assert.equal(sectionIsDirty(personalKeys, form, snapshot), false);

    const cancelled = cancelSectionEdit(jobKeys, form, snapshot);
    assert.equal(cancelled.editing, false);
    assert.equal(cancelled.form.firstName, "Ada");
    assert.equal(cancelled.form.preferredName, "A");
    assert.equal(cancelled.form.employeeNumber, "1");
  });

  it("blocks a section change until the unsaved edit is discarded", () => {
    const blocked = resolveSectionChange({
      dirty: true,
      discard: false,
      currentSection: "job",
      nextSection: "personal",
    });
    assert.equal(blocked.blocked, true);
    assert.equal(blocked.section, "job");
    assert.equal(blocked.editing, true);

    const discarded = resolveSectionChange({
      dirty: true,
      discard: true,
      currentSection: "job",
      nextSection: "personal",
    });
    assert.equal(discarded.blocked, false);
    assert.equal(discarded.section, "personal");
    assert.equal(discarded.editing, false);
  });

  it("keeps the draft when a save fails", () => {
    const draft = { firstName: "August", employeeNumber: "1" };
    assert.equal(keepDraftOnFailure(draft), draft);
    assert.equal(keepDraftOnFailure(draft).firstName, "August");
  });
});
