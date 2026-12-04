// A Cmd-click on a jira-pane quick command link types that command into the clicked
// terminal's prompt. It never presses Enter. The jira-pane status line segment draws the
// links as OSC 8 destinations of the form jira-pane://fill?t=%2Ffin.

import { hc, notify } from "herdr";

const ALLOWED = ["/fin", "/sms", "/smsc"];
const TITLE = "Jira pane links";

// The keys to type for a link destination, or null when the link is not an allowed command.
// A strict pattern instead of `new URL`: one `t` parameter, nothing else, the same in any JS runtime.
export function fillKeys(raw) {
  const m = /^jira-pane:\/\/fill\?t=([^&#]*)$/.exec(raw);
  if (!m) return null;
  let cmd;
  try {
    cmd = decodeURIComponent(m[1]);
  } catch {
    return null;
  }
  return ALLOWED.includes(cmd) ? [...cmd] : null;
}

// The first line of hc's error: its JSON `error.message`, or the raw text.
function hcError({ stderr, stdout }) {
  const text = (stderr || stdout || "").trim();
  const line = text.split("\n")[0].slice(0, 200) || "hc failed";
  try {
    return JSON.parse(text).error.message || line;
  } catch {
    return line;
  }
}

export async function handleLink({ link, source }) {
  const raw = link.kind === "url" ? link.raw || link.url : "";
  if (!/^jira-pane:/i.test(raw)) return "pass";
  // From here on the link is ours: always "handled", so the system opener never gets it.
  const keys = fillKeys(raw);
  if (!keys || !source.terminal) {
    notify({ title: TITLE, body: keys ? "No terminal to type into." : "Not a jira-pane quick command.", level: "warning" });
    return "handled";
  }
  const cmd = keys.join("");
  try {
    const res = await hc(["keys", source.terminal, ...keys]);
    if (res.code !== 0) notify({ title: TITLE, body: `Could not type ${cmd}: ${hcError(res)}`, level: "error" });
  } catch (err) {
    notify({ title: TITLE, body: `Could not type ${cmd}: ${err?.message ?? err}`, level: "error" });
  }
  return "handled";
}
