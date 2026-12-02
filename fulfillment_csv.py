import argparse
import csv
import json
import os
import re
import sys
import tempfile
from collections import Counter
from pathlib import Path


ORDER_FIELDS = {
    "Name", "Id", "Shipping Method", "Shipping Name", "Shipping Street",
    "Shipping Address1", "Shipping Address2", "Shipping Company", "Shipping City",
    "Shipping Zip", "Shipping Province", "Shipping Province Name", "Shipping Country",
    "Shipping Phone",
}
LINE_FIELDS = {"Lineitem quantity", "Lineitem name", "Lineitem SKU"}


class ConversionError(Exception):
    pass


def load_mapping(path):
    try:
        with path.open(encoding="utf-8-sig") as file:
            columns = json.load(file)
    except (ValueError, RecursionError) as error:
        raise ConversionError("mapping must be valid UTF-8 JSON") from error

    if not isinstance(columns, list) or not columns:
        raise ConversionError("mapping must be a nonempty array of column definitions")

    headers = set()
    for number, column in enumerate(columns, 1):
        if not isinstance(column, dict) or column.keys() != {"column", "source", "required"}:
            raise ConversionError(f"mapping entry {number}: expected column, source and required")
        header, source, required = column["column"], column["source"], column["required"]
        if not isinstance(header, str) or not header.strip() or header in headers:
            raise ConversionError(f"mapping entry {number}: expected a nonblank, unique column name")
        try:
            header.encode("utf-8")
        except UnicodeEncodeError as error:
            raise ConversionError(f"Mapping column {number} needs a valid Unicode output header.") from error
        if not isinstance(source, str) or source not in ORDER_FIELDS | LINE_FIELDS:
            raise ConversionError(f"mapping entry {number}: unsupported Shopify source column")
        if not isinstance(required, bool):
            raise ConversionError(f"mapping entry {number}: required must be true or false")
        headers.add(header)
    return columns


def read_record(reader):
    number = reader.line_num + 1
    try:
        return number, next(reader, None)
    except csv.Error as error:
        raise ConversionError(f"row {number}: malformed CSV record") from error


def converted_rows(reader, mapping):
    _, header = read_record(reader)
    if not header:
        raise ConversionError("row 1: missing CSV header")

    sources = {"Name", "Lineitem quantity"} | {entry["source"] for entry in mapping}
    counts = Counter(header)
    if counts["Id"]:
        sources.add("Id")
    for source in sorted(sources):
        if counts[source] != 1:
            problem = "missing header" if counts[source] == 0 else "ambiguous header"
            raise ConversionError(f"row 1, column {source}: {problem}")

    positions = {source: header.index(source) for source in sources}
    order_sources = sorted(sources & ORDER_FIELDS)
    seen_orders = set()
    current_name = None
    current_order = {}

    while True:
        number, record = read_record(reader)
        if record is None:
            break
        if len(record) != len(header):
            column = min(len(record), len(header)) + 1
            raise ConversionError(f"row {number}, column {column}: unexpected CSV field count")

        values = {source: record[index] for source, index in positions.items()}
        name = values["Name"].strip()
        if name and name != current_name:
            if name in seen_orders:
                raise ConversionError(f"row {number}, column Name: order rows must be contiguous")
            seen_orders.add(name)
            current_name = name
            current_order = {source: values[source] for source in order_sources}
        elif current_name is None:
            raise ConversionError(f"row {number}, column Name: missing order number on first item")
        else:
            for source in order_sources:
                value = values[source].strip()
                if value and value != current_order[source].strip():
                    raise ConversionError(f"row {number}, column {source}: conflicts with order's first row")

        quantity = values["Lineitem quantity"].strip()
        if not re.fullmatch(r"[0-9]+", quantity) or not quantity.lstrip("0"):
            raise ConversionError(f"row {number}, column Lineitem quantity: expected a positive whole number")
        values["Lineitem quantity"] = quantity.lstrip("0")
        values.update(current_order)

        output = []
        for entry in mapping:
            source = entry["source"]
            value = values[source]
            if entry["required"] and not value.strip():
                raise ConversionError(f"row {number}, column {source}: required value is blank")
            output.append(value)
        yield output

    if current_name is None:
        raise ConversionError("row 2: missing line item records")


def convert(input_path, mapping_path, output_path):
    if output_path.exists() and any(output_path.samefile(path) for path in (input_path, mapping_path)):
        raise ConversionError("output must be separate from the input and mapping files")

    mapping = load_mapping(mapping_path)
    temporary_path = None
    try:
        with input_path.open(encoding="utf-8-sig", newline="") as source:
            reader = csv.reader(source, strict=True)
            with tempfile.NamedTemporaryFile(
                mode="w", encoding="utf-8", newline="", dir=output_path.parent, delete=False
            ) as destination:
                temporary_path = Path(destination.name)
                writer = csv.writer(destination)
                writer.writerow(entry["column"] for entry in mapping)
                writer.writerows(converted_rows(reader, mapping))
        os.replace(temporary_path, output_path)
        temporary_path = None
    finally:
        if temporary_path is not None:
            temporary_path.unlink(missing_ok=True)


def main():
    parser = argparse.ArgumentParser(description="Map Shopify Orders CSV line items to a custom CSV layout.")
    parser.add_argument("input", type=Path, help="Shopify Orders CSV export")
    parser.add_argument("mapping", type=Path, help="JSON mapping of output columns")
    parser.add_argument("output", type=Path, help="destination CSV path")
    arguments = parser.parse_args()

    try:
        convert(arguments.input, arguments.mapping, arguments.output)
    except ConversionError as error:
        print(error, file=sys.stderr)
        return 1
    except UnicodeError:
        print("input and mapping must use valid UTF-8 text", file=sys.stderr)
        return 1
    except OSError:
        print("could not read the input or mapping, or write the output", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
