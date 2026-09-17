const endSentence = (value: string) => {
  const text = value.replace(/\s+/g, " ").trim();
  if (!text) {
    return text;
  }
  return /[.!?]$/.test(text) ? text : `${text}.`;
};

const ACTIVITY_VERB =
  /^(created|updated|deleted|uploaded|downloaded|approved|rejected|adjusted|sent|cancelled|canceled|deactivated|revealed|exported|added|configured|enabled|disabled|offboarded|returned|previewed|invited|removed|assigned|unassigned|changed|saved|marked)\b/i;

export const formatActivitySentence = (
  actorName: string | null | undefined,
  description: string | null | undefined,
  action?: string | null,
) => {
  const actor = (actorName || "").replace(/\s+/g, " ").trim() || "Someone";
  const raw = (description || "").replace(/\s+/g, " ").trim();
  if (!raw) {
    const fallback = (action || "made a change").replace(/[._]/g, " ").toLowerCase();
    return endSentence(`${actor} ${fallback}`);
  }
  const body = endSentence(raw);
  if (body.toLowerCase().startsWith(`${actor.toLowerCase()} `)) {
    return `${body.charAt(0).toUpperCase()}${body.slice(1)}`;
  }
  if (ACTIVITY_VERB.test(body)) {
    return `${actor} ${body.charAt(0).toLowerCase()}${body.slice(1)}`;
  }
  return `${actor} recorded: ${body.charAt(0).toUpperCase()}${body.slice(1)}`;
};
