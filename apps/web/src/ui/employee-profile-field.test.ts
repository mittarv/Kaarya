import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter } from "react-router-dom";
import { describe, it } from "node:test";
import {
  PROFILE_INPUT_CLASS,
  adminEmployeeNavGroups,
  profileNavGroups,
  revealAccessibleName,
  SENSITIVE_INSET_CLASS,
  SENSITIVE_INSET_WRAP_CLASS,
} from "../lib/employee-profile-sections.ts";
import {
  EmployeeProfileField,
  EmployeeProfileHero,
  EmployeeProfileNav,
  NonEmployeeOnboardingCard,
  ProfilePanelHead,
  showNonEmployeeOnboarding,
} from "./EmployeeProfileChrome.tsx";
import {
  DocumentLoadError,
  filterNamedDocuments,
  isAbortError,
  loadErrorMessage,
} from "./DocumentLoadError.tsx";
import PhoneDialField from "./PhoneDialField.tsx";
import Select from "./Select.tsx";
import { GENDER_LABELS, genderOptionsFor, maritalOptionsFor } from "../lib/profile-display.ts";

describe("employee profile field markup", () => {
  it("renders a label above a bordered read-only input and no field edit link", () => {
    const html = renderToStaticMarkup(
      createElement(
        EmployeeProfileField,
        { label: "Employee ID" },
        createElement("input", {
          className: PROFILE_INPUT_CLASS,
          readOnly: true,
          defaultValue: "220TAE",
          "aria-label": "Employee ID",
        }),
      ),
    );

    const labelAt = html.indexOf("Employee ID");
    const inputAt = html.indexOf("<input");
    assert.ok(labelAt >= 0 && inputAt > labelAt);
    assert.match(html, new RegExp(`class="${PROFILE_INPUT_CLASS}"`));
    assert.match(html, /readOnly=""/);
    assert.equal(html.includes(">Edit<"), false);
    assert.equal(html.includes("employee-read-cell"), false);
  });

  it("puts the reveal control inside the field without a separate bordered button", () => {
    const html = renderToStaticMarkup(
      createElement(
        EmployeeProfileField,
        { label: "Phone" },
        createElement(
          "span",
          { className: `${SENSITIVE_INSET_WRAP_CLASS} has-reveal` },
          createElement("input", {
            className: PROFILE_INPUT_CLASS,
            readOnly: true,
            defaultValue: "98••••6000",
            "aria-label": "Phone",
          }),
          createElement("button", {
            type: "button",
            className: SENSITIVE_INSET_CLASS,
            "aria-label": revealAccessibleName("Phone", false),
          }),
        ),
      ),
    );

    const fieldAt = html.indexOf("employee-profile-field");
    const wrapAt = html.indexOf(SENSITIVE_INSET_WRAP_CLASS);
    const buttonAt = html.indexOf(SENSITIVE_INSET_CLASS);
    assert.ok(fieldAt >= 0 && wrapAt > fieldAt && buttonAt > wrapAt);
    assert.match(html, /aria-label="Reveal Phone"/);
    assert.equal(html.includes("sensitive-field-wrap"), false);
    assert.equal(html.includes("sensitive-field-compact"), false);
    assert.equal(html.includes('class="btn'), false);
  });

  it("marks the selected profile section in the left navigation", () => {
    const html = renderToStaticMarkup(
      createElement(EmployeeProfileNav, {
        groups: profileNavGroups({ pending: false, hasCustomFields: false }),
        activeId: "identity",
      }),
    );

    assert.equal(html.includes("Information"), false);
    assert.equal(html.includes("Additional"), false);
    assert.match(html, /Job Details/);
    assert.match(html, /Identity Details/);
    assert.match(html, /Bank and social security details/);
    assert.match(html, /Other Documents/);
    assert.equal(html.includes("Statutory Details"), false);
    assert.match(html, /aria-current="true"/);
    assert.match(html, /class="is-active"/);
    const activeAt = html.indexOf('class="is-active"');
    assert.ok(html.slice(activeAt, activeAt + 120).includes("Identity Details"));
    assert.equal(html.includes("settings-fold"), false);
  });
});

