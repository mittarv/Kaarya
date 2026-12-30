import { formatShiftTime } from "../lib/shift-time";
import type { Dispatch, ReactNode, SetStateAction } from "react";
import { Lock } from "lucide-react";
import { formatDmy } from "../lib/dates";
import { dialCodeForCountry, findCountryOption, isDialCodeOnlyPhone } from "../lib/country-options";
import { useCountryCatalog } from "../lib/useCountryCatalog";
import {
  BANK_ACCOUNT_TYPE_OPTIONS,
  IDENTITY_DOCUMENT_OPTIONS,
  identityExpiryRule,
  maritalOptionsFor,
  VERIFICATION_STATUS_OPTIONS,
} from "../lib/profile-display";
import {
  PROFILE_INPUT_CLASS,
  customFieldFormKey,
  customFieldMaskedKey,
  isInactiveChoice,
  type ProfileSectionId,
} from "../lib/employee-profile-sections";
import type {
  CustomFieldSection,
  FieldSensitivityPolicy,
  PeopleOptions,
  PersonRecord,
} from "../lib/types";
import CountrySelect from "./CountrySelect";
import { EmployeeProfileField, ReadOnlyProfileInput } from "./EmployeeProfileChrome";
import PhoneDialField from "./PhoneDialField";
import Select, { genderOptionsFor } from "./Select";
import SensitiveField, { fieldIsMasked } from "./SensitiveField";

const WORK_TYPE_OPTIONS = [
  { value: "", label: "Select work type" },
  { value: "onsite", label: "Onsite" },
  { value: "offsite", label: "Offsite" },
];

const STATUS_OPTIONS = [
  { value: "active", label: "Active" },
  { value: "on_leave", label: "On leave" },
];

export type ProfileEditor = {
  editing: boolean;
  pending: boolean;
  canAssignLegalEntity: boolean;
  joiningDateRequired: boolean;
  isAdmin: boolean;
  /** The employee looking at their own profile: Level/Grade is not shown to them. */
  selfView?: boolean;
  person: PersonRecord;
  form: Record<string, string>;
  snapshot: Record<string, string>;
  options: PeopleOptions | null;
  masked?: string[];
  canReveal: boolean;
  revealEpoch: number;
  sameAsResidential: boolean;
  policies: FieldSensitivityPolicy[];
  revealPath?: string;
  readOnlyKeys?: string[];
  /** Employee editing their own profile: custom fields marked HR-only stay read-only. */
  selfService?: boolean;
  onSameAsResidential: (next: boolean) => void;
  set: (key: string, value: string) => void;
  setForm: Dispatch<SetStateAction<Record<string, string>>>;
  revealSensitive: (formKey: string, maskedKey: string, next: string) => void;
  markRevealed: (maskedKey: string) => void;
  hideSensitive: (formKey: string, maskedKey: string) => void;
  highlightedFieldStatus?: (formKey: string) => "pending" | "approved" | "rejected" | null;
};

const highlightFor = (editor: ProfileEditor, formKey: string) =>
  editor.highlightedFieldStatus?.(formKey) ?? null;

const dateInputValue = (value: string | null | undefined) => {
  if (!value || value.includes("*")) return value?.includes("*") ? value : "";
  return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : value;
};

const readText = (value: string, kind?: "date") => {
  if (!value.trim()) return "—";
  if (value.includes("*")) return value;
  if (kind === "date") return formatDmy(value) || value;
  return value;
};

const optionLabel = (options: Array<{ value: string; label: string }>, value: string) => {
  if (!value) return "—";
  return options.find((row) => row.value === value)?.label || value;
};

