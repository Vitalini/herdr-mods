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

for (const [name, c] of [
  ["a rejected link", click("jira-pane://fill?t=%2Frm")],
  ["a file link", click("jira-pane://fill?t=%2Ffin", "t7", "file")],
  ["an empty terminal", click("jira-pane://fill?t=%2Ffin", "")],
]) {
  await test(`${name} passes without an hc call`, async () => {
    reset();
    assert.equal(await handleLink(c), "pass");
    assert.deepEqual(fake.app.hc, []);
  });
}

await test("a failed hc shows one toast and still counts as handled", async () => {
  reset();
  fake.app.hcResult = { code: 1, stdout: "", stderr: "no such terminal" };
  assert.equal(await handleLink(click("jira-pane://fill?t=%2Fsmsc")), "handled");
  assert.equal(fake.app.toasts.length, 1);
  assert.match(fake.app.toasts[0].title, /could not type \/smsc/);
  assert.equal(fake.app.toasts[0].level, "error");
});

console.log(failures.length ? `FAIL ${failures.length} of ${passed + failures.length}` : `PASS ${passed} tests`);
process.exitCode = failures.length ? 1 : 0;