describe("gender option compatibility", () => {
  it("shows only the three Figma options for new or standard selections", () => {
    assert.deepEqual(genderOptionsFor("", ""), [
      { value: "female", label: "Female" },
      { value: "male", label: "Male" },
      { value: "other", label: "Other" },
    ]);
    assert.deepEqual(genderOptionsFor("female", "female", true), [
      { value: "", label: "Select" },
      { value: "female", label: "Female" },
      { value: "male", label: "Male" },
      { value: "other", label: "Other" },
    ]);
  });

  it("preserves legacy non_binary and unspecified options only when stored on the profile", () => {
    assert.deepEqual(genderOptionsFor("non_binary", "non_binary"), [
      { value: "female", label: "Female" },
      { value: "male", label: "Male" },
      { value: "other", label: "Other" },
      { value: "non_binary", label: "Non-binary" },
    ]);
    assert.deepEqual(genderOptionsFor("female", "unspecified"), [
      { value: "female", label: "Female" },
      { value: "male", label: "Male" },
      { value: "other", label: "Other" },
      { value: "unspecified", label: "Prefer not to say" },
    ]);
    assert.equal(GENDER_LABELS.non_binary, "Non-binary");
    assert.equal(GENDER_LABELS.unspecified, "Prefer not to say");
    assert.equal(GENDER_LABELS.other, "Other");
  });

  it("renders the matching selected label in Select for Figma and legacy gender values", () => {
    const renderGenderSelect = (value: string, persisted: string) =>
      renderToStaticMarkup(
        createElement(Select, {
          value,
          onChange: () => {},
          options: genderOptionsFor(value, persisted),
          "aria-label": "Gender",
        }),
      );

    assert.match(renderGenderSelect("female", "female"), />Female</);
    assert.match(renderGenderSelect("male", "male"), />Male</);
    assert.match(renderGenderSelect("other", "other"), />Other</);
    assert.match(renderGenderSelect("non_binary", "non_binary"), />Non-binary</);
    assert.match(renderGenderSelect("unspecified", "unspecified"), />Prefer not to say</);
  });
});

describe("marital status option compatibility", () => {
  it("shows Single and Married for standard selections while preserving stored other values", () => {
    assert.deepEqual(maritalOptionsFor("", ""), [
      { value: "single", label: "Single" },
      { value: "married", label: "Married" },
    ]);
    assert.deepEqual(maritalOptionsFor("other", "other"), [
      { value: "single", label: "Single" },
      { value: "married", label: "Married" },
      { value: "other", label: "Other" },
    ]);
    assert.deepEqual(maritalOptionsFor("married", "other"), [
      { value: "single", label: "Single" },
      { value: "married", label: "Married" },
      { value: "other", label: "Other" },
    ]);

    const html = renderToStaticMarkup(
      createElement(Select, {
        value: "other",
        onChange: () => {},
        options: maritalOptionsFor("other", "other"),
        "aria-label": "Marital Status",
      }),
    );
    assert.match(html, />Other</);
  });
});

describe("non-employee admin onboarding action", () => {
  it("shows onboarding card only when isEmployed is false and canManageOnboarding is true", () => {
    assert.equal(showNonEmployeeOnboarding({ isEmployed: false, canManageOnboarding: true }), true);
    assert.equal(
      showNonEmployeeOnboarding({ isEmployed: false, canManageOnboarding: false }),
      false,
    );
    assert.equal(showNonEmployeeOnboarding({ isEmployed: true, canManageOnboarding: true }), false);
    assert.equal(showNonEmployeeOnboarding({}), false);

    const html = renderToStaticMarkup(
      createElement(
        MemoryRouter,
        null,
        createElement(NonEmployeeOnboardingCard, {
          to: "/org/acme/people?roster=onboarding",
        }),
      ),
    );
    assert.match(html, /Onboarding/);
    assert.match(html, /href="\/org\/acme\/people\?roster=onboarding"/);
    assert.match(html, /Invite people into the entity/);
  });
});