function ProfileText({
  editor,
  label,
  formKey,
  required = false,
  readOnly = false,
  lockedIcon = false,
  kind = "text",
  maskedKey,
  minLength,
}: {
  editor: ProfileEditor;
  label: string;
  formKey: string;
  required?: boolean;
  readOnly?: boolean;
  lockedIcon?: boolean;
  kind?: "text" | "email" | "date" | "number";
  maskedKey?: string;
  minLength?: number;
}) {
  const value = editor.form[formKey] ?? "";
  const locked = readOnly || Boolean(editor.readOnlyKeys?.includes(formKey));
  const changeStatus = highlightFor(editor, formKey);
  if (maskedKey) {
    return (
      <EmployeeProfileField label={label} required={required} changeStatus={changeStatus}>
        <SensitiveField
          key={`${maskedKey}-${editor.revealEpoch}`}
          inset
          fieldKey={maskedKey}
          label={label}
          value={value}
          masked={fieldIsMasked(editor.masked, maskedKey)}
          userId={editor.person.id}
          canReveal={editor.canReveal}
          revealPath={editor.revealPath}
          disabled={!editor.editing || locked}
          onRevealed={(next) =>
            editor.revealSensitive(
              formKey,
              maskedKey,
              kind === "date" ? dateInputValue(next) || next : next,
            )
          }
          onHidden={() => editor.hideSensitive(formKey, maskedKey)}
        >
          {(current, fieldEditable) => (
            <input
              className={PROFILE_INPUT_CLASS}
              type={fieldEditable && kind !== "text" ? kind : "text"}
              value={
                fieldEditable ? current : readText(current, kind === "date" ? "date" : undefined)
              }
              readOnly={!fieldEditable}
              tabIndex={fieldEditable ? undefined : -1}
              minLength={fieldEditable ? minLength : undefined}
              required={required && fieldEditable}
              aria-label={label}
              onChange={(event) => editor.set(formKey, event.target.value)}
            />
          )}
        </SensitiveField>
      </EmployeeProfileField>
    );
  }

  const editable = editor.editing && !locked;
  const inputElement = (
    <input
      className={PROFILE_INPUT_CLASS}
      type={editable && kind !== "text" ? kind : "text"}
      value={editable ? value : readText(value, kind === "date" ? "date" : undefined)}
      readOnly={!editable}
      required={required && editable}
      minLength={editable ? minLength : undefined}
      aria-label={label}
      onChange={(event) => editor.set(formKey, event.target.value)}
    />
  );
  return (
    <EmployeeProfileField label={label} required={required} changeStatus={changeStatus}>
      {lockedIcon ? (
        <span className="employee-profile-lock-wrap">
          {inputElement}
          <Lock size={14} className="employee-profile-lock-icon" aria-hidden />
        </span>
      ) : (
        inputElement
      )}
    </EmployeeProfileField>
  );
}

function ProfileChoice({
  editor,
  label,
  formKey,
  options,
  required = false,
  readOnly = false,
  placeholder = "Select",
  closedLabel,
  inactive = false,
}: {
  editor: ProfileEditor;
  label: string;
  formKey: string;
  options: Array<{ value: string; label: string }>;
  required?: boolean;
  readOnly?: boolean;
  placeholder?: string;
  closedLabel?: string;
  /** The saved value has been deactivated: flag it so HR knows to reassign. */
  inactive?: boolean;
}) {
  const value = editor.form[formKey] ?? "";
  const locked = readOnly || Boolean(editor.readOnlyKeys?.includes(formKey));
  const changeStatus = highlightFor(editor, formKey);
  if (!editor.editing || locked) {
    return (
      <EmployeeProfileField label={label} required={required} changeStatus={changeStatus}>
        {inactive ? (
          <span className="employee-profile-inactive-wrap">
            <ReadOnlyProfileInput
              label={label}
              value={closedLabel || optionLabel(options, value)}
            />
            <span className="employee-status-badge is-progress">Inactive</span>
          </span>
        ) : (
          <ReadOnlyProfileInput label={label} value={closedLabel || optionLabel(options, value)} />
        )}
      </EmployeeProfileField>
    );
  }
  return (
    <EmployeeProfileField label={label} required={required} changeStatus={changeStatus}>
      <Select
        value={value}
        onChange={(next) => editor.set(formKey, next)}
        options={options}
        placeholder={placeholder}
        required={required}
        aria-label={label}
        className="profile-select"
        menuClassName="profile-select-menu"
      />
    </EmployeeProfileField>
  );
}

function statusLabel(value: string) {
  if (value === "active") return "Active";
  if (value === "on_leave") return "On leave";
  if (value === "offboarding") return "Offboarding";
  if (value === "offboarded" || value === "deactivated") return "Offboarded";
  if (value === "exited") return "Exited";
  return value || "—";
}

