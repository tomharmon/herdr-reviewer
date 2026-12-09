const assert = require("node:assert/strict");
const { test } = require("node:test");
const { reviewer, tasks } = require("./reviewer-harness.cjs");

for (const [scope, range] of [["work", ["HEAD"]], ["last", ["HEAD~1"]], ["branch", ["base"]], ["commit", ["parent", "tip"]]]) {
  test(`${scope} scope reads only the selected path in its range`, async () => {
    const calls = [], { cx, drain } = tasks();
    const { view } = reviewer({ exec: async (_cmd, args) => { calls.push(args); return { code: 0, stdout: "binary diff\n" }; } });
    view.scope = scope; view.range = range;
    view.files = [{ path: "a.js" }, { path: ":(glob)*[x].js" }]; view.open = view.files[1].path;
    await view.loadAll("test", cx); await drain();
    assert.equal(calls.length, 1);
    assert.deepEqual(Array.from(calls[0].slice(calls[0].indexOf("diff") + 1, calls[0].indexOf("--no-ext-diff"))), range);
    assert.equal(calls[0].at(-1), view.open);
    assert.ok(calls[0].includes("--literal-pathspecs"));
  });
}

for (const mode of ["single", "combined", "parts"]) test(`multi-commit ${mode} plans keep their per-file ranges`, async () => {
  const calls = [], { cx, drain } = tasks();
  const { view } = reviewer({ exec: async (_cmd, args) => { calls.push(args); return { code: 0, stdout: "binary diff\n" }; } });
  const parts = [0, 1].map((i) => ({ run: { parent: `p${i}`, tip: `t${i}`, short: `s${i}`, commits: [{ subject: `change ${i}` }] } }));
  view.scope = "commit";
  view.files = [{ path: "selected.js", binary: true }, { path: "unrelated.js" }]; view.open = "selected.js";
  view.filePlan = new Map([[view.open, mode === "parts" ? { mode, parts } : { mode, range: ["p0", "t1"] }]]);
  await view.loadAll("test", cx); await drain();
  assert.equal(calls.length, mode === "parts" ? 2 : 1);
  for (let i = 0; i < calls.length; i++) {
    const args = calls[i], at = args.indexOf("diff");
    assert.deepEqual(Array.from(args.slice(at + 1, at + 3)), mode === "parts" ? [`p${i}`, `t${i}`] : ["p0", "t1"]);
    assert.equal(args.at(-1), view.open);
  }
  if (mode === "parts") assert.equal(view.docs.get(view.open).rows.filter((row) => row.sep).length, 2);
});

for (const fresh of [true, false]) test(`${fresh ? "untracked" : "unborn"} files are read directly without git diff`, async () => {
  const { cx, drain } = tasks(), reads = [];
  const { view } = reviewer({ readTextFile: async (path) => { reads.push(path); return "one\ntwo\n"; }, exec() { assert.fail("unexpected git read"); } });
  view.hasHead = fresh; view.files = [{ path: "new.js", status: "A", fresh }];
  await view.loadAll("test", cx); await drain();
  assert.deepEqual(reads, ["/repo/new.js"]);
  assert.equal(view.files[0].add, 2);
  assert.equal(view.docs.get("new.js").rows.filter((row) => row.kind === "+").length, 2);
});

test("unreadable new files expose an error and can be retried", async () => {
  const { cx, drain } = tasks(); let reads = 0;
  const { view } = reviewer({ readTextFile: async () => { if (++reads === 1) throw new Error("unreadable"); return "now readable\n"; } });
  view.files = [{ path: "new.js", fresh: true }];
  await view.loadAll("test", cx); await drain();
  assert.equal(view.docs.get("new.js").raw, "error");
  await view.ensure("new.js", cx); await drain();
  assert.equal(reads, 2);
  assert.equal(view.docs.get("new.js").rows[1].text, "now readable");
});

