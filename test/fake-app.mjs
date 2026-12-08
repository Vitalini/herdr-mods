// Stands in for the "gpui-kit", "gpui-base" and "herdr" modules so mod code runs in Node.
// `app` is the fake window. `hc` calls are recorded in `app.hc`. The mod moves tabs only through the runner (`/bin/sh -c RUNNER`);
// those runs are recorded in `app.runs`, and a sweep prints `app.failures`.
// `run()` and `setShared()` calls go to `app.log` in order, a command changes the window only at the next `tick()` (Herdr shows a new tab a moment later), and `readTextFile` reads real files.

import { readFile } from "node:fs/promises";

export const app = {};

export function reset({ spaces, panes, focused = null, props = null, version = "0.1.18", zoom = 1, terminals = null, home = "/home/fake" }) {
  Object.assign(app, {
    spaces, panes, focused, props, version, zoom, home,
    terminals: terminals ?? panes.map((p) => ({ address: p.terminal, state: "live" })),
    runs: [], failures: "", toasts: [], closed: [], overlays: [], shared: new Map(),
    hc: [], hcResult: { code: 0, stdout: "", stderr: "" }, exec: null, command: null, log: [], pending: [], made: 0, selectOnFocus: false,
  });
}

// Applies the commands run since the last tick.
export function tick() {
  for (const [name, args] of app.pending.splice(0)) apply(name, args);
}

function apply(name, args) {
  const spaceOf = (tab) => app.spaces.find((s) => s.tabs.some((t) => t.id === tab));
  if (name === "tab.new") {
    const space = app.spaces.find((s) => s.id === args.space);
    if (!space) return app.toasts.push({ title: `no space "${args.space}"`, level: "error" });
    const n = ++app.made;
    space.tabs.push({ id: `new${n}`, name: args.name ?? String(space.tabs.length + 1), named: !!args.name });
    app.panes.push({ pane: `pnew${n}`, tab: `new${n}`, terminal: `tnew${n}`, cwd: args.folder ?? null, title: "", program: { key: args.argv ? "program" : "shell" } });
    app.terminals.push({ address: `tnew${n}`, state: "live", argv: args.argv ?? ["/bin/zsh", "-l"] });
  } else if (name === "tab.close") {
    const space = spaceOf(args.id);
    if (!space) return;
    const gone = new Set(app.panes.filter((p) => p.tab === args.id).map((p) => p.terminal));
    space.tabs = space.tabs.filter((t) => t.id !== args.id);
    app.panes = app.panes.filter((p) => p.tab !== args.id);
    app.terminals = app.terminals.filter((t) => !gone.has(t.address));
    if (!space.tabs.length) app.spaces = app.spaces.filter((s) => s !== space);
  } else if (name === "space.select") {
    app.focused = { ...app.focused, space: args.id };
  } else if (name === "tab.select") {
    app.focused = { ...app.focused, space: spaceOf(args.id)?.id, tab: args.id };
  }
}