function JobFields({ editor }: { editor: ProfileEditor }) {
  const titleOptions = (editor.options?.designations ?? []).filter(
    (row) =>
      !editor.form.departmentId ||
      !row.departmentId ||
      row.departmentId === editor.form.departmentId,
  );
  const selectedTitle = editor.options?.designations.find(
    (row) => row.id === editor.form.designationId,
  );
  if (selectedTitle && !titleOptions.some((row) => row.id === selectedTitle.id)) {
    titleOptions.unshift(selectedTitle);
  }
  const shiftRows = editor.options?.shiftTypes ?? [];
  const shiftOptions = [
    { value: "", label: "Not assigned" },
    ...shiftRows.map((row) => ({
      value: row.id,
      label:
        row.startTime && row.endTime
          ? `${row.name} (${formatShiftTime(row.startTime)} – ${formatShiftTime(row.endTime)})`
          : row.name,
    })),
  ];
  if (
    editor.form.shiftTypeId &&
    !shiftOptions.some((row) => row.value === editor.form.shiftTypeId) &&
    editor.person.shiftType
  ) {
    const shift = editor.person.shiftType;
    shiftOptions.push({
      value: shift.id,
      label:
        shift.startTime && shift.endTime
          ? `${shift.name} (${formatShiftTime(shift.startTime)} – ${formatShiftTime(shift.endTime)})`
          : shift.name,
    });
  }
  const titleInactive = isInactiveChoice(
    editor.snapshot.designationId,
    editor.options?.designations,
  );
  const departmentInactive = isInactiveChoice(
    editor.snapshot.departmentId,
    editor.options?.departments,
  );
  const gradeName =
    editor.options?.salaryGrades?.find((row) => row.id === editor.form.salaryGradeId)?.name ||
    editor.person.salaryGrade?.name ||
    "";
  const OTHER_BUSINESS_UNIT = "__other__";
  const businessUnitDisplay =
    editor.person.businessUnit?.name || editor.person.businessUnitCustom?.trim() || "Not assigned";
  const businessUnitInactive = Boolean(
    editor.person.businessUnit &&
    (editor.person.businessUnit.status === "inactive" ||
      (editor.options?.businessUnits &&
        !editor.options.businessUnits.some((row) => row.id === editor.person.businessUnit?.id))),
  );
  const businessUnitOptions = [
    ...(editor.form.businessUnitId ? [] : [{ value: "", label: "Not assigned" }]),
    ...(editor.options?.businessUnits ?? []).map((row) => ({ value: row.id, label: row.name })),
    ...(editor.person.businessUnit &&
    !(editor.options?.businessUnits ?? []).some((row) => row.id === editor.person.businessUnit?.id)
      ? [
          {
            value: editor.person.businessUnit.id,
            label: `${editor.person.businessUnit.name} (Inactive)`,
          },
        ]
      : []),
    { value: OTHER_BUSINESS_UNIT, label: "Other" },
  ];

  return (
    <div className="employee-profile-grid">
      {editor.pending ? (
        <>
          <ProfileText editor={editor} label="First name" formKey="firstName" required />
          <ProfileText editor={editor} label="Last name" formKey="lastName" required />
        </>
      ) : null}
      <ProfileText editor={editor} label="Employee ID" formKey="employeeNumber" required />
      <ProfileText
        editor={editor}
        label="Work Email"
        formKey="email"
        kind="email"
        required
        readOnly={!editor.pending}
        lockedIcon={!editor.pending}
      />
      <ProfileChoice
        editor={editor}
        label="Job Title"
        formKey="designationId"
        required={!editor.isAdmin}
        placeholder="Select job title"
        closedLabel={editor.person.designation?.name || editor.person.roleName || "—"}
        inactive={titleInactive}
        options={[
          { value: "", label: "Select job title" },
          ...titleOptions.map((row) => ({
            value: row.id,
            label: row.department?.name ? `${row.name} · ${row.department.name}` : row.name,
          })),
        ]}
      />
      <ProfileChoice
        editor={editor}
        label="Department"
        formKey="departmentId"
        required
        placeholder="Select department"
        closedLabel={editor.person.department?.name || "—"}
        inactive={departmentInactive}
        options={[
          { value: "", label: "Select department" },
          ...(editor.options?.departments ?? []).map((row) => ({ value: row.id, label: row.name })),
        ]}
      />
      {editor.pending ? null : (
        <EmployeeProfileField
          label="Business Unit"
          required={Boolean(editor.form.businessUnitId)}
          changeStatus={highlightFor(editor, "businessUnitId")}
        >
          {editor.editing && !editor.selfView ? (
            <div
              className={
                editor.form.businessUnitId === OTHER_BUSINESS_UNIT
                  ? "employee-profile-control profile-bu-split"
                  : "employee-profile-control"
              }
            >
              <Select
                value={editor.form.businessUnitId ?? ""}
                onChange={(next) => {
                  editor.set("businessUnitId", next);
                  if (next !== OTHER_BUSINESS_UNIT) {
                    editor.set("businessUnitCustom", "");
                  }
                }}
                placeholder="Select business unit"
                aria-label="Business Unit"
                className="profile-select"
                menuClassName="profile-select-menu"
                options={businessUnitOptions}
              />
              {editor.form.businessUnitId === OTHER_BUSINESS_UNIT ? (
                <input
                  type="text"
                  className={PROFILE_INPUT_CLASS}
                  placeholder="Enter business unit *"
                  aria-label="Custom business unit"
                  maxLength={191}
                  value={editor.form.businessUnitCustom ?? ""}
                  onChange={(e) => editor.set("businessUnitCustom", e.target.value)}
                />
              ) : null}
            </div>
          ) : (
            <ReadOnlyProfileInput
              label="Business Unit"
              value={
                businessUnitInactive ? `${businessUnitDisplay} (Inactive)` : businessUnitDisplay
              }
            />
          )}
        </EmployeeProfileField>
      )}
      {editor.pending ? null : (
        <>
          {editor.selfView ? null : (
            <EmployeeProfileField
              label="Level/Grade"
              changeStatus={highlightFor(editor, "salaryGradeId")}
            >
              <SensitiveField
                key={`salaryGrade-${editor.revealEpoch}`}
                inset
                fieldKey="salaryGrade"
                label="Level/Grade"
                value={gradeName}
                masked={fieldIsMasked(editor.masked, "salaryGrade")}
                userId={editor.person.id}
                canReveal={editor.canReveal}
                revealPath={editor.revealPath}
                disabled={!editor.editing}
                onRevealed={(_value, extra) => {
                  editor.markRevealed("salaryGrade");
                  if (extra?.salaryGradeId) editor.set("salaryGradeId", extra.salaryGradeId);
                }}
                onHidden={() => editor.hideSensitive("salaryGradeId", "salaryGrade")}
              >
                {(current, fieldEditable) =>
                  fieldEditable ? (
                    <Select
                      value={editor.form.salaryGradeId ?? ""}
                      onChange={(next) => editor.set("salaryGradeId", next)}
                      placeholder="Unassigned"
                      aria-label="Level/Grade"
                      className="profile-select"
                      menuClassName="profile-select-menu"
                      options={[
                        { value: "", label: "Unassigned" },
                        ...(editor.options?.salaryGrades ?? []).map((row) => ({
                          value: row.id,
                          label: row.code ? `${row.name} (${row.code})` : row.name,
                        })),
                      ]}
                    />
                  ) : (
                    <ReadOnlyProfileInput label="Level/Grade" value={readText(current)} />
                  )
                }
              </SensitiveField>
            </EmployeeProfileField>
          )}
          <ProfileChoice
            editor={editor}
            label="Shift"
            formKey="shiftTypeId"
            placeholder="Not assigned"
            options={shiftOptions}
          />
          {editor.canAssignLegalEntity ? (
            <ProfileChoice
              editor={editor}
              label="Legal Entity"
              formKey="legalEntityId"
              placeholder="Not assigned"
              closedLabel={
                editor.person.currentLegalEntity?.legalEntity.name ||
                editor.person.company?.name ||
                "—"
              }
              options={[
                { value: "", label: "Not assigned" },
                ...(editor.options?.legalEntities ?? []).map((row) => ({
                  value: row.id,
                  label: `${row.name} (${row.country})`,
                })),
              ]}
            />
          ) : (
            <EmployeeProfileField
              label="Legal Entity"
              changeStatus={highlightFor(editor, "legalEntityId")}
            >
              <ReadOnlyProfileInput
                label="Legal Entity"
                value={readText(
                  editor.person.currentLegalEntity?.legalEntity.name ||
                    editor.person.company?.name ||
                    "",
                )}
              />
            </EmployeeProfileField>
          )}
          <ProfileChoice
            editor={editor}
            label="Employee Type"
            formKey="employmentType"
            placeholder="Not set"
            required
            // Once set, it only changes from a date, with its leave and history.
            readOnly={!editor.pending && Boolean(editor.snapshot.employmentType)}
            closedLabel={
              editor.person.employmentType &&
              !["user", "employee"].includes(editor.person.employmentType.trim().toLowerCase())
                ? editor.person.employmentType
                : "—"
            }
            options={[
              { value: "", label: "Not set" },
              ...(editor.options?.employeeTypes
                ?.filter((row) => {
                  const lower = row.name.trim().toLowerCase();
                  return lower !== "user" && lower !== "employee";
                })
                .map((row) => ({ value: row.name, label: row.name })) ?? []),
            ]}
          />
          <ProfileText
            editor={editor}
            label="Joining Date"
            formKey="joinedOn"
            kind="date"
            required={editor.joiningDateRequired}
          />
          <ProfileChoice
            editor={editor}
            label="Reporting Manager"
            formKey="reportsToMembershipId"
            placeholder="No manager"
            closedLabel={editor.person.reportsTo?.name || "—"}
            options={[
              { value: "", label: "No manager" },
              ...(editor.options?.managers ?? [])
                .filter((row) => row.userId !== editor.person.id)
                .map((row) => ({
                  value: row.membershipId,
                  label: row.employeeNumber ? `${row.name} · ${row.employeeNumber}` : row.name,
                })),
              ...(editor.snapshot.reportsToMembershipId &&
              editor.person.reportsTo &&
              !editor.options?.managers?.some(
                (row) => row.membershipId === editor.snapshot.reportsToMembershipId,
              )
                ? [
                    {
                      value: editor.snapshot.reportsToMembershipId,
                      label: editor.person.reportsTo.name,
                    },
                  ]
                : []),
            ]}
          />
          <ProfileText editor={editor} label="Work Location" formKey="primaryWorkLocation" />
          <ProfileChoice
            editor={editor}
            label="Work Type"
            formKey="workType"
            placeholder="Select work type"
            required
            options={WORK_TYPE_OPTIONS}
          />
          <ProfileText
            editor={editor}
            label="Secondary Work Location"
            formKey="secondaryWorkLocation"
          />
          {editor.isAdmin && !editor.pending ? (
            ["active", "on_leave"].includes(editor.form.employmentStatus ?? "") ? (
              <ProfileChoice
                editor={editor}
                label="Status"
                formKey="employmentStatus"
                options={STATUS_OPTIONS}
              />
            ) : (
              <EmployeeProfileField
                label="Status"
                changeStatus={highlightFor(editor, "employmentStatus")}
              >
                <ReadOnlyProfileInput
                  label="Status"
                  value={statusLabel(editor.form.employmentStatus ?? "")}
                />
              </EmployeeProfileField>
            )
          ) : null}
          {editor.person.lastWorkingDay ? (
            <EmployeeProfileField label="Last working day">
              <ReadOnlyProfileInput
                label="Last working day"
                value={formatDmy(editor.person.lastWorkingDay)}
              />
            </EmployeeProfileField>
          ) : null}
          {editor.person.offboardNote ? (
            <EmployeeProfileField label="Offboard note">
              <ReadOnlyProfileInput label="Offboard note" value={editor.person.offboardNote} />
            </EmployeeProfileField>
          ) : null}
          <PlacedCustomFields editor={editor} placement="job" />
        </>
      )}
    </div>
  );
}

