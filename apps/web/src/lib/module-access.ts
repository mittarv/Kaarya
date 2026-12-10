/**
 * Dynamic module access helpers.
 * Gating features and side panel navigation based on an organization's enabled modules.
 */

export type ModuleLike = { id: string; enabled?: boolean };

export const isModuleEnabled = (
  modules: ReadonlyArray<ModuleLike> | undefined,
  moduleId: string,
): boolean => {
  if (!modules) return false;
  // If querying attendance, leave, or time_leave, check unified time_leave first
  if (moduleId === "attendance" || moduleId === "leave" || moduleId === "time_leave") {
    const timeLeave = modules.find((module) => module.id === "time_leave");
    if (timeLeave !== undefined) {
      return timeLeave.enabled !== false;
    }
    const att = modules.find((module) => module.id === "attendance");
    const lea = modules.find((module) => module.id === "leave");
    if (att !== undefined || lea !== undefined) {
      return att?.enabled !== false || lea?.enabled !== false;
    }
  }
  return modules.some((module) => module.id === moduleId && module.enabled !== false);
};

export const timeLeaveModuleEnabled = (modules: ReadonlyArray<ModuleLike> | undefined) =>
  isModuleEnabled(modules, "time_leave");

export const rewardsModuleEnabled = (modules: ReadonlyArray<ModuleLike> | undefined) =>
  isModuleEnabled(modules, "rewards");

export const payrollModuleEnabled = (modules: ReadonlyArray<ModuleLike> | undefined) =>
  isModuleEnabled(modules, "payroll");

export const attendanceModuleEnabled = (modules: ReadonlyArray<ModuleLike> | undefined) =>
  isModuleEnabled(modules, "attendance");

export const leaveModuleEnabled = (modules: ReadonlyArray<ModuleLike> | undefined) =>
  isModuleEnabled(modules, "leave");

export const accessModuleEnabled = (modules: ReadonlyArray<ModuleLike> | undefined) =>
  isModuleEnabled(modules, "access");

export const knowledgeModuleEnabled = (modules: ReadonlyArray<ModuleLike> | undefined) =>
  isModuleEnabled(modules, "knowledge");

export const employeesModuleEnabled = (modules: ReadonlyArray<ModuleLike> | undefined) =>
  isModuleEnabled(modules, "employees");

export const biometricModuleEnabled = (modules: ReadonlyArray<ModuleLike> | undefined) =>
  isModuleEnabled(modules, "biometric_essl");
