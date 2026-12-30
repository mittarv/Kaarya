import type { ColorScheme } from "./colors";
import type { MovedTo } from "./employee-move";

export type Organization = {
  id: string;
  name: string;
  slug: string;
  subdomain: string;
  status: string;
  colorScheme: ColorScheme;
  googleLoginEnabled?: boolean;
  googleClientId?: string | null;
  googleConfigured?: boolean;
  onboardingComplete?: boolean;
  logoUrl?: string | null;
  legalName?: string | null;
  industry?: string | null;
  website?: string | null;
  phone?: string | null;
  timezone?: string | null;
  currency?: string | null;
  country?: string | null;
  operatingCountry?: string | null;
  city?: string | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  postalCode?: string | null;
  taxId?: string | null;
  registrationNumber?: string | null;
  cin?: string | null;
  fiscalYearStartMonth?: number | null;
};

export type User = {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  phone?: string | null;
  avatarUrl?: string | null;
  isPlatformSuperadmin: boolean;
  isInstanceOwner?: boolean;
  instancePanels?: string[];
  colorScheme: ColorScheme | null;
  memberships?: Array<{
    membershipId: string | null;
    roleSlug: string;
    isEmployed: boolean;
    accessMode?: "organization_superadmin";
    organization: Organization;
  }>;
};

export type HrmsModule = {
  id: string;
  name: string;
  description: string;
  core: boolean;
  defaultEnabled: boolean;
  employeeDefault?: boolean;
  employeeAccess?: boolean;
  employeeLocked?: boolean;
};

export type WorkspaceStats = {
  departments: number;
  salaryGrades: number;
  designations: number;
  people: number;
  reimbursementCategories?: number;
};

export type OrgSetupProgressStep = {
  id: string;
  order: number;
  title: string;
  description: string;
  complete: boolean;
  locked: boolean;
  href: string;
  missingFields?: string[];
};

export type OrgSetupProgress = {
  complete: boolean;
  completedCount: number;
  totalCount: number;
  nextStep: OrgSetupProgressStep | null;
  steps: OrgSetupProgressStep[];
};

export type Workspace = {
  role: string;
  /** False for org admins who have not been onboarded onto the employee roster. */
  isEmployed?: boolean;
  permissions: string[];
  organization: Organization;
  modules: HrmsModule[];
  catalog?: HrmsModule[];
  access?: MeAccess;
  stats: WorkspaceStats;
  profileComplete?: boolean;
  personalProfileComplete?: boolean;
  missingProfileFields?: string[];
};

export type AccessRole = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  protected: boolean;
  updatedAt: string;
};

export type AccessCatalog = {
  scopes: Array<{ id: string; name: string }>;
  modules: Array<{ id: string; name: string; description: string; locked: boolean }>;
  features: Array<{
    id: string;
    moduleId: string;
    name: string;
    description: string;
    locked: boolean;
    route: string;
    defaultScope: string;
  }>;
  permissions: Array<{
    id: string;
    featureId: string;
    name: string;
    action: string;
    locked: boolean;
  }>;
};

export type AccessGrant = { permission: string; scope: string };

export type AccessConfig = {
  modules: string[];
  features: string[];
  permissions: string[];
  grants: AccessGrant[];
};

export type AccessRoleConfig = AccessConfig & { role: AccessRole };

export type AccessStructureContext = {
  departments: Array<{
    id: string;
    name: string;
    jobRoles: Array<{ id: string; name: string }>;
  }>;
  totals: {
    departments: number;
    jobRoles: number;
  };
  recommendations: Array<{
    permission: string;
    label: string;
    reason: string;
  }>;
};

export type NavigationChild = { id: string; name: string; to: string };

export type NavigationItem = {
  id: string;
  name: string;
  to: string;
  locked?: boolean;
  children?: NavigationChild[];
};

export type MeAccess = AccessConfig & {
  role: string;
  roleDetail: { id: string; slug: string; name: string };
  catalog: AccessCatalog;
  navigation: NavigationItem[];
};

