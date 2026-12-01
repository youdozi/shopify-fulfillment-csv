const fulfillmentCsv = (() => {
  const orderFields = new Map([
    ["Name", "Order number"], ["Id", "Order ID"], ["Shipping Method", "Shipping method"],
    ["Shipping Name", "Recipient name"], ["Shipping Street", "Shipping street"],
    ["Shipping Address1", "Address line 1"], ["Shipping Address2", "Address line 2"],
    ["Shipping Company", "Company"], ["Shipping City", "City"], ["Shipping Zip", "Postal code"],
    ["Shipping Province", "State or province code"], ["Shipping Province Name", "State or province name"],
    ["Shipping Country", "Country"], ["Shipping Phone", "Shipping phone"],
  ]);
  const fields = new Map([
    ...orderFields, ["Lineitem quantity", "Item quantity"], ["Lineitem name", "Item name"],
    ["Lineitem SKU", "Item SKU"],
  ]);
  const quantityField = "Lineitem quantity";
  const trim = (value) => value.replace(/^[\p{White_Space}\u001c-\u001f]+|[\p{White_Space}\u001c-\u001f]+$/gu, "");

  class ConversionError extends Error {}

  function validateMapping(mapping) {
    if (!Array.isArray(mapping) || !mapping.length) {
      throw new ConversionError("The mapping needs at least one output column.");
    }
    const headers = new Set();
    for (const [index, entry] of mapping.entries()) {
      const location = `Mapping column ${index + 1}`;
      if (!entry || typeof entry !== "object" || Object.keys(entry).length !== 3 ||
          !["column", "source", "required"].every((key) => Object.hasOwn(entry, key))) {
        throw new ConversionError(`${location} needs a column, source and required setting.`);
      }
      if (typeof entry.column !== "string" || !trim(entry.column) || headers.has(entry.column)) {
        throw new ConversionError(`${location} needs a nonblank, unique output header.`);
      }
      if (/\p{Surrogate}/u.test(entry.column)) {
        throw new ConversionError(`${location} needs a valid Unicode output header.`);
      }
      if (!fields.has(entry.source)) {
        throw new ConversionError(`${location} needs a supported Shopify field.`);
      }
      if (typeof entry.required !== "boolean") {
        throw new ConversionError(`${location} needs a true or false required setting.`);
      }
      headers.add(entry.column);
    }
    return mapping;
  }

  // Match Python's strict CSV reader, including literal quotes in unquoted fields.
  function* readRecords(csv) {
    let line = 1;
    let row = 1;
    let record = [];
    let field = "";
    let length = 0;
    let state = "start";
    function finishField() {
      record.push(field);
      field = "";
      length = 0;
      state = "start";
    }
    function append(value, count = 1) {
      length += count;
      if (length > 131072) throw new ConversionError(`row ${row}: malformed CSV record`);
      field += value;
    }
    for (const character of csv.matchAll(/\r\n|[\s\S]/gu)) {
      const token = character[0];
      const newline = token[0] === "\r" || token === "\n";
      if (state === "quoted") {
        if (token === '"') state = "closed";
        else append(token, newline ? token.length : 1);
      } else if (state === "closed" && token === '"') {
        append('"');
        state = "quoted";
      } else if (newline) {
        if (state !== "start" || record.length) finishField();
        yield { row, record };
        record = [];
        row = line + 1;
      } else if (token === ",") {
        finishField();
      } else if (state === "closed") {
        throw new ConversionError(`row ${row}: malformed CSV record`);
      } else if (state === "start" && token === '"') {
        state = "quoted";
      } else {
        state = "unquoted";
        append(token);
      }
      if (newline) line += 1;
    }
    if (state === "quoted") throw new ConversionError(`row ${row}: malformed CSV record`);
    if (state !== "start" || record.length) {
      finishField();
      yield { row, record };
    }
  }

  function writeRecord(values) {
    return values.map((value) => /[",\r\n]/.test(value) || (values.length === 1 && value === "")
      ? `"${value.replaceAll('"', '""')}"`
      : value).join(",") + "\r\n";
  }

  function convert(csv, mapping) {
    validateMapping(mapping);
    const records = readRecords(csv);
    const header = records.next().value?.record;
    if (!header?.length) throw new ConversionError("row 1: missing CSV header");
    const sources = new Set(["Name", quantityField, ...mapping.map((entry) => entry.source)]);
    if (header.includes("Id")) sources.add("Id");
    const positions = new Map();
    const orderSources = [];
    for (const source of [...sources].sort()) {
      const position = header.indexOf(source);
      if (position === -1) throw new ConversionError(`row 1, column ${source}: missing header`);
      if (position !== header.lastIndexOf(source)) {
        throw new ConversionError(`row 1, column ${source}: ambiguous header`);
      }
      positions.set(source, position);
      if (orderFields.has(source)) orderSources.push(source);
    }

    const output = [writeRecord(mapping.map((entry) => entry.column))];
    const seenOrders = new Set();
    let currentName;
    let order;
    for (const { row, record } of records) {
      if (record.length !== header.length) {
        const column = Math.min(record.length, header.length) + 1;
        throw new ConversionError(`row ${row}, column ${column}: unexpected CSV field count`);
      }
      const values = new Map([...positions].map(([source, position]) => [source, record[position]]));
      const name = trim(values.get("Name"));
      if (name && name !== currentName) {
        if (seenOrders.has(name)) {
          throw new ConversionError(`row ${row}, column Name: order rows must be contiguous`);
        }
        seenOrders.add(name);
        currentName = name;
        order = new Map(orderSources.map((source) => [source, values.get(source)]));
      } else if (!currentName) {
        throw new ConversionError(`row ${row}, column Name: missing order number on first item`);
      } else {
        for (const source of orderSources) {
          const value = trim(values.get(source));
          if (value && value !== trim(order.get(source))) {
            throw new ConversionError(`row ${row}, column ${source}: conflicts with order's first row`);
          }
        }
      }

      const quantity = trim(values.get(quantityField));
      const normalized = quantity.replace(/^0+/, "");
      if (!/^[0-9]+$/.test(quantity) || !normalized) {
        throw new ConversionError(`row ${row}, column ${quantityField}: expected a positive whole number`);
      }
      values.set(quantityField, normalized);
      output.push(writeRecord(mapping.map(({ source, required }) => {
        const value = order.has(source) ? order.get(source) : values.get(source);
        if (required && !trim(value)) {
          throw new ConversionError(`row ${row}, column ${source}: required value is blank`);
        }
        return value;
      })));
    }
    if (!currentName) throw new ConversionError("row 2: missing line item records");
    return { csv: output.join(""), items: output.length - 1, orders: seenOrders.size };
  }

  return { fields, validateMapping, convert, ConversionError };
})();
