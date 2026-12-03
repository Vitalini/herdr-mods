// Stands in for the "gpui-kit", "gpui-base" and "herdr" modules so mod code runs in Node.
// `app` is the fake window: its spaces, panes and terminals change when the mod runs
// terminal.park / space.select / terminal.keep through `herdr-app do`.

export const app = {};

export function reset({ spaces, panes, focused = null, props = null, version = "0.1.18" }) {
  Object.assign(app, {
    spaces, panes, focused, props, version,
    terminals: panes.map((p) => ({ address: p.terminal, state: "live" })),
    shown: null, sent: [], toasts: [], closed: [], overlays: [], shared: new Map(), seq: 0, fail: {},
  });
}

function command(name, args) {
  app.sent.push([name, args]);
  if (app.fail[name] > 0) {
    app.fail[name]--;
    throw new Error(`${name} failed`);
  }
  if (name === "terminal.park") {
    const pane = app.panes.find((p) => p.terminal === args.terminal);
    app.panes = app.panes.filter((p) => p !== pane);
    for (const s of app.spaces) s.tabs = s.tabs.filter((t) => t.id !== pane.tab);
    app.spaces = app.spaces.filter((s) => s.tabs.length);
  } else if (name === "space.select") {
    app.shown = args.id;
  } else if (name === "terminal.keep") {
    const id = `new${++app.seq}`;
    app.spaces.find((s) => s.id === app.shown).tabs.push({ id, name: args.terminal, named: false });
    app.panes.push({ pane: `p-${id}`, tab: id, terminal: args.terminal, name: null });
  } else if (name === "tab.rename") {
    const t = app.spaces.flatMap((s) => s.tabs).find((t) => t.id === args.id);
    Object.assign(t, { name: args.name, named: args.name !== "" });
  }
  return {};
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
export async function exec(cmd, args) {
  if (cmd !== "herdr-app" || args[0] !== "do") throw new Error(`unexpected exec ${cmd} ${args}`);
  return { code: 0, stdout: JSON.stringify(command(args[1], JSON.parse(args[2]))), stderr: "" };
}

// gpui-kit / gpui-base: elements keep their text and click handlers so tests can read and click them.
function element() {
  const node = { kids: [], text: [], click: null };
  const el = new Proxy(node, {
    get(_t, key) {
      if (key === "node") return node;
      if (key === "child") return (c) => { if (c?.node) node.kids.push(c.node); else if (c != null) node.text.push(String(c)); return el; };
      if (key === "children") return (cs) => { cs.forEach((c) => el.child(c)); return el; };
      if (key === "on_click") return (fn) => { node.click = fn; return el; };
      if (key === "when") return (cond, fn) => (cond ? fn(el) : el);
      return () => el;
    },
  });
  return el;
}
export const textOf = (node) => [...node.text, ...node.kids.map(textOf)].join(" ");
export const findClick = (node, text) =>
  (node.click && textOf(node).includes(text) ? node.click : null) ?? node.kids.map((k) => findClick(k, text)).find(Boolean);

export class View {}
export const div = element;
export const svg = element;
export const v_flex = element;
export const h_flex = element;
export const Input = { new: element };
export const InputState = {
  new: () => ({ handlers: {}, on(ev, fn) { this.handlers[ev] = fn; }, value: () => "", focus() {} }),
};
