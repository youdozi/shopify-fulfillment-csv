const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const test = require("node:test");
const vm = require("node:vm");

const scripts = ["converter.js", "sample.js", "app.js"].map((file) =>
  fs.readFileSync(path.join(__dirname, "../docs", file), "utf8")
).join("\n");
const orders = fs.readFileSync(path.join(__dirname, "../examples/orders.csv"), "utf8");
const layout = (column) => JSON.stringify([{ column, source: "Name", required: true }]);
const bytes = (value) => new TextEncoder().encode(value);
function pendingRead() {
  let resolve;
  const promise = new Promise((finish) => { resolve = finish; });
  return { promise, resolve };
}

function control() {
  const handlers = new Map();
  return {
    addEventListener: (type, handler) => handlers.set(type, handler),
    fire: (type, target) => handlers.get(type)({ target, preventDefault() {} }),
    setAttribute() {},
    removeAttribute(name) { delete this[name]; },
    add() {},
    classList: { add() {}, remove() {} },
    parentElement: { dataset: {} },
  };
}

function workflow() {
  const row = () => {
    const fields = new Map(["legend", "button", "textarea", "select", "input"].map((tag) => [tag, control()]));
    // Textarea values use LF in the browser, regardless of the assigned line endings.
    let value;
    Object.defineProperty(fields.get("textarea"), "value", {
      get: () => value,
      set: (text) => { value = text.replace(/\r\n?/g, "\n"); },
    });
    return { querySelector: (tag) => fields.get(tag) };
  };
  const controls = new Map();
  const get = (id) => {
    if (!controls.has(id)) controls.set(id, control());
    return controls.get(id);
  };
  const example = { name: "layout", checked: true };
  const custom = { name: "layout", get checked() { return !example.checked; } };
  const form = get("workflow");
  form.querySelector = (selector) => selector === '[value="custom"]' ? custom : example;
  const columns = get("mapping-columns");
  columns.replaceChildren = () => { columns.children = []; };
  columns.append = (child) => columns.children.push(child);
  const downloads = new Map();
  let nextUrl = 0;
  vm.runInNewContext(scripts, {
    document: { getElementById: get, createElement: row },
    URL: {
      createObjectURL(blob) {
        const url = `blob:${++nextUrl}`;
        downloads.set(url, blob);
        return url;
      },
      revokeObjectURL: (url) => downloads.delete(url),
    },
    Blob, TextDecoder, Option: class {},
  });
  return {
    get,
    chooseLayout(useCustom) {
      example.checked = !useCustom;
      form.fire("change", useCustom ? custom : example);
    },
    chooseFile(id, name, content) {
      const input = get(id);
      input.files = [{ name, arrayBuffer: () => typeof content === "function" ? content() : bytes(content) }];
      return input.fire("change", input);
    },
    validate: () => form.fire("submit", form),
    downloadedText: () => downloads.get(get("download").href).text(),
  };
}

test("late custom JSON success and failure keep a completed sample download", async () => {
  for (const json of [layout("Reference"), "invalid JSON"]) {
    const app = workflow();
    app.chooseLayout(true);
    const pending = pendingRead();
    const importing = app.chooseFile("mapping-file", "mapping.json", () => pending.promise);
    app.get("use-sample").fire("click");
    const link = app.get("download");
    const originalHref = link.href;
    assert.equal(link.hidden, false);
    pending.resolve(bytes(json));
    await importing;
    assert.equal(link.hidden, false);
    assert.equal(link.href, originalHref);
    assert.equal(link.download, "sample-fulfillment.csv");
    assert.match(await app.downloadedText(), /^demo_order,/);
    assert.match(app.get("result-detail").textContent, /Synthetic sample.*Example mapping/);
    app.chooseLayout(true);
    assert.equal(link.hidden, true);
    assert.equal(app.get("validate").disabled, json === "invalid JSON");
  }
});

test("a pending import invalidates custom output and blocks validation until it loads", async () => {
  const app = workflow();
  app.chooseLayout(true);
  app.chooseFile("orders-file", "orders.csv", orders);
  await app.chooseFile("mapping-file", "initial.json", layout("Initial"));
  app.validate();
  await new Promise(setImmediate);
  const link = app.get("download");
  assert.equal(link.hidden, false);

  const replacement = pendingRead();
  const importing = app.chooseFile("mapping-file", "replacement.json", () => replacement.promise);
  assert.equal(link.hidden, true);
  assert.equal(app.get("validate").disabled, true);
  replacement.resolve(bytes(layout("Replacement")));
  await importing;
  assert.equal(link.hidden, true);
  assert.equal(app.get("validate").disabled, false);
  app.validate();
  await new Promise(setImmediate);
  assert.match(await app.downloadedText(), /^Replacement\r\n/);
});

test("an example conversion survives late JSON completion and identifies its input and layout", async () => {
  const app = workflow();
  app.chooseLayout(true);
  const mappingRead = pendingRead();
  const importing = app.chooseFile("mapping-file", "mapping.json", () => mappingRead.promise);
  app.chooseLayout(false);
  const orderRead = pendingRead();
  app.chooseFile("orders-file", "<b>batch</b>.csv", () => orderRead.promise);
  app.validate();
  mappingRead.resolve(bytes(layout("Reference")));
  await importing;
  orderRead.resolve(bytes(orders));
  await new Promise(setImmediate);

  assert.equal(app.get("download").hidden, false);
  assert.equal(app.get("orders-status").textContent, "Selected CSV: <b>batch</b>.csv");
  assert.equal(app.get("download").download, "example-fulfillment.csv");
  assert.equal(app.get("result").textContent, "CSV format checks passed.");
  assert.match(app.get("result-detail").textContent, /^<b>batch<\/b>\.csv · Example mapping/);
  assert.match(await app.downloadedText(), /^demo_order,/);

  app.chooseLayout(true);
  app.validate();
  await new Promise(setImmediate);
  assert.equal(app.get("download").download, "fulfillment.csv");
  assert.match(app.get("result-detail").textContent, /Custom mapping/);
  assert.match(await app.downloadedText(), /^Reference\r\n/);
});

test("imported output headers preserve uniform line endings through edits and mixed bytes while untouched", async () => {
  const app = workflow();
  app.chooseLayout(true);
  app.chooseFile("orders-file", "orders.csv", orders);
  for (const [header, edited] of [
    ["Warehouse\r\nRef\r\nID", "Warehouse\r\nRef\r\nID"],
    ["Warehouse\rRef\rID", "Warehouse\rRef\rID"],
    ["Warehouse\nRef\nID", "Warehouse\nRef\nID"],
    ["Warehouse\r\nRef\nID", "Warehouse\nRef\nID"],
  ]) {
    await app.chooseFile("mapping-file", "mapping.json", layout(header));
    app.validate();
    await new Promise(setImmediate);
    assert.equal((await app.downloadedText()).startsWith(`"${header}"\r\n`), true);

    const field = app.get("mapping-columns").children[0].querySelector("textarea");
    field.value = "x" + field.value;
    app.get("mapping-columns").fire("input", field);
    app.validate();
    await new Promise(setImmediate);
    assert.equal((await app.downloadedText()).startsWith(`"x${edited}"\r\n`), true);
  }
});
