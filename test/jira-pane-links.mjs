// Offline tests of the jira-pane-links mod: `node test/jira-pane-links.mjs`.
// Both exports run against the fake "herdr" module; fillKeys does not touch it.

import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import * as fake from "./fake-app.mjs";

const FAKE = new URL("./fake-app.mjs", import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "herdr") return { url: FAKE, shortCircuit: true };
    return next(specifier, context);
  },
});
const { fillKeys, handleLink } = await import("../mods/jira-pane-links/link.js");

let passed = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    passed++;
  } catch (err) {
    failures.push(name);
    console.log(`FAIL ${name}\n  ${String(err?.message ?? err).split("\n").join("\n  ")}`);
  }
}

// ---- fillKeys ----

await test("the three commands give their keys", () => {
  assert.deepEqual(fillKeys("jira-pane://fill?t=%2Ffin"), ["/", "f", "i", "n"]);
  assert.deepEqual(fillKeys("jira-pane://fill?t=%2Fsms"), ["/", "s", "m", "s"]);
  assert.deepEqual(fillKeys("jira-pane://fill?t=%2Fsmsc"), ["/", "s", "m", "s", "c"]);
});

await test("lowercase percent-encoding is accepted", () => {
  assert.deepEqual(fillKeys("jira-pane://fill?t=%2ffin"), ["/", "f", "i", "n"]);
});

for (const raw of [
  "jira-pane://fill?t=%2Frm",
  "jira-pane://fill?t=%2Ffin%0A",
  "jira-pane://fill?t=%2Ffin%20x",
  "jira-pane://fill?t=fin",
  "jira-pane://fill?t=",
  "jira-pane://fill?t=%2Ffin&t=%2Fsms",
  "jira-pane://fill?t=%2Ffin&x=1",
  "jira-pane://fill?x=1&t=%2Ffin",
  "jira-pane://fill",
  "jira-pane://other?t=%2Ffin",
  "jira-pane://fill/x?t=%2Ffin",
  "https://jira-pane.invalid/fill?t=%2Ffin",
  "jira-pane://fill?t=%E0%A4%A",
  "not a url",
  "",
]) {
  await test(`rejects ${JSON.stringify(raw)}`, () => assert.equal(fillKeys(raw), null));
}

// ---- decoding edge cases ----

await test("an unencoded slash or encoded letters decode to the same command", () => {
  assert.deepEqual(fillKeys("jira-pane://fill?t=/fin"), ["/", "f", "i", "n"]);
  assert.deepEqual(fillKeys("jira-pane://fill?t=%2F%73ms"), ["/", "s", "m", "s"]);
});

for (const raw of [
  "jira-pane://fill?t=%2Ffin+",
  "jira-pane://fill?t=+%2Ffin",
  "jira-pane://fill?t=%252Ffin",
  "jira-pane://fill?t=%2FFIN",
  "jira-pane://fill?t=%2Ffin ",
  "jira-pane://fill?t=%2Ffin%09",
  "jira-pane://fill?t=%2Ffin%0D",
  "jira-pane://fill?t=%2Ffin#x",
  "JIRA-PANE://fill?t=%2Ffin",
  " jira-pane://fill?t=%2Ffin",
]) {
  await test(`rejects ${JSON.stringify(raw)}`, () => assert.equal(fillKeys(raw), null));
}

// ---- handleLink ----

const click = (raw, terminal = "t7", kind = "url") => ({
  link: { kind, raw, url: raw },
  source: { terminal, machine: null, cwd: null, pane: "p1", tab: "tab1", space: "s1" },
});
const reset = () => fake.reset({ spaces: [], panes: [] });

await test("a valid link types the command into the clicked terminal, without Enter", async () => {
  reset();
  assert.equal(await handleLink(click("jira-pane://fill?t=%2Ffin")), "handled");
  assert.deepEqual(fake.app.hc, [["keys", "t7", "/", "f", "i", "n"]]);
  assert.ok(!fake.app.hc[0].includes("enter"));
  assert.deepEqual(fake.app.toasts, []);
});

await test("a remote terminal id is passed through unchanged", async () => {
  reset();
  await handleLink(click("jira-pane://fill?t=%2Fsms", "mini/t3"));
  assert.deepEqual(fake.app.hc, [["keys", "mini/t3", "/", "s", "m", "s"]]);
});

await test("raw is preferred over url", async () => {
  reset();
  const c = click("jira-pane://fill?t=%2Fsms");
  c.link.url = "jira-pane://fill?t=%2Ffin";
  await handleLink(c);
  assert.deepEqual(fake.app.hc, [["keys", "t7", "/", "s", "m", "s"]]);
});

for (const [name, c] of [
  ["a file link", click("jira-pane://fill?t=%2Ffin", "t7", "file")],
  ["an https link", click("https://jira-pane.invalid/fill?t=%2Ffin")],
]) {
  await test(`${name} passes without an hc call`, async () => {
    reset();
    assert.equal(await handleLink(c), "pass");
    assert.deepEqual(fake.app.hc, []);
    assert.deepEqual(fake.app.toasts, []);
  });
}

// A jira-pane link that is not a command must never reach the system opener.
for (const [name, c, body] of [
  ["a rejected command", click("jira-pane://fill?t=%2Frm"), /Not a jira-pane quick command/],
  ["another jira-pane link", click("jira-pane://other?t=%2Ffin"), /Not a jira-pane quick command/],
  ["an uppercase scheme", click("JIRA-PANE://fill?t=%2Ffin"), /Not a jira-pane quick command/],
  ["an empty terminal", click("jira-pane://fill?t=%2Ffin", ""), /No terminal/],
]) {
  await test(`${name} is handled with a warning and no hc call`, async () => {
    reset();
    assert.equal(await handleLink(c), "handled");
    assert.deepEqual(fake.app.hc, []);
    assert.equal(fake.app.toasts.length, 1);
    assert.equal(fake.app.toasts[0].level, "warning");
    assert.match(fake.app.toasts[0].body, body);
  });
}

await test("a failed hc shows one error toast with hc's message and still counts as handled", async () => {
  reset();
  fake.app.hcResult = { code: 3, stdout: "", stderr: '{"error":{"kind":"not_found","message":"no terminal \\"t7\\""}}\n' };
  assert.equal(await handleLink(click("jira-pane://fill?t=%2Fsmsc")), "handled");
  assert.equal(fake.app.toasts.length, 1);
  assert.equal(fake.app.toasts[0].title, "Jira pane links");
  assert.equal(fake.app.toasts[0].level, "error");
  assert.equal(fake.app.toasts[0].body, 'Could not type /smsc: no terminal "t7"');
});

await test("a non-JSON hc error shows its first line", async () => {
  reset();
  fake.app.hcResult = { code: 1, stdout: "", stderr: "boom\nmore" };
  await handleLink(click("jira-pane://fill?t=%2Ffin"));
  assert.equal(fake.app.toasts[0].body, "Could not type /fin: boom");
});

await test("a rejected hc call shows one error toast and still counts as handled", async () => {
  reset();
  fake.app.hcResult = Promise.reject(new Error("hc not installed"));
  fake.app.hcResult.catch(() => {});
  assert.equal(await handleLink(click("jira-pane://fill?t=%2Ffin")), "handled");
  assert.equal(fake.app.toasts.length, 1);
  assert.equal(fake.app.toasts[0].body, "Could not type /fin: hc not installed");
});

console.log(failures.length ? `FAIL ${failures.length} of ${passed + failures.length}` : `PASS ${passed} tests`);
process.exitCode = failures.length ? 1 : 0;
