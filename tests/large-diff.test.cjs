const assert = require("node:assert/strict");
const { test } = require("node:test");
const { reviewer, tasks } = require("./reviewer-harness.cjs");

for (const split of [false, true]) test(`a multi-file diff can render more than 100,000 rows (${split ? "split" : "unified"})`, () => {
  const { view, lists, state } = reviewer();
  state.set("reviewer.split", split);
  for (let file = 0; file < 67; file++) {
    const path = `file-${file}.js`;
    view.files.push({ path, status: "A", add: 1500, del: 0 });
    view.docs.set(path, {
      rows: Array.from({ length: 1500 }, (_, i) => {
        const text = i % 200 === 0 ? "long line ".repeat(30) : "line";
        return { kind: "+", number: i + 1, text, len: text.length, spans: [{ text, cls: "" }] };
      }),
      gaps: [], unfolded: new Map(),
    });
  }
  view.comments.push({ id: "whole", path: view.files[0].path, whole: true, text: "Keep this comment visible." });
  view.rebuild();
  assert.ok(view.items.length > 100_000);
  view.render({});
  assert.equal(lists.length, 1);
  const list = lists[0], drawn = [];
  view.item = (item) => { drawn.push(item.key); return item; };
  for (let start = 0; start < list.count; start += 1000) {
    const end = Math.min(list.count, start + 1000);
    assert.equal(list.render({ start, end }).length, end - start);
  }
  assert.deepEqual(drawn, Array.from(view.items, (item) => item.key));
  assert.equal(new Set(view.listItems.map((batch) => batch.key)).size, list.count);
  assert.ok(drawn.includes("c:whole"));
  view.folded = new Set(view.files.map((file) => file.path));
  view.rebuild();
  assert.equal(view.listStride, 1);
  view.render({});
});

function sizedItems(view, count) {
  view.items = Array.from({ length: count }, (_, i) => ({ key: `n:${i}`, kind: "note", height: 20 + i % 3 }));
  view.sizes = view.items.map((item) => item.height);
  let y = 0;
  view.tops = view.sizes.map((height) => { const top = y; y += height; return top; });
  view.batchItems();
  return y;
}

for (const count of [0, 1, 9_999, 10_000, 10_001, 19_996, 19_997, 99_999, 100_000, 100_001, 199_996, 199_997, 225_299]) {
  test(`batching ${count} items preserves every item and its height`, () => {
    const { view } = reviewer(), total = sizedItems(view, count);
    assert.ok(view.listItems.length <= 10_000);
    let end = 0, height = 0;
    for (const batch of view.listItems) {
      assert.equal(batch.start, end);
      assert.ok(batch.end > batch.start);
      height += batch.height;
      end = batch.end;
    }
    assert.equal(end, count);
    assert.equal(height, total);
    if (count <= 10_000) assert.equal(view.listItems.length, count);
  });
}

test("scrolling to any member of a batch targets that row exactly", () => {
  const { view } = reviewer();
  sizedItems(view, 199_996);
  for (const row of [0, 1, 99_999, 199_995]) {
    for (const strategy of ["top", "center"]) {
      view.scroll.scroll_to_item = (index, actualStrategy) => {
        assert.equal(actualStrategy, strategy);
        assert.equal(view.listItems[index].start, row);
        assert.equal(view.listItems[index].end, row + 1);
        assert.equal(view.listSizes[index], view.sizes[row]);
      };
      view.scrollItem(row, strategy);
      assert.ok(view.listItems.length <= 10_000);
    }
  }
});

test("a batched click uses the pressed member, not the batch's first item", () => {
  const { view } = reviewer();
  sizedItems(view, 100_001);
  view.items[1] = { key: "h:second.js", kind: "head", path: "second.js", height: view.sizes[1] };
  view.batchItems();
  let clicked = null;
  view.headPress = (path) => { clicked = path; };
  view.pressDiff({ local_position: { x: 100, y: view.tops[1] + 1 } }, {}, "left");
  view.itemClick(view.listItems[0].key, {});
  assert.equal(clicked, "second.js");
  clicked = null;
  view.itemClick("b:some-other-batch", {});
  assert.equal(clicked, null);
});