function ProfilePhone({
  editor,
  label,
  formKey,
  maskedKey,
  suggestedDial,
  required = false,
}: {
  editor: ProfileEditor;
  label: string;
  formKey: string;
  maskedKey: string;
  suggestedDial: string | null;
  required?: boolean;
}) {
  return (
    <EmployeeProfileField
      label={label}
      required={required}
      changeStatus={highlightFor(editor, formKey)}
    >
      <SensitiveField
        key={`${maskedKey}-${editor.revealEpoch}`}
        inset
        fieldKey={maskedKey}
        label={label}
        value={editor.form[formKey] ?? ""}
        masked={fieldIsMasked(editor.masked, maskedKey)}
        userId={editor.person.id}
        canReveal={editor.canReveal}
        revealPath={editor.revealPath}
        disabled={!editor.editing}
        onRevealed={(next) => editor.revealSensitive(formKey, maskedKey, next)}
        onHidden={() => editor.hideSensitive(formKey, maskedKey)}
      >
        {(current, fieldEditable) =>
          fieldEditable ? (
            <PhoneDialField
              value={current}
              onChange={(next) => editor.set(formKey, next)}
              suggestedDial={suggestedDial}
              required={required}
              aria-label={label}
            />
          ) : (
            <ReadOnlyProfileInput
              label={label}
              value={readText(isDialCodeOnlyPhone(current) ? "" : current)}
            />
          )
        }
      </SensitiveField>
    </EmployeeProfileField>
  );
}

