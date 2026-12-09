const assert = require("node:assert/strict");
const { test } = require("node:test");
const { reviewer, tasks } = require("./reviewer-harness.cjs");

test("unmarking all files clears only this repo and scope, without losing drafts or manual folds", () => {
  const { view, state } = reviewer(), { cx } = tasks();
  view.files = [{ path: "reviewed.js" }, { path: "pending.js" }, { path: "manual.js" }];
  view.viewed = { "reviewed.js": "fp", "pending.js": "?" };
  view.folded.add("reviewed.js"); view.folded.add("manual.js");
  view.collapsed.add("manual-dir");
  view.comments = [{ id: "draft", path: "reviewed.js", whole: true, text: "Keep this draft" }];
  const composer = view.composer = { path: "reviewed.js", whole: true };
  const other = { "other.js": "other-fingerprint" };
  state.set("reviewer.viewed", { [view.viewedKey()]: { ...view.viewed }, ":/repo:branch": other, ":/other:work": other });
  view.rebuild();
  view.unmarkAllViewed(cx);
  assert.equal(Object.keys(view.viewed).length, 0);
  assert.equal(state.get("reviewer.viewed")[view.viewedKey()], undefined);
  assert.equal(state.get("reviewer.viewed")[":/repo:branch"], other);
  assert.equal(state.get("reviewer.viewed")[":/other:work"], other);
  assert.equal(view.collapsedFile("reviewed.js"), false);
  assert.equal(view.collapsedFile("pending.js"), false);
  assert.equal(view.collapsedFile("manual.js"), true);
  assert.ok(view.collapsed.has("manual-dir"));
  assert.equal(view.comments[0].text, "Keep this draft");
  assert.equal(view.composer, composer);
  assert.ok(view.items.filter((it) => it.kind === "head").every((it) => !it.viewed));
  view.loadViewed();
  assert.equal(Object.keys(view.viewed).length, 0, "the reset survives loading persisted marks");
});

test("the reset icon appears beside the count only when files are reviewed", () => {
  const controls = [];
  const div = () => {
    const control = {}; controls.push(control);
    const chain = new Proxy({}, { get: (_target, name) => (...args) => {
      control[name] = args;
      if (name === "when" && args[0]) args[1](chain);
      return chain;
    } });
    return chain;
  };
  const { view } = reviewer({ div }), { cx } = tasks();
  view.files = [{ path: "file.js" }]; view.viewed = { "file.js": "?" };
  view.rebuild(); view.render(cx);
  const reset = controls.find((control) => control.id?.[0] === "unmark-all-reviewed");
  assert.ok(reset);
  assert.deepEqual(reset.tooltip, ["Mark all files as not reviewed"]);
  reset.on_click[0]({}, cx);
  controls.length = 0; view.render(cx);
  assert.ok(!controls.some((control) => control.id?.[0] === "unmark-all-reviewed"));
});
