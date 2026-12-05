// Stands in for the "gpui-kit", "gpui-base" and "herdr" modules so mod code runs in Node.
// `app` is the fake window. `hc` calls are recorded in `app.hc`. The mod moves tabs only through the runner (`/bin/sh -c RUNNER`);
// those runs are recorded in `app.runs`, and a sweep prints `app.failures`.

export const app = {};

export function reset({ spaces, panes, focused = null, props = null, version = "0.1.18", zoom = 1 }) {
  Object.assign(app, {
    spaces, panes, focused, props, version, zoom,
    terminals: panes.map((p) => ({ address: p.terminal, state: "live" })),
    runs: [], failures: "", toasts: [], closed: [], overlays: [], shared: new Map(),
    hc: [], hcResult: { code: 0, stdout: "", stderr: "" }, exec: null, command: null,
  });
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
export const setShared = (key, value) => { app.shared.set(key, value); return null; };
export const theme = () => new Proxy({}, { get: (_t, k) => String(k) });
export const settings = () => ({ zoom: app.zoom });
export const home = () => "/home/fake";
export const machines = () => [{ name: null, layout: "ready" }];
export const readTextFile = () => Promise.resolve(null);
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
export const svg = (path) => { const el = element(); el.node.icon = path; return el; };
export const v_flex = element;
export const h_flex = element;
export const Input = { new: element };
export const InputState = {
  new: () => ({ handlers: {}, on(ev, fn) { this.handlers[ev] = fn; }, value: () => "", focus() {} }),
};