function PersonalFields({ editor }: { editor: ProfileEditor }) {
  const countries = useCountryCatalog();
  const countryName = (code: string) => findCountryOption(countries, code)?.name || code;
  const permanentLocked = editor.sameAsResidential;
  const suggestedDial = dialCodeForCountry(countries, editor.form.country);
  return (
    <>
      <div className="employee-profile-grid">
        <ProfileText editor={editor} label="First Name" formKey="firstName" required />
        <ProfileText editor={editor} label="Last Name" formKey="lastName" required />
        <ProfilePhone
          editor={editor}
          label="Phone"
          formKey="phone"
          maskedKey="phone"
          suggestedDial={suggestedDial}
          required
        />
        <ProfileText editor={editor} label="Preferred Name" formKey="preferredName" />
        <ProfileText
          editor={editor}
          label="Date of Birth"
          formKey="dateOfBirth"
          kind="date"
          required
          maskedKey="profile.dateOfBirth"
        />
        <ProfileChoice
          editor={editor}
          label="Gender"
          formKey="gender"
          placeholder="Select"
          options={genderOptionsFor(
            editor.form.gender,
            editor.snapshot.gender || editor.person.profile?.gender,
          )}
        />
        <ProfileText editor={editor} label="Nationality" formKey="nationality" />
        <ProfileChoice
          editor={editor}
          label="Marital Status"
          formKey="maritalStatus"
          placeholder="Select"
          options={maritalOptionsFor(
            editor.form.maritalStatus,
            editor.snapshot.maritalStatus || editor.person.profile?.maritalStatus,
          )}
        />
        <ProfileText
          editor={editor}
          label="Personal email"
          formKey="personalEmail"
          kind="email"
          maskedKey="profile.personalEmail"
        />
        <ProfileText editor={editor} label="Blood Group" formKey="bloodGroup" />
        <ProfilePhone
          editor={editor}
          label="Alternate Phone"
          formKey="alternatePhone"
          maskedKey="profile.alternatePhone"
          suggestedDial={suggestedDial}
        />
        <PlacedCustomFields editor={editor} placement="personal_basic" />
      </div>
      <div className="employee-profile-subhead">
        <h3>Residential Address</h3>
      </div>
      <div className="employee-profile-grid">
        <ProfileText
          editor={editor}
          label="Address Line 1"
          formKey="addressLine1"
          maskedKey="profile.addressLine1"
        />
        <ProfileText
          editor={editor}
          label="Address Line 2"
          formKey="addressLine2"
          maskedKey="profile.addressLine2"
        />
        <ProfileText editor={editor} label="City" formKey="city" maskedKey="profile.city" />
        <ProfileText editor={editor} label="State" formKey="state" maskedKey="profile.state" />
        <ProfileText
          editor={editor}
          label="Postal Code"
          formKey="postalCode"
          maskedKey="profile.postalCode"
        />
        {editor.editing ? (
          <EmployeeProfileField label="Country" changeStatus={highlightFor(editor, "country")}>
            <CountrySelect
              value={editor.form.country ?? ""}
              onChange={(next) => editor.set("country", next)}
            />
          </EmployeeProfileField>
        ) : (
          <EmployeeProfileField label="Country" changeStatus={highlightFor(editor, "country")}>
            <ReadOnlyProfileInput
              label="Country"
              value={readText(countryName(editor.form.country ?? ""))}
            />
          </EmployeeProfileField>
        )}
        <PlacedCustomFields editor={editor} placement="personal_address" />
      </div>
      <div className="employee-profile-subhead">
        <h3>Permanent Address</h3>
        <label className="address-same-as">
          <input
            type="checkbox"
            checked={editor.sameAsResidential}
            disabled={!editor.editing}
            onChange={(event) => editor.onSameAsResidential(event.target.checked)}
          />
          Same as residential address
        </label>
      </div>
      <div className="employee-profile-grid">
        {(
          [
            ["Address Line 1", "permanentAddressLine1"],
            ["Address Line 2", "permanentAddressLine2"],
            ["City", "permanentCity"],
            ["State", "permanentState"],
            ["Postal Code", "permanentPostalCode"],
          ] as const
        ).map(([label, key]) => (
          <ProfileText
            key={key}
            editor={editor}
            label={label}
            formKey={key}
            readOnly={permanentLocked}
          />
        ))}
        {editor.editing && !permanentLocked ? (
          <EmployeeProfileField
            label="Country"
            changeStatus={highlightFor(editor, "permanentCountry")}
          >
            <CountrySelect
              value={editor.form.permanentCountry ?? ""}
              onChange={(next) => editor.set("permanentCountry", next)}
            />
          </EmployeeProfileField>
        ) : (
          <EmployeeProfileField
            label="Country"
            changeStatus={highlightFor(editor, "permanentCountry")}
          >
            <ReadOnlyProfileInput
              label="Country"
              value={readText(countryName(editor.form.permanentCountry ?? ""))}
            />
          </EmployeeProfileField>
        )}
        <PlacedCustomFields editor={editor} placement="personal_permanent" />
      </div>
      <div className="employee-profile-subhead">
        <h3>Emergency Contact</h3>
      </div>
      <div className="employee-profile-grid">
        <ProfileText
          editor={editor}
          label="Name"
          formKey="emergencyContactName"
          maskedKey="profile.emergencyContactName"
          required
        />
        <ProfileText editor={editor} label="Relationship" formKey="emergencyContactRelation" />
        <ProfilePhone
          editor={editor}
          label="Phone"
          formKey="emergencyContactPhone"
          maskedKey="profile.emergencyContactPhone"
          suggestedDial={suggestedDial}
          required
        />
        <PlacedCustomFields editor={editor} placement="personal_emergency" />
      </div>
    </>
  );
}

