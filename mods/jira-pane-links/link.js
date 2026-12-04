// A Cmd-click on a jira-pane quick command link types that command into the clicked
// terminal's prompt. It never presses Enter. The jira-pane status line segment draws the
// links as OSC 8 destinations of the form jira-pane://fill?t=%2Ffin.

import { hc, notify } from "herdr";

const ALLOWED = ["/fin", "/sms", "/smsc"];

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

export async function handleLink({ link, source }) {
  const keys = link.kind === "url" ? fillKeys(link.raw || link.url) : null;
  if (!keys || !source.terminal) return "pass";
  const { code } = await hc(["keys", source.terminal, ...keys]);
  if (code !== 0) notify({ title: `jira-pane-links: could not type ${keys.join("")}`, level: "error" });
  // Handled either way, so the system opener never gets a jira-pane:// link.
  return "handled";
}