export type AuditEvent = {
  id: string;
  organizationId: string;
  actorUserId: string | null;
  actorName: string;
  actorType: string;
  action: string;
  module: string;
  feature: string;
  description: string;
  entityType: string;
  entityId: string;
  status: string;
  source: string;
  changedFields: string[];
  previousValues: Record<string, unknown>;
  updatedValues: Record<string, unknown>;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export type AuditListResponse = {
  items: AuditEvent[];
  page: number;
  pageSize: number;
  total: number;
  retentionYears: number;
};

export type AuditOptions = {
  modules: string[];
  features: string[];
  actions: string[];
  actors: Array<{ id: string; name: string }>;
  statuses: string[];
  retentionYears: number[];
};

export type PersonSummary = {
  id: string;
  /** Set when their time here ended by a move to another entity. */
  movedTo?: MovedTo | null;
  membershipId?: string;
  email: string;
  firstName: string;
  lastName: string;
  phone?: string | null;
  avatarUrl?: string | null;
  roleSlug: string;
  roleName: string;
  isEmployed?: boolean;
  employeeNumber: string | null;
  department: string | null;
  departmentId?: string | null;
  designation: string | null;
  employmentType?: string | null;
  employmentStatus: string;
  profileCompletion?: number;
  lastWorkingDay?: string | null;
  joinedOn?: string | null;
  reportsTo?: { userId: string; name: string } | null;
  openExitCase?: { id: string; exitType: string; status: string } | null;
  maskedFields?: string[];
};

export type PendingInvite = {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  roleSlug: string;
  roleName: string;
  employeeNumber: string | null;
  department: string | null;
  expiresAt: string;
  profileCompletion?: number;
};

export type PeopleDirectory = {
  members: PersonSummary[];
  pendingInvites: PendingInvite[];
  pagination?: {
    page: number;
    perPage: number;
    total: number;
    totalPages: number;
  };
  directoryScope?: string;
  roster?: string;
  activeTotal?: number;
  deactivatedTotal?: number;
  onboardedTotal?: number;
  onboardingTotal?: number;
  offboardingTotal?: number;
  offboardedTotal?: number;
  canRevealSensitive?: boolean;
};

export type OffboardBlocker = {
  id: string;
  label: string;
  detail: string;
  count?: number;
};

export type OffboardCheck = {
  canOffboard: boolean;
  blockers: OffboardBlocker[];
  directReports: Array<{ id: string; name: string; employeeNumber: string | null }>;
  headedDepartments: Array<{ id: string; name: string }>;
};

export type PersonTool = {
  id: string;
  name: string;
  description: string;
  locked: boolean;
  orgDefault: boolean;
  allowed: boolean;
  inherited: boolean;
  source?: "admin" | "override" | "department" | "organization";
};

export type PersonRecord = {
  id: string;
  membershipId: string;
  /** Set when their time here ended by a move to another entity. */
  movedTo?: MovedTo | null;
  /** Entities they moved here from. */
  earlierEntities?: string[];
  pending?: boolean;
  isEmployed?: boolean;
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  avatarUrl?: string | null;
  roleSlug: string;
  roleName: string;
  employeeNumber: string | null;
  departmentId: string | null;
  designationId: string | null;
  salaryGradeId: string | null;
  businessUnitId?: string | null;
  businessUnitCustom?: string | null;
  businessUnit?: { id: string; name: string; status: string } | null;
  shiftTypeId?: string | null;
  reportsToMembershipId?: string | null;
  reportsTo?: {
    membershipId: string;
    userId: string;
    name: string;
    email: string;
  } | null;
  department: { id: string; name: string } | null;
  company?: { id: string; name: string } | null;
  designation: { id: string; name: string } | null;
  salaryGrade: { id: string; name: string } | null;
  shiftType?: { id: string; name: string; code: string; startTime: string; endTime: string } | null;
  shift?: { id: string; name: string; code: string; startTime: string; endTime: string } | null;
  currentCostCenter?: CenterAssignment | null;
  currentRevenueCenter?: CenterAssignment | null;
  currentLegalEntity?: {
    id: string;
    membershipId: string;
    legalEntityId: string;
    effectiveFrom: string;
    effectiveTo: string | null;
    legalEntity: {
      id: string;
      name: string;
      country: string;
      currency: string;
      status: string;
    };
  } | null;
  employmentType: string | null;
  employmentStatus: string;
  joinedOn: string | null;
  confirmedOn?: string | null;
  workLocation: string | null;
  workType?: "onsite" | "offsite" | string | null;
  primaryWorkLocation?: string | null;
  secondaryWorkLocation?: string | null;
  profile: {
    dateOfBirth: string | null;
    gender: string | null;
    nationality: string | null;
    maritalStatus: string | null;
    personalEmail: string | null;
    bloodGroup: string | null;
    preferredName?: string | null;
    alternatePhone?: string | null;
    emergencyContactName: string | null;
    emergencyContactPhone: string | null;
    emergencyContactRelation: string | null;
    emergencyContactAddress?: string | null;
    addressLine1: string | null;
    addressLine2: string | null;
    city: string | null;
    state: string | null;
    postalCode: string | null;
    country: string | null;
    permanentAddressLine1?: string | null;
    permanentAddressLine2?: string | null;
    permanentCity?: string | null;
    permanentState?: string | null;
    permanentPostalCode?: string | null;
    permanentCountry?: string | null;
    identityDocumentType?: string | null;
    identityIssuingCountry?: string | null;
    identityExpiresOn?: string | null;
    identityVerificationStatus?: string | null;
    bankAccountHolderName?: string | null;
    bankName?: string | null;
    bankCode?: string | null;
    bankBranch?: string | null;
    bankAccountType?: string | null;
    bankVerificationStatus?: string | null;
    bankAccountNumber: string | null;
    governmentId: string | null;
    taxIdentifier: string | null;
    uan?: string | null;
    pfNumber?: string | null;
    esicNumber?: string | null;
    phone?: string | null;
  };
  customFields?: Record<string, string>;
  customFieldLayout?: CustomFieldLayoutItem[];
  tools: PersonTool[];
  profileComplete?: boolean;
  maskedFields?: string[];
  updatedAt?: string | null;
  canRevealSensitive?: boolean;
  canEdit?: boolean;
  pendingProfileChanges?: Array<{ id: string; section: string; createdAt: string }>;
  profileChangeStatuses?: ProfileSectionChangeStatus[];
  lastWorkingDay?: string | null;
  offboardNote?: string | null;
};

export type ManagerOption = {
  membershipId: string;
  userId: string;
  employeeNumber: string | null;
  name: string;
  email: string;
};

export type EmployeeDocument = {
  /** The earlier entity that issued this. Such records are read only. */
  fromEntity?: string | null;
  id: string;
  documentType: string;
  documentTypeLabel: string;
  category?: string;
  title: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  uploadedAt: string;
  expiresOn?: string | null;
  verificationStatus?: string;
  rejectionReason?: string | null;
  uploadedBy: { id: string; name: string; email: string } | null;
};

/** A My Profile upload waiting in Approvals → Pending verifications. */
export type PendingDocumentVerification = EmployeeDocument & {
  userId: string;
  employee: {
    userId: string;
    name: string;
    email: string;
  };
  /** Profile details to compare with the document, masked per field privacy. */
  relatedFields?: Array<{ key: string; label: string; value: string | null }>;
};

/** Latest approval/rejection state and modified-field summary per profile tab section. */
export type ProfileTabSectionId = "job" | "personal" | "identity" | "bank";

export type ProfileSectionChangeStatus = {
  id: string;
  section: string;
  tabSection: ProfileTabSectionId;
  status: "pending" | "approved" | "rejected";
  modifiedFields: string[];
  acknowledged: boolean;
  decisionReason: string | null;
  createdAt: string;
  decidedAt: string | null;
};

/** An employee profile data change request waiting in Approvals → Profile Changes. */
export type PendingProfileChangeRequest = {
  id: string;
  membershipId: string;
  userId: string | null;
  employeeNumber: string | null;
  departmentName: string | null;
  designationName: string | null;
  section: string;
  payload: Record<string, unknown> | null;
  currentProfile?: Record<string, unknown> | null;
  status: string;
  name: string;
  email: string | null;
  createdAt: string;
};

export type EmployeeDocumentType = {
  key: string;
  label: string;
  category?: string;
  hasExpiry?: boolean;
};

export type LeaveType = {
  id: string;
  name: string;
  code: string;
  description: string | null;
  paid: boolean;
  annualAllowance: number;
  minNoticeDays?: number;
  carryForward: boolean;
  maxCarryForward: number | null;
  negativeBalanceAllowed: boolean;
  halfDayAllowed: boolean;
  /** Balance comes only from approved comp-off requests, not a yearly allowance. */
  compOff?: boolean;
  /** Days an approved comp off stays usable, counted from the day worked. */
  compOffValidityDays?: number;
  /** How often a fresh allowance is granted. Null is once per leave year. */
  resetIntervalDays?: number | null;
  /** Pending edit. Null means none. 0 means the next cycle is a leave year. */
  nextResetIntervalDays?: number | null;
  status: string;
};

export type LeaveSettings = {
  autoApproval: boolean;
};

export type ShiftType = {
  id: string;
  name: string;
  code: string;
  startTime: string;
  endTime: string;
  workingDays: number[];
  breakMinutes: number;
  lateMarkRule?: unknown;
  overtimeRule?: unknown;
  status: string;
};

export type LeaveRequest = {
  /** The earlier entity that issued this. Such records are read only. */
  fromEntity?: string | null;
  id: string;
  membershipId: string;
  leaveTypeId: string;
  startDate: string;
  endDate: string;
  startHalfDay: string | null;
  endHalfDay: string | null;
  dayCount: string;
  status: string;
  balanceAtSubmit: string;
  reason: string | null;
  decisionNote: string | null;
  createdAt: string;
  leaveType?: { id: string; name: string; code: string; paid?: boolean };
  membership?: {
    id: string;
    employeeNumber: string | null;
    name: string | null;
    firstName?: string | null;
    lastName?: string | null;
    avatarUrl?: string | null;
    departmentId?: string | null;
    departmentName?: string | null;
    designationName?: string | null;
  };
  approvedAt?: string | null;
  approvedByName?: string | null;
  cancelledAt?: string | null;
  cancelledByName?: string | null;
  cancelReason?: string | null;
  /** Read-list annotation preserving the pre-union client CSV membership scope. */
  clientExportable?: boolean;
  /** Backend-derived: the caller may cancel dates of this approved leave. */
  canCancel?: boolean;
  /** Backend-derived pending approval permission for this request's employee scope. */
  canApprove?: boolean;
  /** Only on GET /api/org/leave/requests/:id. */
  days?: LeaveDayBreakdown[];
};

export type LeaveDayBreakdown = {
  date: string;
  kind: "leave" | "holiday" | "week_off";
  units: string;
  half: "am" | "pm" | null;
  holidayName: string | null;
};

export type LeaveBalance = {
  leaveTypeId: string;
  leaveTypeName: string;
  leaveTypeCode: string;
  balance: string;
  used?: string;
  pending?: string;
  available?: string;
  entitlement?: string;
  /** Net days HR added (positive) or removed (negative) in the current leave year. */
  adjusted?: string;
  /** Unused days brought over from the previous leave year. */
  carriedForward?: string;
  annualAllowance?: number | null;
  minNoticeDays?: number;
  paid?: boolean;
  /** Balance comes only from approved comp-off requests. */
  compOff?: boolean;
  status?: string;
  /** Leave cycle containing today; null before the joining date. */
  cycleStart?: string | null;
  cycleEnd?: string | null;
  /** Days in this cycle. Null means a leave year. */
  resetIntervalDays?: number | null;
};

/** What applying for a leave would do, shown before the request is submitted. */
export type LeavePreview = {
  leaveType: { id: string; name: string; paid: boolean; compOff: boolean; minNoticeDays: number };
  dayCount: string;
  balance: { total: string; used: string; pending: string; available: string };
  paidDays: string;
  unpaidDays: string;
  notice: { minNoticeDays: number; gapDays: number; violated: boolean };
  /** Every rule that would reject the request. Empty means it can be submitted. */
  issues: string[];
};

export type CompOffRequestStatus = "pending" | "approved" | "rejected" | "cancelled";

/** Where an approved comp off stands: still usable, fully spent, or lapsed. */
export type CompOffCreditState = "active" | "used" | "expired";

export type CompOffRequest = {
  id: string;
  membershipId: string;
  leaveTypeId: string;
  leaveTypeName: string | null;
  workDate: string;
  dayPortion: "full" | "half";
  amount: string;
  reason: string;
  status: CompOffRequestStatus;
  reviewedAt: string | null;
  reviewedByName: string | null;
  decisionNote: string | null;
  cancelledAt: string | null;
  createdAt: string;
  proof: { fileName: string; mimeType: string | null; fileSize: number | null } | null;
  membership?: {
    id: string;
    employeeNumber: string | null;
    name: string | null;
    avatarUrl: string | null;
    departmentName: string | null;
    designationName: string | null;
  };
  credit: {
    amount: string;
    used: string;
    expiresOn: string | null;
    state: CompOffCreditState | null;
  } | null;
  /** Attendance recorded for the claimed day, so reviewers can check it was worked. */
  attendance: {
    status: string;
    checkIn: string | null;
    checkOut: string | null;
    workedMinutes: number;
  } | null;
};

export type CompOffSummary =
  | { enabled: false }
  | {
      enabled: true;
      leaveType: { id: string; name: string; validityDays: number };
      available: string;
      earned: string;
      used: string;
      expired: string;
      pendingRequested: string;
      nextExpiry: string | null;
    };

export type AttendanceSegment = {
  id: string;
  checkIn: string;
  checkOut: string | null;
  source?: string;
};

export type AttendanceRecord = {
  /** The earlier entity that issued this. Such records are read only. */
  fromEntity?: string | null;
  id: string;
  membershipId: string;
  workDate: string;
  shiftTypeId: string | null;
  leaveRequestId?: string | null;
  checkIn: string | null;
  checkOut: string | null;
  segments?: AttendanceSegment[];
  workedMinutes?: number | null;
  status: string;
  statusNote: string | null;
  statusSource?: string | null;
  locked: boolean;
  shiftType?: { id: string; name: string; code: string; startTime?: string; endTime?: string };
  membership?: {
    id: string;
    employeeNumber: string | null;
    departmentId?: string | null;
    name: string | null;
  };
};

export type MissedCheckoutPrompt = {
  record: AttendanceRecord;
  openCheckIn: string;
  remainingCount: number;
  /** Last day (YYYY-MM-DD) the missed check-out can still be fixed. */
  fixBy?: string;
  /** That day's raw biometric device punches, oldest first. */
  punches?: Array<{ punchedAt: string; status: string }>;
  timeZone: string;
};

export type AttendanceRegularization = {
  id: string;
  membershipId: string;
  attendanceRecordId: string;
  proposedCheckIn: string | null;
  proposedCheckOut: string | null;
  proposedStatus: string | null;
  reason: string;
  status: string;
  decisionNote?: string | null;
  createdAt?: string;
  record?: {
    id: string;
    workDate: string;
    status: string;
    checkIn: string | null;
    checkOut: string | null;
  };
  membership?: { id: string; employeeNumber: string | null; name: string | null };
};

export type FieldSensitivityPolicy = {
  key: string;
  label: string;
  sensitive: boolean;
  sensitivityLevel: string;
  maskPattern: string;
  maskFirstN?: number | null;
  custom?: boolean;
};

export type EmployeeCustomFieldDefinition = {
  id: string;
  fieldKey: string;
  label: string;
  defaultSensitive: boolean;
  sensitivityLevel: string;
  maskPattern: string;
  maskFirstN: number | null;
  section: CustomFieldSection | null;
  fieldType: CustomFieldType;
  options: string[] | null;
  employeeEditable: boolean;
  requiresApproval: boolean;
};

export type CustomFieldSection =
  | "personal_basic"
  | "personal_address"
  | "personal_permanent"
  | "personal_emergency"
  | "identity"
  | "bank_account"
  | "statutory"
  | "job";

export type CustomFieldType = "text" | "number" | "date" | "dropdown" | "yes_no";

/** A placed custom field as profile pages receive it (no values). */
export type CustomFieldLayoutItem = {
  fieldKey: string;
  label: string;
  section: CustomFieldSection;
  fieldType: CustomFieldType;
  options: string[];
  employeeEditable: boolean;
  requiresApproval: boolean;
};

export type EmployeeType = {
  id: string;
  name: string;
  code?: string | null;
  description?: string | null;
  isDefault: boolean;
  createdAt?: string;
  updatedAt?: string;
};

export type Level = SalaryGrade;

export type CenterOption = {
  id: string;
  name: string;
  code: string;
  status: string;
};

export type CostCenter = CenterOption & {
  organizationId?: string;
  ownerMembershipId?: string | null;
  owner?: DepartmentHead | null;
  budgetAmount?: string | null;
  createdAt?: string;
  updatedAt?: string;
};

export type RevenueCenter = CenterOption & {
  organizationId?: string;
  ownerMembershipId?: string | null;
  owner?: DepartmentHead | null;
  createdAt?: string;
  updatedAt?: string;
};

export type CenterAssignment = {
  id: string;
  effectiveFrom: string;
  effectiveTo: string | null;
  center: CenterOption;
};

export type CenterReportRow = {
  costCenterId?: string;
  revenueCenterId?: string;
  name: string;
  code: string;
  status?: string;
  budgetAmount?: string | null;
  headcount?: number;
  payrollCost?: null;
};

export type PeopleOptions = {
  departments: Department[];
  designations: Designation[];
  salaryGrades: SalaryGrade[];
  shiftTypes?: Array<{
    id: string;
    name: string;
    code: string;
    startTime: string;
    endTime: string;
  }>;
  employeeTypes?: EmployeeType[];
  companies?: Array<{ id: string; name: string }>;
  managers?: ManagerOption[];
  costCenters?: CenterOption[];
  revenueCenters?: CenterOption[];
  businessUnits?: Array<{ id: string; name: string }>;
  legalEntities?: Array<{
    id: string;
    name: string;
    country: string;
    currency: string;
    status: string;
  }>;
};

export type LegalEntity = {
  id: string;
  name: string;
  country: string;
  currency: string;
  status: string;
  schemeCount?: number;
  assignmentCount?: number;
  createdAt?: string | null;
  updatedAt?: string | null;
};

export type StatutoryScheme = {
  id: string;
  legalEntityId: string;
  legalEntity?: { id: string; name: string; country: string } | null;
  name: string;
  schemeType: string;
  calculationRule?: {
    employeeRate?: number | null;
    employerRate?: number | null;
    wageCeiling?: number | null;
  } | null;
  eligibilityRule?: { minWage?: number | null } | null;
  status: string;
  versions?: Array<{
    id: string;
    versionLabel: string;
    effectiveFrom: string | null;
    effectiveTo: string | null;
    calculationConfig?: {
      employeeRate?: number | null;
      employerRate?: number | null;
      wageCeiling?: number | null;
    };
  }>;
  filingRequirements?: Array<{
    id: string;
    frequency: string;
    dueDay: string;
    status: string;
  }>;
};

export type FilingRequirement = {
  id: string;
  schemeId: string;
  scheme?: { id: string; name: string; legalEntityId: string } | null;
  frequency: string;
  dueDay: string;
  status: string;
};

export type FilingRecord = {
  id: string;
  requirementId: string;
  periodStart: string | null;
  periodEnd: string | null;
  dueDate: string | null;
  status: string;
  hasProof?: boolean;
  filedBy?: { id: string; name: string; email: string } | null;
  filedAt?: string | null;
  schemeName?: string | null;
  legalEntityName?: string | null;
  frequency?: string | null;
};

export type DepartmentHead = {
  id: string;
  name: string;
  title: string | null;
  employmentStatus?: string;
};

export type Department = {
  id: string;
  instanceManaged?: boolean;
  name: string;
  code?: string | null;
  description?: string | null;
  status?: string;
  headEmployeeId?: string | null;
  head?: DepartmentHead | null;
  tools?: string[];
  createdAt?: string;
  updatedAt?: string;
};

export type SalaryGrade = {
  id: string;
  name: string;
  code: string;
  rank: number;
  minAmount: number | null;
  maxAmount: number | null;
  currency: string | null;
  description: string | null;
  status: string;
};

export type Designation = {
  id: string;
  name: string;
  description?: string | null;
  departmentId?: string | null;
  isActive?: boolean;
  department?: { id: string; name: string } | null;
};

export type CompanyAddress = {
  addressLine: string;
  country: string;
  state: string | null;
  city: string | null;
  postalCode: string | null;
};

export type CompanyEntity = {
  id: string;
  organizationId: string;
  name: string;
  logoUrl: string | null;
  status: "ACTIVE" | "INACTIVE";
  parentCompanyName: string | null;
  registeredOffice: CompanyAddress | null;
  headquarters: CompanyAddress | null;
  corporate: CompanyAddress | null;
  createdAt: string;
  updatedAt: string;
};

export type CountryOption = {
  code: string;
  name: string;
  currencyCode?: string;
  defaultTimezone?: string;
  timezones?: string[];
  dialCode?: string | null;
  states: Array<string | { code: string; name: string }>;
  postalLabel: string;
  postalHint: string | null;
  postalPattern: string | null;
};

export type AdminOverview = {
  greetingName: string;
  cards: {
    totalUsers:
      | { available: false }
      | {
          available: true;
          total: number;
          active: number;
          inactive: number;
          deactivated?: number;
          addedThisMonth: number;
          href: string;
        };
    activityLogs:
      | { available: false }
      | {
          available: true;
          todayCount: number;
          latest: {
            summary: string;
            performedBy: string;
            action: string;
            timestamp: string;
          } | null;
          href: string;
        };
    systemUpdates: {
      available: true;
      latest: { title: string; publishedAt: string } | null;
      href: string;
    };
    pendingApprovals?:
      | { available: false }
      | {
          available: true;
          count: number;
          href: string;
        };
    onLeaveToday?:
      | { available: false }
      | {
          available: true;
          count: number;
          href: string;
        };
    onboarding?:
      | { available: false }
      | {
          available: true;
          count: number;
          href: string;
          items: Array<{
            id: string;
            name: string;
            role: string;
            department: string | null;
            date: string;
            progress: number;
            status: string;
            href: string;
          }>;
        };
    departments?:
      | { available: false }
      | {
          available: true;
          total: number;
          items: Array<{ id: string; name: string; count: number }>;
        };
    newJoiners?:
      | { available: false }
      | {
          available: true;
          count: number;
          href: string;
          items: Array<{
            id: string;
            name: string;
            avatarUrl?: string | null;
            title: string;
            joinedOn: string;
            href: string;
          }>;
        };
    pendingActions:
      | { available: false }
      | {
          available: true;
          count: number;
          breakdown: Array<{ label: string; count: number; href?: string }>;
          href: string;
          setupComplete?: boolean;
        };
    pendingAccessRequests: { available: false } | { available: true; count: number; href: string };
    integrations:
      | { available: false }
      | {
          available: true;
          connected: number;
          actionRequired: number;
          disconnected: number;
          items: Array<{
            id: string;
            name: string;
            status: "CONNECTED" | "ACTION_REQUIRED" | "DISCONNECTED";
            href: string;
          }>;
          href: string;
        };
  };
};

export type ExitCaseStatus =
  "draft" | "acknowledged" | "notice" | "clearance" | "settlement" | "closed";
export type ExitType = "voluntary" | "offboarding";
export type ExitFieldType =
  "text" | "textarea" | "date" | "dropdown" | "file" | "checkbox" | "number";
export type ExitFieldAppliesTo = "voluntary" | "offboarding" | "both";
export type ExitFieldVisibility = "employee" | "operations" | "both";

export type ExitFieldDefinition = {
  id: string;
  key: string;
  label: string;
  fieldType: ExitFieldType;
  appliesTo: ExitFieldAppliesTo;
  required: boolean;
  options: string[] | null;
  visibility: ExitFieldVisibility;
  isLocked: boolean;
  isActive: boolean;
  displayOrder: number;
  version: number;
};

export type ExitFieldValue = {
  id: string;
  fieldDefinitionId: string;
  definition: ExitFieldDefinition;
  valueText: string | null;
  valueNumber: number | null;
  valueDate: string | null;
  valueBool: boolean | null;
  documentId: string | null;
  document?: {
    id: string;
    title: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
  } | null;
};

export type ExitClearanceItem = {
  id: string;
  title: string;
  description?: string | null;
  required: boolean;
  status: "pending" | "done" | "waived";
  actionNote?: string | null;
  completedAt?: string | null;
};

export type ExitClearanceRun = {
  id: string;
  status: "open" | "completed";
  items: ExitClearanceItem[];
  completedAt?: string | null;
  completedByName?: string | null;
};

export type ExitClearanceTemplateItem = {
  id?: string;
  title: string;
  description?: string | null;
  required: boolean;
  displayOrder: number;
};

export type ExitClearanceTemplate = {
  id: string;
  title: string;
  description?: string | null;
  items: ExitClearanceTemplateItem[];
};

export type ExitSettlementAmounts = {
  severance?: number;
  gratuity?: number;
  pendingSalary?: number;
  leaveEncashment?: number;
  deductions?: number;
  netPayable?: number;
  currency?: string;
};

export type ExitSettlementCase = {
  id: string;
  status: "open" | "completed";
  notes?: string | null;
  amounts?: ExitSettlementAmounts | null;
  completedAt?: string | null;
  completedByName?: string | null;
  document?: { id: string; title: string; fileName: string } | null;
};

export type ExitCase = {
  id: string;
  organizationId: string;
  membershipId: string;
  exitType: ExitType;
  status: ExitCaseStatus;
  bypassedStages?: ExitCaseStatus[];
  lastWorkingDay: string | null;
  noticeStartsOn?: string | null;
  noticeApplicable: boolean;
  noticeDays: number;
  initiatedByMembershipId: string | null;
  acknowledgedByMembershipId?: string | null;
  acknowledgedAt?: string | null;
  closedByMembershipId?: string | null;
  closedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  employee?: {
    id: string;
    name: string;
    email: string;
    employeeNumber?: string | null;
    employmentStatus: string;
    department?: string | null;
    designation?: string | null;
  } | null;
  membership?: {
    id: string;
    employeeNumber?: string | null;
    employmentStatus: string;
    department?: { id: string; name: string } | null;
    designation?: { id: string; name: string } | null;
    user?: {
      firstName?: string | null;
      lastName?: string | null;
      email: string;
    } | null;
  } | null;
  initiatedBy?: {
    id: string | null;
    name?: string | null;
    user?: {
      firstName?: string | null;
      lastName?: string | null;
      email: string;
    } | null;
  } | null;
  acknowledgedBy?: {
    id: string;
    name?: string | null;
    user?: {
      firstName?: string | null;
      lastName?: string | null;
      email: string;
    } | null;
  } | null;
  closedBy?: {
    id: string;
    name?: string | null;
    user?: {
      firstName?: string | null;
      lastName?: string | null;
      email: string;
    } | null;
  } | null;
  fieldValues?: ExitFieldValue[];
  clearanceRun?: ExitClearanceRun | null;
  settlementCase?: ExitSettlementCase | null;
};

export type ExitNoticePolicyRule = {
  employeeTypeId: string;
  noticeDays: number;
  employeeTypeName?: string;
};

export type ExitNoticePolicy = {
  id?: string;
  defaultNoticeDays: number;
  rules: ExitNoticePolicyRule[];
};

export type EmployeeRequestTypeCatalogItem = {
  id: string;
  name: string;
  category: "hr_admin" | "finance" | "forms" | "other";
  description?: string | null;
  reviewerPermission: "hr" | "finance";
  attachmentRequired: boolean;
  needsAddressedTo: boolean;
  needsRequiredBy: boolean;
  needsFinancialYear: boolean;
  responseDocumentRequired: boolean;
  allowMultipleOpen: boolean;
  status: "active" | "inactive";
};

export type UnifiedMyRequestItem = {
  id: string;
  sourceType:
    | "service_request"
    | "leave"
    | "comp_off"
    | "regularization"
    | "document"
    | "profile_change"
    | "reimbursement"
    | "resignation"
    | "form16";
  sourceId: string;
  reference: string;
  category: string;
  categoryLabel: string;
  requestTypeLabel: string;
  commonStatus: "pending" | "under_review" | "approved" | "rejected" | "withdrawn";
  nativeStatus: string;
  displayStatus: string;
  submittedAt: string;
  updatedAt: string;
  assignedTo?: string | null;
  details?: string | null;
  leaveDetails?: {
    typeName: string | null;
    startDate: string;
    endDate: string;
  };
  decisionReason?: string | null;
  canWithdraw: boolean;
  canReupload?: boolean;
  hasResponseDocument: boolean;
  link?: string;
  attachmentsCount?: number;
  commentsCount?: number;
};

export type EmployeeRequestDetail = {
  id: string;
  organizationId: string;
  reference: string;
  membershipId: string;
  requestTypeId: string;
  details: string;
  addressedTo?: string | null;
  requiredBy?: string | null;
  financialYear?: string | null;
  status: "pending" | "under_review" | "approved" | "rejected" | "withdrawn";
  assignedToMembershipId?: string | null;
  decidedByUserId?: string | null;
  decidedAt?: string | null;
  decisionReason?: string | null;
  createdAt: string;
  updatedAt: string;
  requestType: EmployeeRequestTypeCatalogItem;
  assignedTo?: {
    id: string;
    user: { firstName: string; lastName: string; email: string; avatarUrl?: string | null };
  } | null;
  decidedBy?: {
    id: string;
    firstName: string;
    lastName: string;
    email: string;
  } | null;
  attachments: Array<{
    id: string;
    kind: "submission" | "comment" | "response";
    fileName: string;
    mimeType: string;
    fileSize: number;
    createdAt: string;
    uploadedBy: { id: string; firstName: string; lastName: string };
  }>;
  comments: Array<{
    id: string;
    authorUserId: string;
    body: string;
    createdAt: string;
    author: { id: string; firstName: string; lastName: string; avatarUrl?: string | null };
    attachments?: Array<{
      id: string;
      fileName: string;
      mimeType: string;
      fileSize: number;
    }>;
  }>;
  events: Array<{
    id: string;
    action: string;
    actorUserId: string;
    fromStatus?: string | null;
    toStatus?: string | null;
    metadata?: string | null;
    createdAt: string;
    actor: { id: string; firstName: string; lastName: string };
  }>;
};