test("empty and small reviews render without batching", () => {
  const { view, lists } = reviewer();
  view.rebuild();
  view.render({});
  assert.equal(lists[0].count, 0);
  view.files.push({ path: "pending.js", status: "M", add: 1, del: 1 });
  view.rebuild();
  view.render({});
  assert.equal(lists[1].count, 2);
  assert.equal(lists[1].key(0), "h:pending.js");
});

test("initial loading reads the selected file only, with a literal pathspec", async () => {
  const calls = [], { cx, drain } = tasks();
  const { view } = reviewer({ exec: async (_cmd, args) => {
    calls.push(args);
    return { code: 0, stdout: "diff --git a/z.js b/z.js\nBinary files differ\n" };
  } });
  view.files = [{ path: "a.js" }, { path: "z.js" }];
  view.open = "z.js";
  await view.loadAll("test", cx);
  await drain();
  assert.equal(calls.length, 1);
  assert.equal(calls[0].at(-1), "z.js");
  assert.ok(calls[0].includes("--literal-pathspecs"));
  assert.ok(view.docs.has("z.js"));
  assert.ok(!view.docs.has("a.js"));
});

test("repeated clicks share one read and failed reads stop showing Loading diff", async () => {
  const { cx, drain } = tasks();
  let calls = 0;
  const { view } = reviewer({ exec: async () => { calls++; throw new Error("read failed"); } });
  view.files = [{ path: "failed.js" }];
  view.rebuild();
  view.ensure("failed.js", cx);
  view.ensure("failed.js", cx);
  await drain();
  assert.equal(calls, 1);
  assert.ok(view.docs.get("failed.js").rows.some((row) => /Cannot preview/.test(row.text)));
  assert.ok(!view.items.some((it) => /Loading diff/.test(it.text)));
  view.ensure("failed.js", cx);
  await drain();
  assert.equal(calls, 2, "an explicit click retries a failed read");
});

test("saving persists a comment without rebuilding the diff or refocusing a closed editor", () => {
  const { view, state } = reviewer(), { cx, timers } = tasks();
  view.files = [{ path: "file.js" }];
  view.composer = { path: "file.js", whole: true };
  let focused = 0;
  view.note = { value: () => "A saved comment", set_value() {}, focus() { focused++; } };
  view.handle.focus = () => {};
  view.openBox(cx);
  view.rebuild = () => assert.fail("saving must not rebuild the entire diff");
  view.addComment(cx);
  const before = focused;
  for (const timer of timers) timer();
  assert.equal(focused, before);
  assert.equal(view.composer, null);
  assert.equal(state.get("reviewer.drafts")[view.draftKey()][0].text, "A saved comment");
  assert.ok(view.items.some((it) => it.kind === "comment"));
  view.itemClick(`c:${view.comments[0].id}`, cx);
  assert.equal(view.composer, null, "the queued click must not reopen the saved comment");
});