test("explicit selection promotes queued nearby work even during a jump", async () => {
  const { cx, drain } = tasks(), calls = [];
  const { view } = reviewer({ exec: async (_cmd, args) => { calls.push(args.at(-1)); return { code: 0, stdout: "binary\n" }; } });
  view.files = [{ path: "first.js" }, { path: "selected.js" }]; view.rebuild();
  view.scrollToFile("selected.js");
  view.ensure("first.js", cx, false, true);
  view.ensure("selected.js", cx, false, true);
  const promise = view.ensure("selected.js", cx);
  await promise; await drain();
  assert.deepEqual(calls, ["selected.js"]);
  view.resetLoads();
});

test("nearby reads wait until native jump offsets settle", async () => {
  const { cx, timers, drain } = tasks(), calls = [];
  const { view } = reviewer({ exec: async (_cmd, args) => { calls.push(args.at(-1)); return { code: 0, stdout: "binary\n" }; } });
  view.files = [{ path: "a.js" }, { path: "b.js" }]; view.rebuild();
  view.scrollToFile("b.js"); view.render(cx);
  let y = 0;
  view.scroll.offset = () => ({ y });
  timers.shift()();
  view.loadNearby(cx); assert.equal(calls.length, 0);
  for (const offset of [10, 20, 20]) { y = offset; timers.shift()(); assert.ok(view.jump); }
  timers.shift()(); assert.equal(view.jump, null);
  view.loadNearby(cx); await drain();
  assert.ok(calls.length > 0);
});

test("edited detached comments retain their identity, snippet and origin without a full rebuild", () => {
  const { view, state } = reviewer(), { cx } = tasks();
  const original = { id: "kept", path: "outside.js", text: "Before", lines: "+saved code", from: { kind: "+", number: 2, text: "saved code" }, to: { kind: "+", number: 2, text: "saved code" }, scopeId: "commit:abc", scopeLabel: "Commit abc" };
  view.comments = [original]; view.rebuild();
  view.note = { value: () => "After", set_value() {}, focus() {} }; view.handle.focus = () => {};
  view.editComment("kept", cx);
  view.rebuild = () => assert.fail("edited comment rebuilt the diff");
  view.addComment(cx);
  const saved = state.get("reviewer.drafts")[view.draftKey()][0];
  assert.equal(saved.id, original.id); assert.equal(saved.lines, original.lines); assert.equal(saved.scopeId, original.scopeId);
  assert.equal(view.items.find((it) => it.id === "kept").text, "After");
  assert.equal(view.items.filter((it) => it.id === "kept").length, 1);
  assert.equal(view.items.find((it) => it.id === "kept").detached, true);
});

test("scroll tracking uses indexes instead of walking code rows", () => {
  const { view } = reviewer();
  view.files = [{ path: "a.js" }, { path: "b.js" }]; view.rebuild();
  view.setDoc("a.js", ["@@ -0,0 +1,1500 @@", ...Array(1500).fill("+code")], "a");
  view.scroll.offset = () => ({ y: 12000 });
  let reads = 0;
  view.items = new Proxy(view.items, { get(target, property) { if (/^\d+$/.test(String(property))) reads++; return target[property]; } });
  assert.equal(view.topFile(), "a.js"); assert.equal(view.sticky().it.path, "a.js"); assert.equal(view.mainFile(), "a.js");
  assert.ok(reads < 10, `read ${reads} logical items for one viewport`);
});

test("refresh generations share the same two I/O slots", async () => {
  const pending = [], { cx, drain } = tasks();
  const { view } = reviewer({ exec: () => new Promise((resolve) => pending.push(resolve)) });
  view.files = [{ path: "a.js" }, { path: "b.js" }, { path: "c.js" }]; view.rebuild();
  view.ensure("a.js", cx); view.ensure("b.js", cx);
  await new Promise(setImmediate);
  view.resetLoads(); view.ensure("c.js", cx);
  await new Promise(setImmediate);
  assert.equal(pending.length, 2);
  pending[0]({ code: 0, stdout: "old a\n" });
  await new Promise(setImmediate);
  assert.equal(pending.length, 3);
  assert.equal(view.reading, 2);
  pending[1]({ code: 0, stdout: "old b\n" }); pending[2]({ code: 0, stdout: "current c\n" });
  await drain();
  assert.deepEqual([...view.docs.keys()], ["c.js"]);
  assert.equal(view.reading, 0);
});