function IdentityFields({ editor }: { editor: ProfileEditor }) {
  const expiry = identityExpiryRule(editor.form.identityDocumentType);
  const identityEditor: ProfileEditor = {
    ...editor,
    set: (key, value) => {
      if (key === "identityDocumentType" && value !== "other") {
        editor.setForm((prev) => ({
          ...prev,
          identityDocumentType: value,
          identityDocumentOtherType: "",
        }));
        return;
      }
      editor.set(key, value);
    },
  };
  return (
    <div className="employee-profile-grid">
      <ProfileChoice
        editor={identityEditor}
        label="Document type"
        formKey="identityDocumentType"
        required
        placeholder="Select document type"
        options={IDENTITY_DOCUMENT_OPTIONS}
      />
      {editor.form.identityDocumentType === "other" ? (
        <ProfileText
          editor={identityEditor}
          label="Document name"
          formKey="identityDocumentOtherType"
        />
      ) : null}
      <ProfileText
        editor={identityEditor}
        label="Document number"
        formKey="governmentId"
        maskedKey="profile.governmentId"
      />
      {editor.editing ? (
        <EmployeeProfileField
          label="Issuing country"
          required
          changeStatus={highlightFor(editor, "identityIssuingCountry")}
        >
          <CountrySelect
            value={editor.form.identityIssuingCountry ?? ""}
            onChange={(next) => editor.set("identityIssuingCountry", next)}
            required
          />
        </EmployeeProfileField>
      ) : (
        <CountryRead
          editor={editor}
          label="Issuing country"
          formKey="identityIssuingCountry"
          required
        />
      )}
      {expiry === "none" ? (
        <EmployeeProfileField
          label="Expiry date"
          changeStatus={highlightFor(editor, "identityExpiresOn")}
        >
          <ReadOnlyProfileInput label="Expiry date" value="—" />
        </EmployeeProfileField>
      ) : (
        <ProfileText editor={editor} label="Expiry date" formKey="identityExpiresOn" kind="date" />
      )}
      <ProfileChoice
        editor={editor}
        label="Verification status"
        formKey="identityVerificationStatus"
        placeholder="Select status"
        options={VERIFICATION_STATUS_OPTIONS}
      />
      <PlacedCustomFields editor={editor} placement="identity" />
    </div>
  );
}

