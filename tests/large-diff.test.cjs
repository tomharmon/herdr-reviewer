const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { pathToFileURL } = require("node:url");
const { test } = require("node:test");
const vm = require("node:vm");

function reviewer() {
  const lists = [], state = new Map();
  const element = () => new Proxy({}, {
    get: (_target, name) => (...args) => {
      if (name === "when" && args[0]) args[1](element());
      return element();
    },
  });
  const context = vm.createContext({
    View: class {}, div: element, svg: element, v_flex: element, h_flex: element,
    settings: () => ({}), props: () => ({}), shared: (key) => state.get(key),
    setShared: (key, value) => state.set(key, value), theme: () => ({}), palette: () => ({}),
    Scrollbar: { vertical: element },
    v_virtual_list: (id, count, sizes, key, render) => {
      assert.ok(!Array.isArray(sizes) || sizes.length <= 100_000,
        `Item sizes may contain at most 100,000 entries (got ${sizes.length})`);
      if (Array.isArray(sizes)) assert.equal(sizes.length, count);
      lists.push({ count, sizes, key, render });
      return element();
    },
  });
  const source = readFileSync(new URL("../mods/reviewer/main.js", pathToFileURL(__filename)), "utf8")
    .replace(/^import .*;\n/gm, "")
    .replace("export default class Changes", "globalThis.Changes = class Changes");
  vm.runInContext(source, context);
  const view = new context.Changes();
  Object.assign(view, {
    files: [], docs: new Map(), viewed: {}, expanded: new Set(), folded: new Set(),
    items: [], sizes: [], listItems: [], listSizes: [], listStride: 1,
    openDirs: new Set(), collapsed: new Set(), fullFiles: new Set(), closedComments: new Set(),
    comments: [], composer: null, fontSize: 13, row: 23, gutter: 30,
    scope: "work", size: { width: 1200 }, handle: { is_focused: () => false },
    scroll: { offset: () => ({ y: 0 }), viewport_size: () => ({ height: 600 }), scroll_to_item() {} },
    key: () => "test", context: "test", here: () => null, syncTab() {},
    fileList: element,
  });
  return { view, lists, state };
}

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

for (const count of [0, 1, 99_999, 100_000, 100_001, 199_996, 199_997, 225_299]) {
  test(`batching ${count} items preserves every item and its height`, () => {
    const { view } = reviewer(), total = sizedItems(view, count);
    assert.ok(view.listItems.length <= 100_000);
    let end = 0, height = 0;
    for (const batch of view.listItems) {
      assert.equal(batch.start, end);
      assert.ok(batch.end > batch.start);
      height += batch.height;
      end = batch.end;
    }
    assert.equal(end, count);
    assert.equal(height, total);
    if (count <= 100_000) assert.equal(view.listItems.length, count);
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
      assert.ok(view.listItems.length <= 100_000);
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
