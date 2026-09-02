export const ORG_DATA_EVENT = "hrms-org-data-change";

export const notifyOrgDataChanged = () => {
  window.dispatchEvent(new Event(ORG_DATA_EVENT));
};