function CountryRead({
  editor,
  label,
  formKey,
  required = false,
}: {
  editor: ProfileEditor;
  label: string;
  formKey: string;
  required?: boolean;
}) {
  const countries = useCountryCatalog();
  const code = editor.form[formKey] ?? "";
  return (
    <EmployeeProfileField
      label={label}
      required={required}
      changeStatus={highlightFor(editor, formKey)}
    >
      <ReadOnlyProfileInput
        label={label}
        value={readText(findCountryOption(countries, code)?.name || code)}
      />
    </EmployeeProfileField>
  );
}

function BankFields({ editor, panelHead }: { editor: ProfileEditor; panelHead?: ReactNode }) {
  return (
    <>
      <div className="employee-profile-subcard">
        {panelHead}
        <div className="employee-profile-grid">
          <ProfileText
            editor={editor}
            label="Account Holder Name"
            formKey="bankAccountHolderName"
            required
          />
          <ProfileText editor={editor} label="Bank Name" formKey="bankName" />
          <ProfileText
            editor={editor}
            label="Account Number"
            formKey="bankAccountNumber"
            maskedKey="profile.bankAccountNumber"
            required
          />
          <ProfileText
            editor={editor}
            label="IFSC / Bank Code"
            formKey="bankCode"
            maskedKey="profile.bankCode"
          />
          <ProfileText editor={editor} label="Branch" formKey="bankBranch" />
          <ProfileChoice
            editor={editor}
            label="Account Type"
            formKey="bankAccountType"
            placeholder="Select"
            options={BANK_ACCOUNT_TYPE_OPTIONS}
          />
          <ProfileChoice
            editor={editor}
            label="Verification Status"
            formKey="bankVerificationStatus"
            placeholder="Select status"
            options={VERIFICATION_STATUS_OPTIONS}
          />
          <PlacedCustomFields editor={editor} placement="bank_account" />
        </div>
      </div>
      <div className="employee-profile-subcard">
        <div className="employee-profile-subhead">
          <h3>Social Security Details</h3>
        </div>
        <div className="employee-profile-grid">
          <ProfileText
            editor={editor}
            label="PAN / Tax Identifier"
            formKey="taxIdentifier"
            maskedKey="profile.taxIdentifier"
          />
          <ProfileText editor={editor} label="UAN" formKey="uan" maskedKey="profile.uan" />
          <ProfileText
            editor={editor}
            label="PF Number"
            formKey="pfNumber"
            maskedKey="profile.pfNumber"
          />
          <ProfileText
            editor={editor}
            label="ESIC Number"
            formKey="esicNumber"
            maskedKey="profile.esicNumber"
          />
          <PlacedCustomFields editor={editor} placement="statutory" />
        </div>
      </div>
    </>
  );
}