describe("document load error handling and cached profile sections", () => {
  it("distinguishes AbortError from real load errors and renders inline retry UI", () => {
    const aborted = new DOMException("Aborted", "AbortError");
    assert.equal(isAbortError(aborted), true);
    assert.equal(isAbortError(new Error("Something went wrong. Please try again.")), false);
    assert.equal(
      loadErrorMessage(new Error("Could not load identity documents."), "Fallback"),
      "Could not load identity documents.",
    );
    assert.equal(loadErrorMessage(null, "Fallback"), "Fallback");

    const html = renderToStaticMarkup(
      createElement(DocumentLoadError, {
        message: "Could not load identity documents.",
        onRetry: () => {},
      }),
    );
    assert.match(html, /role="alert"/);
    assert.match(html, /Could not load identity documents\./);
    assert.match(html, /Retry/);
  });

  it("filters bank & statutory documents vs default other documents without cross-section leakage", () => {
    const docs = [
      { id: "doc-1", documentType: "bank_statutory" },
      { id: "doc-2", documentType: "tax_form" },
      { id: "doc-3", documentType: "identity_document" },
      { id: "doc-4", documentType: "other" },
    ];
    assert.deepEqual(
      filterNamedDocuments(docs, ["bank_statutory", "tax_form"]).map((row) => row.id),
      ["doc-1", "doc-2"],
    );
    assert.deepEqual(
      filterNamedDocuments(docs).map((row) => row.id),
      ["doc-4"],
    );
  });

  it("does not show the 98765 43210 placeholder in PhoneDialField by default", () => {
    const html = renderToStaticMarkup(
      createElement(PhoneDialField, {
        value: "",
        onChange: () => {},
        "aria-label": "Phone",
      }),
    );
    assert.equal(html.includes("98765 43210"), false);
  });

  it("renders the unified Figma hero, 5 admin tabs, and Edit action on Job Details", () => {
    const heroHtml = renderToStaticMarkup(
      createElement(EmployeeProfileHero, {
        firstName: "Pavan",
        lastName: "Daravath",
        email: "pavan@example.com",
        displayName: "Pavan Daravath",
        jobTitle: "Software Engineer",
        employmentStatus: "active",
        employeeNumber: "23",
        departmentName: "SOFTWARE",
        workLocation: null,
        employmentType: "Intern",
        reportsToName: null,
        completionSections: [
          { label: "Job Details", complete: true },
          { label: "Personal Details", complete: false },
        ],
        completedSectionCount: 1,
        remainingCount: 1,
        completionPercent: 50,
      }),
    );
    assert.match(heroHtml, /Pavan Daravath/);
    assert.match(heroHtml, /employee-preview-bar/);
    assert.match(heroHtml, /50%/);

    const navHtml = renderToStaticMarkup(
      createElement(EmployeeProfileNav, {
        groups: adminEmployeeNavGroups(false),
        activeId: "job",
        variant: "horizontal",
      }),
    );
    assert.match(navHtml, /Job Details/);
    assert.match(navHtml, /Personal Details/);
    assert.match(navHtml, /Identity Details/);
    assert.match(navHtml, /Bank &amp; Statutory/);
    assert.match(navHtml, /Payslips/);
    assert.equal(navHtml.includes("Other Documents"), false);
    assert.equal(navHtml.includes("Custom fields"), false);

    const headHtml = renderToStaticMarkup(
      createElement(ProfilePanelHead, {
        activeSection: "job",
        canEdit: true,
        editing: false,
        saving: false,
        onStartEdit: () => {},
        onCancel: () => {},
      }),
    );
    assert.match(headHtml, /profile-panel-btn-edit/);
    assert.match(headHtml, />Edit</);

    const employeeJobHeadHtml = renderToStaticMarkup(
      createElement(ProfilePanelHead, {
        activeSection: "job",
        canEdit: false,
        editing: false,
        saving: false,
        onStartEdit: () => {},
        onCancel: () => {},
      }),
    );
    assert.match(employeeJobHeadHtml, /<h2>Job Details<\/h2>/);
    assert.equal(employeeJobHeadHtml.includes("profile-panel-btn-edit"), false);

    const personalHeadHtml = renderToStaticMarkup(
      createElement(ProfilePanelHead, {
        activeSection: "personal",
        canEdit: true,
        editing: false,
        saving: false,
        onStartEdit: () => {},
        onCancel: () => {},
      }),
    );
    assert.match(personalHeadHtml, /<h2>Personal Details<\/h2>/);
    assert.match(personalHeadHtml, /profile-panel-btn-edit/);
  });
});
