(() => {
  const get = (id) => document.getElementById(id);
  const form = get("workflow");
  const orders = get("orders-file");
  const mappingFile = get("mapping-file");
  const columns = get("mapping-columns");
  const validate = get("validate");
  const download = get("download");
  const result = get("result");
  const detail = get("result-detail");
  const mappingStatus = get("mapping-status");
  const custom = form.querySelector('[value="custom"]');
  const originalHeaders = new WeakMap();
  const firstColumn = { column: "", source: "Name", required: true };
  let selection;
  let outputUrl;
  let conversionVersion = 0;
  let importVersion = 0;
  let importState = "";

  function showResult(kind, message, next = "") {
    result.parentElement.dataset.kind = kind;
    result.textContent = message;
    detail.textContent = next;
  }

  function invalidate() {
    conversionVersion += 1;
    if (outputUrl) URL.revokeObjectURL(outputUrl);
    outputUrl = undefined;
    download.removeAttribute("href");
    download.hidden = true;
    showResult("", "");
    validate.classList.add("primary");
    validate.textContent = "Validate CSV";
    validate.disabled = !selection || (custom.checked && Boolean(importState));
  }

  function updateLayout() {
    get("custom-editor").hidden = !custom.checked;
    get("example-help").hidden = custom.checked;
    invalidate();
  }

  function updateRows() {
    const rows = [...columns.children];
    for (const [index, row] of rows.entries()) {
      row.querySelector("legend").textContent = `Output column ${index + 1}`;
      const remove = row.querySelector("button");
      remove.setAttribute("aria-label", `Remove output column ${index + 1}`);
      remove.disabled = rows.length === 1;
    }
  }

  function addColumn(entry) {
    const row = document.createElement("fieldset");
    row.className = "mapping-row";
    row.innerHTML = `
      <legend></legend>
      <div class="mapping-fields">
        <label>Output header<textarea rows="1"></textarea></label>
        <label>Shopify field<select></select></label>
        <label class="required"><input type="checkbox"> Must have a value</label>
        <button type="button" class="remove">Remove</button>
      </div>`;
    const header = row.querySelector("textarea");
    header.value = entry.column;
    originalHeaders.set(header, entry.column);
    const source = row.querySelector("select");
    for (const [key, label] of fulfillmentCsv.fields) {
      source.add(new Option(label, key));
    }
    source.value = entry.source;
    row.querySelector("input").checked = entry.required;
    row.querySelector("button").addEventListener("click", () => {
      const neighbor = row.nextElementSibling || row.previousElementSibling;
      row.remove();
      updateRows();
      editMapping();
      neighbor.querySelector("textarea").focus();
    });
    columns.append(row);
    return header;
  }

  function setColumns(mapping) {
    columns.replaceChildren();
    for (const entry of mapping) addColumn(entry);
    updateRows();
  }

  function readHeader(header) {
    const original = originalHeaders.get(header);
    const value = header.value;
    if (original === undefined) return value;
    if (value === original.replace(/\r\n?/g, "\n")) return original;

    const breaks = original.match(/\r\n?|\n/g);
    if (breaks?.every((lineBreak) => lineBreak === breaks[0])) {
      return value.replaceAll("\n", breaks[0]);
    }
    return value;
  }

  function getMapping() {
    if (!custom.checked) return sample.mapping;
    return [...columns.children].map((row) => {
      return {
        column: readHeader(row.querySelector("textarea")),
        source: row.querySelector("select").value,
        required: row.querySelector("input").checked,
      };
    });
  }

  function editMapping() {
    importVersion += 1;
    importState = "";
    mappingStatus.textContent = "";
    invalidate();
  }

  async function readUtf8(file, message) {
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
    } catch {
      throw new fulfillmentCsv.ConversionError(message);
    }
  }

  async function runConversion() {
    if (!selection || (custom.checked && importState)) return;
    invalidate();
    const version = conversionVersion;
    const file = selection;
    const usingExample = !custom.checked;
    const mapping = getMapping();
    validate.textContent = "Validating…";
    validate.disabled = true;
    try {
      fulfillmentCsv.validateMapping(mapping);
      const csv = file === sample ? sample.orders :
        await readUtf8(file, "Choose a readable CSV saved as UTF-8.");
      if (version !== conversionVersion) return;
      const output = fulfillmentCsv.convert(csv, mapping);
      outputUrl = URL.createObjectURL(new Blob([output.csv], { type: "text/csv;charset=utf-8" }));
      download.href = outputUrl;
      download.download = file === sample ? "sample-fulfillment.csv" :
        usingExample ? "example-fulfillment.csv" : "fulfillment.csv";
      download.hidden = false;
      validate.classList.remove("primary");
      const items = `${output.items} line ${output.items === 1 ? "item" : "items"}`;
      const orderCount = `${output.orders} ${output.orders === 1 ? "order" : "orders"}`;
      const inputName = file === sample ? "Synthetic sample" : file.name;
      const layout = usingExample ? "Example mapping" : "Custom mapping";
      showResult("success", "CSV format checks passed.",
        `${inputName} · ${layout}. ${items} across ${orderCount}.`);
    } catch (error) {
      if (version !== conversionVersion) return;
      const message = error instanceof fulfillmentCsv.ConversionError ? error.message : "Could not convert the file.";
      const next = message.startsWith("row 1,") ? "Check the export headers or choose a mapping that matches your CSV." :
        message.startsWith("row ") ? "Check the indicated line in the CSV, then choose the corrected file." :
        message.startsWith("Mapping ") ? "Update the custom mapping and validate again." : "";
      showResult("error", message, next);
    } finally {
      if (version === conversionVersion) {
        validate.disabled = false;
        validate.textContent = "Validate CSV";
      }
    }
  }

  get("choose-orders").addEventListener("click", () => orders.click());
  orders.addEventListener("change", () => {
    if (!orders.files.length) return;
    selection = orders.files[0];
    orders.value = "";
    get("orders-status").textContent = `Selected CSV: ${selection.name}`;
    invalidate();
  });
  get("use-sample").addEventListener("click", () => {
    selection = sample;
    form.querySelector('[value="example"]').checked = true;
    get("orders-status").textContent = "Synthetic sample selected.";
    updateLayout();
    runConversion();
  });
  form.addEventListener("change", (event) => {
    if (event.target.name === "layout") updateLayout();
  });
  get("import-mapping").addEventListener("click", () => mappingFile.click());
  mappingFile.addEventListener("change", async () => {
    const file = mappingFile.files[0];
    if (!file) return;
    mappingFile.value = "";
    const version = ++importVersion;
    importState = "reading";
    mappingStatus.textContent = "Reading mapping…";
    if (custom.checked) invalidate();
    try {
      const text = await readUtf8(file, "Choose a readable mapping file saved as UTF-8.");
      if (version !== importVersion) return;
      const mapping = fulfillmentCsv.validateMapping(JSON.parse(text));
      setColumns(mapping);
      importState = "";
      mappingStatus.textContent = "Mapping loaded. Review the columns below.";
    } catch (error) {
      if (version !== importVersion) return;
      importState = "error";
      const message = error instanceof fulfillmentCsv.ConversionError ? error.message : "Choose a valid mapping JSON file.";
      mappingStatus.textContent = `${message} Open a corrected file or edit the columns below.`;
    }
    if (custom.checked) invalidate();
  });
  columns.addEventListener("input", editMapping);
  get("add-column").addEventListener("click", () => {
    const header = addColumn(firstColumn);
    updateRows();
    editMapping();
    header.focus();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!validate.disabled) runConversion();
  });
  get("clear-workflow").addEventListener("click", () => {
    form.reset();
    selection = undefined;
    get("orders-status").textContent = "No CSV selected.";
    setColumns([firstColumn]);
    editMapping();
    updateLayout();
    get("choose-orders").focus();
  });

  setColumns([firstColumn]);
  updateLayout();
  form.hidden = false;
})();