const tick = () => new Promise(setImmediate);
const deferred = () => { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

test("nearby loading is bounded and does not read distant files", async () => {
  const requests = [], { cx, drain } = tasks();
  const { view } = reviewer({ exec: async (_cmd, args) => {
    const wait = deferred(); requests.push({ path: args.at(-1), wait });
    return wait.promise;
  } });
  view.files = Array.from({ length: 100 }, (_, i) => ({ path: `file-${String(i).padStart(3, "0")}.js` }));
  view.rebuild();
  view.loadNearby(cx);
  await tick();
  assert.equal(requests.length, 2);
  assert.ok(view.loads.queue.length < 20);
  const queued = view.loads.queue.length;
  assert.ok(!view.loads.reads.has(view.files.at(-1).path));
  // A second viewport poll shares every pending request.
  view.loadNearby(cx);
  assert.equal(view.loads.queue.length, queued);
  for (let i = 0; i < requests.length; i++) {
    requests[i].wait.resolve({ code: 0, stdout: "Binary files differ\n" });
    await tick();
    assert.ok(view.loads.active <= 2);
  }
  await drain();
  assert.equal(new Set(requests.map((r) => r.path)).size, requests.length);
});

test("a refresh discards stale reads and rechecks cached files", async () => {
  const wait = deferred(), { cx, drain } = tasks();
  let calls = 0;
  const { view } = reviewer({ exec: async () => {
    calls++;
    return calls === 1 ? wait.promise : { code: 0, stdout: "Binary files differ\n" };
  } });
  view.files = [{ path: "file.js" }]; view.rebuild();
  view.ensure("file.js", cx);
  await tick();
  view.resetLoads();
  wait.resolve({ code: 0, stdout: "stale contents\n" });
  await drain();
  assert.ok(!view.docs.has("file.js"));
  view.ensure("file.js", cx); await drain();
  const doc = view.docs.get("file.js");
  view.resetLoads();
  await view.loadAll("test", cx); await drain();
  assert.equal(calls, 3);
  assert.equal(view.docs.get("file.js"), doc, "unchanged docs keep their cached layout");
});

test("nearby failures wait for a click or refresh, and a retry can succeed", async () => {
  const { cx, drain } = tasks(); let calls = 0;
  const { view } = reviewer({ exec: async () => ++calls === 1
    ? { code: 1, stderr: "unreadable" } : { code: 0, stdout: "Binary files differ\n" } });
  view.files = [{ path: "file.js" }]; view.rebuild();
  view.loadNearby(cx); await drain();
  view.loadNearby(cx); await drain();
  assert.equal(calls, 1);
  view.ensure("file.js", cx); await drain();
  assert.equal(calls, 2);
  assert.ok(!view.loads.errors.has("file.js"));
  assert.notEqual(view.docs.get("file.js").raw, "error");
});

test("arriving files reuse previous file layouts and cached measurements", () => {
  const { view } = reviewer();
  view.files = [{ path: "a.js" }, { path: "b.js" }];
  view.rebuild();
  view.setDoc("a.js", ["@@ -1 +1 @@", "+first"], "a");
  const doc = view.docs.get("a.js"), row = view.items.find((it) => it.key === "r:1:a.js");
  // Re-measuring old code would now fail. Only the new file should be visited.
  Object.defineProperty(doc, "rows", { get() { assert.fail("old rows were remeasured"); } });
  view.setDoc("b.js", ["@@ -1 +1 @@", "+second"], "b");
  assert.equal(view.items.find((it) => it.key === row.key), row);
});

test("deferred file jumps resolve their key after earlier files insert rows", () => {
  const { view } = reviewer(), { cx, timers } = tasks();
  view.files = [{ path: "a.js" }, { path: "z.js" }]; view.rebuild();
  view.scrollToFile("z.js");
  view.render(cx);
  view.setDoc("a.js", ["@@ -1 +1,100 @@", ...Array(100).fill("+new")], "a");
  view.render(cx);
  const targets = [];
  view.scroll.scroll_to_item = (index) => targets.push(view.items[view.listItems[index].start].key);
  for (const timer of timers) timer();
  assert.equal(targets.at(-1), "h:z.js");
});

for (const split of [false, true]) test(`saving an anchored comment preserves offsets and other rows (${split ? "split" : "unified"})`, () => {
  const { view, state } = reviewer(), { cx } = tasks();
  state.set("reviewer.split", split);
  view.files = [{ path: "a.js" }, { path: "b.js" }]; view.rebuild();
  view.setDoc("a.js", ["@@ -1 +1 @@", "-before", "+after"], "a");
  view.setDoc("b.js", ["@@ -1 +1 @@", "+other"], "b");
  const row = view.docs.get("a.js").rows[2];
  view.composer = { path: "a.js", from: row, to: row };
  view.note = { value: () => "Comment", set_value() {}, focus() {} }; view.handle.focus = () => {};
  view.openBox(cx);
  const before = [...view.items], editor = view.editorAt;
  view.rebuild = () => assert.fail("saving rebuilt the diff");
  view.addComment(cx);
  for (let i = 0; i < view.items.length; i++) if (i !== editor) assert.equal(view.items[i], before[i]);
  let height = 0;
  for (let i = 0; i < view.items.length; i++) { assert.equal(view.tops[i], height); height += view.sizes[i]; }
  assert.equal(view.items[editor].from, 2);
  assert.ok(view.commented.has("a.js|2"));
});
