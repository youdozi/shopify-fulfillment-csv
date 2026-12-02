const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const test = require("node:test");
const vm = require("node:vm");

const root = path.resolve(__dirname, "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");
const browser = vm.runInNewContext(
  read("docs/converter.js") + read("docs/sample.js") + "\n({ fulfillmentCsv, sample });"
);
const example = read("examples/orders.csv");
const mapping = JSON.parse(read("examples/mapping.json"));

function compare(t, csv, layout = mapping) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "fulfillment-parity-"));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const input = path.join(directory, "orders.csv");
  const layoutFile = path.join(directory, "mapping.json");
  const output = path.join(directory, "fulfillment.csv");
  fs.writeFileSync(input, csv);
  fs.writeFileSync(layoutFile, JSON.stringify(layout));
  const cli = spawnSync("python3", [path.join(root, "fulfillment_csv.py"), input, layoutFile, output],
    { encoding: "utf8" });
  assert.ifError(cli.error);
  if (cli.status === 0) {
    const result = browser.fulfillmentCsv.convert(csv, layout);
    assert.deepEqual(Buffer.from(result.csv), fs.readFileSync(output));
    return result;
  }
  assert.equal(cli.status, 1, cli.stderr);
  assert.equal(fs.existsSync(output), false);
  const message = cli.stderr.trimEnd();
  assert.throws(() => browser.fulfillmentCsv.convert(csv, layout), { message });
  return message;
}

test("synthetic sample matches the maintained fixtures and CLI byte for byte", (t) => {
  assert.equal(browser.sample.orders, example);
  assert.equal(JSON.stringify(browser.sample.mapping), JSON.stringify(mapping));
  const result = compare(t, browser.sample.orders, browser.sample.mapping);
  assert.equal(result.csv.replaceAll("\r\n", "\n"),
    read("examples/expected-fulfillment.csv").replaceAll("\r\n", "\n"));
  assert.equal(result.items, 4);
  assert.equal(result.orders, 2);
});

const custom = [{ column: "Warehouse SKU", source: "Lineitem SKU", required: false }];
test("mapping headers agree on invalid surrogates and valid supplementary characters", (t) => {
  for (const surrogate of ["\ud800", "\udc00"]) {
    assert.equal(compare(t, example, [
      ...custom, { column: `Private marker ${surrogate}`, source: "Name", required: true },
    ]), "Mapping column 2 needs a valid Unicode output header.");
  }
  const result = compare(t, example, [{ column: "📦", source: "Name", required: true }]);
  assert.match(result.csv, /^📦\r\n/);
});

test("custom layouts preserve text, quoting, blank optional fields and physical newlines", (t) => {
  compare(t, 'Name,Lineitem quantity,Lineitem SKU\rA,00042,"first\r\n""second"""\r,1,\rB,9007199254740993,00004', [
    ...custom, { column: "Units", source: "Lineitem quantity", required: true },
  ]);
  compare(t, 'Name,Lineitem quantity,Lineitem SKU\r\nA,1,\r\nA,2,a"b\r\n', custom);
  compare(t, "Name,Lineitem quantity,Lineitem SKU,Phone,Phone\nA,1,0001,,\n", custom);
});

const [header, first, repeated, continuation, second] = example.trimEnd().split("\n");
for (const [description, csv] of [
  ["blank first order", [header, continuation]],
  ["noncontiguous order", [header, first, repeated, second, first]],
  ["conflicting Id", [header, first, repeated.replace("#DEMO-001,,", "#DEMO-001,900000002,")]],
  ["missing shipping field on the next order", [header, first, second.replace("20 Fictional Lane", "")]],
  ["missing item field on a continuation", [header, first, continuation.replace("DEMO-CARD", "")]],
  ["invalid quantity after a multiline field", [header, first.replace("Demo Block", "Demo\r\nBlock"), repeated.replace(",,2,", ",,PRIVATE_MARKER,")]],
  ["blank CSV record", [header, first, "", second]],
  ["short row", [header, first, "two,fields"]],
  ["unterminated quoted field", [header, first, '"unterminated']],
  ["trailing text after closing quote", [header, first, '"closed"x']],
  ["duplicate mapped header", [header + ",Shipping Zip"]],
  ["missing mapped header", [header.replace("Shipping Zip", "Unknown column")]],
  ["header-only file", [header]],
  ["empty file", []],
]) {
  test(`same first CLI error with no output for ${description}`, (t) => compare(t, csv.join("\n")));
}

test("oversize fields report the record's starting line", (t) => {
  compare(t, 'Name,Lineitem quantity,Lineitem SKU\nA,1,"x\n' + "𝄞".repeat(131071) + '"\n', custom);
});