// herdr
export const checking = () => false;
export const props = () => app.props;
export const closeOverlay = (id) => { app.closed.push(id); return null; };
export const openOverlay = (spec) => { app.overlays.push(spec); return "o-new"; };
export const notify = (n) => { app.toasts.push(n); return "n"; };
export const focused = () => app.focused;
export const spaces = () => app.spaces;
export const panes = () => app.panes;
export const terminals = () => app.terminals;
export const updates = () => ({ app: { version: app.version } });
export const shared = (key) => app.shared.get(key) ?? null;
export const setShared = (key, value) => { app.shared.set(key, value); app.log.push(["setShared", key]); return null; };
export const run = (name, args = {}) => { app.log.push(["run", name, args]); app.pending.push([name, args]); return null; };
export const theme = () => new Proxy({}, { get: (_t, k) => String(k) });
export const settings = () => ({ zoom: app.zoom });
export const home = () => app.home;
export const appHome = () => `${app.home}/.config/herdr-app`;
export const machines = () => [{ name: null, layout: "ready" }];
// Key bindings as `keys()` gives them ({ section, keys, action }), set by a test in `app.keys`.
export const keys = () => app.keys ?? [];
export const window = () => ({ platform: "macos" });
export const layout = () => null;
export const layoutOptions = () => ({});
export const readTextFile = (path) => readFile(path, "utf8").catch(() => null);
// The next key command: a test sends it with `app.command("reopen")`.
export const nextCommand = () => new Promise((resolve) => { app.command = resolve; });
// An `hc` call, recorded in `app.hc` and answered with `app.hcResult`.
export function hc(args) {
  app.hc.push(args);
  return Promise.resolve(app.hcResult);
}
// A runner run: [mode, ...its arguments after the script].
export function exec(cmd, args, opts) {
  if (app.exec) return app.exec(cmd, args, opts);
  if (cmd !== "/bin/sh" || args[0] !== "-c" || args[2] !== "move-tab") throw new Error(`unexpected exec ${cmd} ${args}`);
  app.runs.push({ args: args.slice(3), opts });
  return Promise.resolve({ code: 0, stdout: args[3] === "sweep" ? app.failures : "", stderr: "" });
}
// The moves started, as [terminal, from, to, tab name JSON, pane name JSON].
export const moves = () => app.runs.filter((r) => r.args[0] === "move").map((r) => r.args.slice(1));

// gpui-kit / gpui-base: elements keep their text, click handler, background (a theme token name)
// and svg icon path so tests can read and click them.
function element() {
  const node = { kids: [], text: [], click: null };
  const el = new Proxy(node, {
    get(_t, key) {
      if (key === "node") return node;
      if (key === "child") return (c) => { if (c?.node) node.kids.push(c.node); else if (c != null) node.text.push(String(c)); return el; };
      if (key === "children") return (cs) => { cs.forEach((c) => el.child(c)); return el; };
      if (key === "on_click") return (fn) => { node.click = fn; return el; };
      if (key === "on_mouse_down") return (button, fn) => { (node.down ??= {})[button] = fn; return el; };
      if (key === "on_key_down") return (fn) => { node.key = fn; return el; };
      if (key === "bg") return (color) => { node.bg = color; return el; };
      if (key === "when") return (cond, fn) => (cond ? fn(el) : el);
      return () => el;
    },
  });
  return el;
}
export const textOf = (node) => [...node.text, ...node.kids.map(textOf)].join(" ");
export const findClick = (node, text) => findRow(node, text)?.click;
export const findRow = (node, text) =>
  (node.click && textOf(node).includes(text) ? node : null) ?? node.kids.map((k) => findRow(k, text)).find(Boolean);
export const iconOf = (node) => node.icon ?? node.kids.map(iconOf).find(Boolean);
export const nodesOf = (node) => [node, ...node.kids.flatMap(nodesOf)];

export class View {}
export const div = element;
export const image = (path) => { const el = element(); el.node.icon = path; return el; };
const handle = () => new Proxy({}, { get: () => () => null });
export const ScrollHandle = { new: handle };
export const Scrollbar = { new: () => element() };
export const Button = { new: () => element() };
export const svg = (path) => { const el = element(); el.node.icon = path; return el; };
export const v_flex = element;
export const h_flex = element;
export const Input = { new: (state) => { const el = element(); el.node.input = state; return el; } };
// With `app.selectOnFocus` set by a test, `focus()` selects the whole text, so the test sees whether the mod collapses it.
export const InputState = {
  new: (opts = {}) => ({
    handlers: {}, text: opts.value ?? "", range: { start: 0, end: 0 }, focused: 0,
    on(ev, fn) { this.handlers[ev] = fn; },
    value() { return this.text; },
    set_value(v) { this.text = v; this.range = { start: v.length, end: v.length }; },
    focus() { this.focused++; if (app.selectOnFocus) this.range = { start: 0, end: this.text.length }; },
    set_selected_range(r) { this.range = { ...r }; },
    selected_range() { return { ...this.range }; },
  }),
};