const YES_NO_OPTIONS = [
  { value: "yes", label: "Yes" },
  { value: "no", label: "No" },
];

/** Custom fields an admin placed in one sub-group; rendered inside that sub-group's grid. */
function PlacedCustomFields({
  editor,
  placement,
}: {
  editor: ProfileEditor;
  placement: CustomFieldSection;
}) {
  const rows = (editor.person.customFieldLayout ?? []).filter((row) => row.section === placement);
  return (
    <>
      {rows.map((row) => {
        const formKey = `custom:${row.fieldKey}`;
        const readOnly = Boolean(editor.selfService && !row.employeeEditable);
        if (row.fieldType === "dropdown" || row.fieldType === "yes_no") {
          return (
            <ProfileChoice
              key={formKey}
              editor={editor}
              label={row.label}
              formKey={formKey}
              readOnly={readOnly}
              options={
                row.fieldType === "yes_no"
                  ? YES_NO_OPTIONS
                  : row.options.map((option) => ({ value: option, label: option }))
              }
            />
          );
        }
        return (
          <ProfileText
            key={formKey}
            editor={editor}
            label={row.label}
            formKey={formKey}
            readOnly={readOnly}
            kind={
              row.fieldType === "date" ? "date" : row.fieldType === "number" ? "number" : "text"
            }
            maskedKey={`custom.${row.fieldKey}`}
          />
        );
      })}
    </>
  );
}

function CustomFields({ editor }: { editor: ProfileEditor }) {
  const policyRows = editor.policies.filter((row) => row.custom);
  const rows = policyRows.length
    ? policyRows.map((row) => ({
        formKey: customFieldFormKey(row.key),
        maskedKey: row.key.startsWith("custom.") ? row.key : `custom.${row.key}`,
        label: row.label,
      }))
    : Object.keys(editor.form)
        .filter((key) => key.startsWith("custom:"))
        .map((formKey) => ({
          formKey,
          maskedKey: customFieldMaskedKey(formKey),
          label: formKey.slice("custom:".length),
        }));
  if (!rows.length) {
    return <p className="hint employee-profile-intro">No custom fields are defined.</p>;
  }
  return (
    <div className="employee-profile-grid">
      {rows.map((row) => (
        <ProfileText
          key={row.formKey}
          editor={editor}
          label={row.label}
          formKey={row.formKey}
          maskedKey={row.maskedKey}
        />
      ))}
    </div>
  );
}

export default function EmployeeProfileFields({
  section,
  editor,
  panelHead,
}: {
  section: ProfileSectionId;
  editor: ProfileEditor;
  panelHead?: ReactNode;
}) {
  if (section === "job") {
    return <JobFields editor={withDepartmentSync(editor)} />;
  }
  if (section === "personal") return <PersonalFields editor={editor} />;
  if (section === "identity") return <IdentityFields editor={editor} />;
  if (section === "bank") return <BankFields editor={editor} panelHead={panelHead} />;
  if (section === "custom") return <CustomFields editor={editor} />;
  return null;
}

function withDepartmentSync(editor: ProfileEditor): ProfileEditor {
  return {
    ...editor,
    set: (key, value) => {
      if (key === "departmentId") {
        const current = editor.options?.designations.find(
          (row) => row.id === editor.form.designationId,
        );
        const keep = !current?.departmentId || current.departmentId === value;
        editor.setForm((prev) => ({
          ...prev,
          departmentId: value,
          designationId: keep ? prev.designationId : "",
        }));
        return;
      }
      if (key === "designationId") {
        const role = editor.options?.designations.find((row) => row.id === value);
        editor.setForm((prev) => ({
          ...prev,
          designationId: value,
          departmentId: role?.departmentId || prev.departmentId,
        }));
        return;
      }
      editor.set(key, value);
    },
  };
}
