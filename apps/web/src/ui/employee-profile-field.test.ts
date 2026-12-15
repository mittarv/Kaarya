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
  ProfileCompletionSummary,
  ProfilePanelHead,
  ReadOnlyProfileInput,
  showNonEmployeeOnboarding,
} from "./EmployeeProfileChrome.tsx";
import {
  DocumentLoadError,
  filterNamedDocuments,
  isAbortError,
  loadErrorMessage,
  namedDocumentsViewState,
} from "./DocumentLoadError.tsx";
import PhoneDialField from "./PhoneDialField.tsx";
import Select, { computeSelectScrollTop, shouldScrollSelectHighlight } from "./Select.tsx";
import FilePicker from "./FilePicker.tsx";
import FieldLabel from "./FieldLabel.tsx";
import FormModal from "./FormModal.tsx";
import { DocumentRemoveButton, DocumentViewButton } from "./EmployeeDocumentModal.tsx";
import {
  GENDER_LABELS,
  IDENTITY_DOCUMENT_OPTIONS,
  genderOptionsFor,
  maritalOptionsFor,
  splitIdentityDocumentType,
} from "../lib/profile-display.ts";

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
    assert.equal(heroHtml.includes("Complete your profile to finish onboarding"), false);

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

    const identityHeadHtml = renderToStaticMarkup(
      createElement(ProfilePanelHead, {
        activeSection: "identity",
        canEdit: true,
        editing: false,
        saving: false,
        onStartEdit: () => {},
        onCancel: () => {},
      }),
    );
    assert.match(identityHeadHtml, /<h2>Identity Details<\/h2>/);

    const customHeadHtml = renderToStaticMarkup(
      createElement(ProfilePanelHead, {
        activeSection: "custom",
        canEdit: false,
        editing: false,
        saving: false,
        onStartEdit: () => {},
        onCancel: () => {},
      }),
    );
    assert.match(customHeadHtml, /<h2>Custom fields<\/h2>/);

    const bankHeadHtml = renderToStaticMarkup(
      createElement(ProfilePanelHead, {
        activeSection: "bank",
        canEdit: true,
        editing: false,
        saving: false,
        onStartEdit: () => {},
        onCancel: () => {},
      }),
    );
    assert.match(bankHeadHtml, /<h2>Bank Details<\/h2>/);
    assert.match(bankHeadHtml, /profile-panel-btn-edit/);
  });

  it("marks ReadOnlyProfileInput non-focusable while preserving PROFILE_INPUT_CLASS and readOnly", () => {
    const html = renderToStaticMarkup(
      createElement(EmployeeProfileField, { label: "First Name", required: true }, [
        createElement(ReadOnlyProfileInput, {
          key: "firstName",
          label: "First Name",
          value: "Pavan",
        }),
      ]),
    );
    assert.match(html, new RegExp(`class="${PROFILE_INPUT_CLASS}"`));
    assert.match(html, /readOnly=""/);
    assert.match(html, /tabindex="-1"/);
    assert.match(html, /value="Pavan"/);
    assert.match(html, /aria-label="First Name"/);
  });

  it("renders reusable FilePicker as a single upload box and inline required FieldLabel", () => {
    const pickerHtml = renderToStaticMarkup(
      createElement(FilePicker, {
        id: "exit-resignation-letter",
        accept: ".pdf,.docx",
        file: null,
        onChange: () => {},
        label: "Choose file",
        hint: "Optional · PDF, DOCX, JPG, PNG · Max 10 MB",
      }),
    );
    assert.match(pickerHtml, /class="file-picker"/);
    assert.match(pickerHtml, /id="exit-resignation-letter"/);
    assert.match(pickerHtml, /class="file-picker-target"/);
    assert.match(pickerHtml, /Choose file/);
    assert.equal(pickerHtml.includes("myreim-upload-box"), false);
    assert.equal(pickerHtml.includes("myreim-choose-btn"), false);

    const labelHtml = renderToStaticMarkup(
      createElement(FieldLabel, { htmlFor: "exit-lwd", required: true }, "Notice start date"),
    );
    assert.match(labelHtml, /<label class="field-label" for="exit-lwd">/);
    assert.match(labelHtml, /Notice start date<span class="req" aria-hidden="true">\*<\/span>/);
  });

  it("keeps Related Documents UI visible in view mode while locking edits and Remove until Edit mode", () => {
    assert.deepEqual(
      namedDocumentsViewState({
        canEdit: true,
        editing: false,
        hasQuickDocuments: true,
      }),
      {
        showUploadControls: true,
        allowUpload: false,
        allowDelete: false,
        resolvedHint: "",
      },
    );
    assert.deepEqual(
      namedDocumentsViewState({
        canEdit: true,
        editing: true,
        hasQuickDocuments: true,
      }),
      {
        showUploadControls: true,
        allowUpload: true,
        allowDelete: true,
        resolvedHint: "",
      },
    );
    assert.deepEqual(
      namedDocumentsViewState({
        canEdit: false,
        editing: true,
        hasQuickDocuments: false,
      }),
      {
        showUploadControls: false,
        allowUpload: false,
        allowDelete: false,
        resolvedHint: "Add a document name and upload the file.",
      },
    );

    const disabledPickerHtml = renderToStaticMarkup(
      createElement(FilePicker, {
        accept: ".pdf",
        file: null,
        onChange: () => {},
        label: "Upload Document",
        disabled: true,
      }),
    );
    assert.match(disabledPickerHtml, /file-picker is-disabled/);
    assert.match(disabledPickerHtml, /disabled=""/);
    assert.match(disabledPickerHtml, /tabindex="-1"/);

    const dialHtml = renderToStaticMarkup(
      createElement(PhoneDialField, {
        value: "+971 50-123+4567",
        onChange: () => {},
        "aria-label": "Phone",
      }),
    );
    assert.match(dialHtml, />\+971</);
    assert.match(dialHtml, /value="501234567"/);
    assert.match(dialHtml, /inputMode="numeric"|inputmode="numeric"/);
    assert.match(dialHtml, /pattern="\[0-9\]\*"/);

    const completedHeroHtml = renderToStaticMarkup(
      createElement(EmployeeProfileHero, {
        firstName: "AAARAV",
        lastName: "Mehta",
        email: "aarav@example.com",
        displayName: "AAARAV Mehta",
        jobTitle: "Senior Software Engineer",
        employeeNumber: "DEMO-CLONE-012",
        departmentName: "Engineering",
        workLocation: "Bengaluru Office",
        employmentType: "Full-time",
        reportsToName: "Nandita PeopleOps",
        completionSections: [
          { label: "Job Details", complete: true },
          { label: "Personal Details", complete: true },
          { label: "Identity Details", complete: true },
          { label: "Bank & Statutory", complete: true },
        ],
        completedSectionCount: 4,
        remainingCount: 0,
        completionPercent: 100,
      }),
    );
    assert.match(completedHeroHtml, />Completed</);
    assert.match(completedHeroHtml, /<strong>All 4<\/strong> sections completed/);
    assert.equal(completedHeroHtml.includes("All profile sections complete"), false);
    assert.match(
      completedHeroHtml,
      /title="DEMO-CLONE-012"><span class="preview-bar-val-text">DEMO-CLONE-012<\/span>/,
    );
    assert.match(
      completedHeroHtml,
      /title="Engineering"><span class="preview-bar-val-text">Engineering<\/span>/,
    );
    assert.match(
      completedHeroHtml,
      /title="Bengaluru Office"><span class="preview-bar-val-text">Bengaluru Office<\/span>/,
    );
    assert.match(
      completedHeroHtml,
      /title="Full-time"><span class="preview-bar-val-text">Full-time<\/span>/,
    );
    assert.match(
      completedHeroHtml,
      /title="Nandita PeopleOps"><span class="preview-bar-val-text">Nandita PeopleOps<\/span>/,
    );

    for (const [count, expectedPercent, expectedBadge] of [
      [1, "25%", "• 3 left"],
      [2, "50%", "• 2 left"],
      [3, "75%", "• 1 left"],
    ] as const) {
      const partialHtml = renderToStaticMarkup(
        createElement(ProfileCompletionSummary, {
          sections: [
            { label: "Job Details", complete: count >= 1 },
            { label: "Personal Details", complete: count >= 2 },
            { label: "Identity Details", complete: count >= 3 },
            { label: "Bank & Statutory", complete: false },
          ],
        }),
      );
      assert.match(partialHtml, new RegExp(`>${expectedPercent}<`));
      assert.match(partialHtml, new RegExp(`>${expectedBadge}<`));
      assert.match(partialHtml, new RegExp(`<strong>${count}</strong> of 4 sections completed`));
      assert.equal(partialHtml.match(/progress-step-pill is-filled/g)?.length ?? 0, count);
    }
    assert.equal(
      IDENTITY_DOCUMENT_OPTIONS.some((option) => option.value === "aadhaar"),
      false,
    );
    assert.deepEqual(splitIdentityDocumentType("aadhaar"), {
      identityDocumentType: "other",
      identityDocumentOtherType: "Aadhaar",
    });
  });

  it("never auto-scrolls Select menus on pointer hover while keeping keyboard scrolling accurate", () => {
    assert.equal(shouldScrollSelectHighlight("pointer"), false);
    assert.equal(shouldScrollSelectHighlight("keyboard"), true);
    assert.equal(shouldScrollSelectHighlight("reset"), true);

    assert.equal(computeSelectScrollTop(40, 200, 100, 41), 40);
    assert.equal(computeSelectScrollTop(80, 200, 40, 41), 40);
    assert.equal(computeSelectScrollTop(40, 200, 220, 41), 61);
  });

  it("renders status badge tones, acknowledge action, and field change highlights", () => {
    const pendingFieldHtml = renderToStaticMarkup(
      createElement(
        EmployeeProfileField,
        { label: "Bank Name", changeStatus: "pending" },
        createElement("input", { className: PROFILE_INPUT_CLASS, defaultValue: "Axis" }),
      ),
    );
    assert.match(pendingFieldHtml, /employee-profile-field is-change-pending/);

    const rejectedFieldHtml = renderToStaticMarkup(
      createElement(
        EmployeeProfileField,
        { label: "Document Number", changeStatus: "rejected" },
        createElement("input", { className: PROFILE_INPUT_CLASS, defaultValue: "ABC123" }),
      ),
    );
    assert.match(rejectedFieldHtml, /employee-profile-field is-change-rejected/);

    const approvedHeadHtml = renderToStaticMarkup(
      createElement(ProfilePanelHead, {
        activeSection: "personal",
        canEdit: true,
        editing: false,
        saving: false,
        pendingBadges: [
          {
            id: "req-1",
            key: "personal:approved:req-1",
            label: "Changes Approved",
            tone: "active",
          },
        ],
        onStartEdit: () => {},
        onCancel: () => {},
      }),
    );
    assert.match(approvedHeadHtml, /employee-status-badge is-active/);
    assert.match(approvedHeadHtml, /Changes Approved/);

    const rejectedHeadHtml = renderToStaticMarkup(
      createElement(ProfilePanelHead, {
        activeSection: "identity",
        canEdit: true,
        editing: false,
        saving: false,
        pendingBadges: [
          {
            id: "req-2",
            key: "identity:rejected:req-2",
            label: "Changes Rejected",
            tone: "rejected",
          },
        ],
        onStartEdit: () => {},
        onCancel: () => {},
      }),
    );
    assert.match(rejectedHeadHtml, /employee-status-badge is-rejected/);
    assert.match(rejectedHeadHtml, /Changes Rejected/);
    assert.equal(rejectedHeadHtml.includes("Acknowledge"), false);

    const editingPendingHeadHtml = renderToStaticMarkup(
      createElement(ProfilePanelHead, {
        activeSection: "bank",
        canEdit: true,
        editing: true,
        saving: false,
        pendingBadges: [
          {
            id: "doc-pending-bank",
            key: "bank:pending:documents",
            status: "pending",
            label: "Awaiting Admin Approval",
            tone: "progress",
          },
          {
            id: "req-1",
            key: "bank:approved:req-1",
            status: "approved",
            label: "Changes Approved",
            tone: "active",
          },
          {
            id: "req-2",
            key: "bank:rejected:req-2",
            status: "rejected",
            label: "Changes Rejected",
            tone: "rejected",
          },
        ],
        onStartEdit: () => {},
        onCancel: () => {},
      }),
    );
    assert.equal(editingPendingHeadHtml.includes("Awaiting Admin Approval"), false);
    assert.equal(editingPendingHeadHtml.includes("Changes Rejected"), false);
    assert.equal(editingPendingHeadHtml.includes("Changes Approved"), false);
  });

  it("wraps FormModal fields inside a scrollable container above footer actions", () => {
    const html = renderToStaticMarkup(
      createElement(
        FormModal,
        {
          open: true,
          className: "record-leave-modal",
          title: "Record leave",
          onClose: () => {},
          onSubmit: () => {},
        },
        createElement("input", { type: "text", name: "sample" }),
      ),
    );
    assert.match(html, /<div class="policy-form-scroll"><fieldset class="policy-form-fields">/);
  });

  it("renders the shared DocumentViewButton using project-standard doc-table-btn is-view markup", () => {
    const html = renderToStaticMarkup(
      createElement(DocumentViewButton, {
        onClick: () => {},
        ariaLabel: "View PAN",
      }),
    );
    assert.match(html, /class="doc-table-btn is-view"/);
    assert.match(html, /aria-label="View PAN"/);
    assert.match(html, />View<\/span>/);

    const removeHtml = renderToStaticMarkup(
      createElement(DocumentRemoveButton, {
        onClick: () => {},
        ariaLabel: "Remove PAN",
      }),
    );
    assert.match(removeHtml, /class="doc-table-btn is-delete"/);
    assert.match(removeHtml, /aria-label="Remove PAN"/);
    assert.match(removeHtml, />Remove<\/span>/);
  });
});
