import assert from "node:assert/strict";
import { test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ExitPipeline from "../ui/ExitPipeline";
import type { ExitCase } from "./types";
import { exitStageState } from "./exit-pipeline";

test("recognizes older notice statuses even if the stored notice flag is false", () => {
  for (const status of ["notice_period", "NOTICE_PERIOD"]) {
    assert.equal(exitStageState({ status, noticeApplicable: false }, "notice"), "In Progress");
    assert.equal(exitStageState({ status, noticeApplicable: false }, "acknowledged"), "Completed");
  }
});

test("Closed is upcoming during Settlement and completed after normal closure", () => {
  assert.equal(
    exitStageState({ status: "settlement", noticeApplicable: true }, "closed"),
    "Upcoming",
  );
  assert.equal(exitStageState({ status: "closed", noticeApplicable: true }, "closed"), "Completed");
});

test("bypass displays completed and skipped stages separately", () => {
  const exitCase = {
    status: "closed",
    noticeApplicable: true,
    bypassedStages: ["clearance", "settlement"],
  } as const;
  const data = { ...exitCase, bypassedStages: [...exitCase.bypassedStages] };
  assert.equal(exitStageState(data, "notice"), "Completed");
  assert.equal(exitStageState(data, "clearance"), "Skipped");
  assert.equal(exitStageState(data, "settlement"), "Skipped");
  assert.equal(exitStageState(data, "closed"), "Completed");
  assert.equal(exitStageState({ ...data, noticeApplicable: false }, "notice"), "Not Applicable");
});

test("the pipeline enables review of skipped earlier notice and disables future stages", () => {
  const exitCase: ExitCase = {
    id: "exit",
    organizationId: "org",
    membershipId: "employee",
    exitType: "voluntary",
    status: "clearance",
    noticeApplicable: true,
    noticeDays: 30,
    bypassedStages: ["notice"],
    lastWorkingDay: null,
    initiatedByMembershipId: null,
    createdAt: "",
    updatedAt: "",
  };

  const render = (status: ExitCase["status"]) =>
    renderToStaticMarkup(
      createElement(ExitPipeline, {
        exitCase: { ...exitCase, status },
        onSelectStage: () => {},
      }),
    );
  const findButton = (markup: string, label: string) => {
    const button = markup
      .match(/<button\b[^>]*>.*?<\/button>/g)
      ?.find((tile) => tile.includes(label));
    assert.ok(button, `Missing ${label} stage button`);
    return button;
  };

  const clearance = render("clearance");
  const notice = findButton(clearance, "Notice Period");
  assert.match(notice, />Skipped</);
  assert.doesNotMatch(notice, /\bdisabled=/);
  assert.match(findButton(clearance, "Settlement"), /\bdisabled=/);
  assert.match(findButton(render("acknowledged"), "Notice Period"), /\bdisabled=/);
});
