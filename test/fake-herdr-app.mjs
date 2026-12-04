// A fake `herdr-app` CLI for testing the move runner offline: `ls` and `do <command> <json>`
// over a window kept in the JSON file $FAKE_HERDR_STATE. Every `do` is logged in `sent`.
// State: { spaces: [{ id, name, tabs: [{ id, name, terminals: [{ terminal, pane }] }] }],
//   shown, live: [terminal], fail: { <command>: times }, seq, sent: [[command, args]] }

import { readFileSync, writeFileSync } from "node:fs";

const FILE = process.env.FAKE_HERDR_STATE;
const st = JSON.parse(readFileSync(FILE, "utf8"));
const save = () => writeFileSync(FILE, JSON.stringify(st));
const [verb, name, raw] = process.argv.slice(2);

if (verb === "ls") {
  process.stdout.write(JSON.stringify({ spaces: st.spaces }, null, 2) + "\n");
  process.exit(0);
}
if (verb !== "do") process.exit(2);

const args = JSON.parse(raw || "{}");
st.sent.push([name, args]);
const answer = (out, code = 0) => {
  save();
  process.stdout.write(JSON.stringify(out, null, 2) + "\n");
  process.exit(code);
};
const fail = (error) => answer({ error }, 1);
if (st.fail?.[name] > 0) {
  st.fail[name]--;
  fail(`${name} failed`);
}
const tabs = () => st.spaces.flatMap((s) => s.tabs);
const paneOf = (t) => tabs().flatMap((x) => x.terminals).find((x) => x.terminal === t);

switch (name) {
  case "terminal.park": {
    for (const s of st.spaces) s.tabs = s.tabs.filter((x) => !x.terminals.some((y) => y.terminal === args.terminal));
    st.spaces = st.spaces.filter((s) => s.tabs.length);
    answer({ pending: true, terminal: args.terminal });
    break;
  }
  case "space.select":
    if (!st.spaces.some((s) => s.id === args.id)) fail("no such space");
    st.shown = args.id;
    answer({ ok: true });
    break;
  case "terminal.keep": {
    if (paneOf(args.terminal)) answer({ pane: paneOf(args.terminal).pane });
    if (!st.live.includes(args.terminal)) fail(`no running terminal "${args.terminal}"`);
    const space = st.spaces.find((s) => s.id === st.shown);
    if (!space) fail("no space to keep it in");
    const n = ++st.seq;
    space.tabs.push({ id: `tbnew${n}`, name: args.terminal, terminals: [{ terminal: args.terminal, pane: `pnew${n}` }] });
    answer({ pending: true, terminal: args.terminal, pane: `pnew${n}`, tab: `tbnew${n}` });
    break;
  }
  case "tab.rename": {
    const t = tabs().find((x) => x.id === args.id);
    if (!t) fail("no such tab");
    t.name = args.name === "" ? String(st.spaces.find((s) => s.tabs.includes(t)).tabs.indexOf(t) + 1) : args.name;
    answer({ ok: true });
    break;
  }
  default:
    answer({ ok: true });
}
