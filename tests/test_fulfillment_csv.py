import csv
import io
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
EXAMPLES = ROOT / "examples"


def read_csv(path):
    with path.open(encoding="utf-8", newline="") as file:
        return list(csv.reader(file))


class FulfillmentCsvTest(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.input = Path(directory.name) / "input.csv"
        self.output = Path(directory.name) / "output.csv"
        self.mapping = EXAMPLES / "mapping.json"
        self.records = read_csv(EXAMPLES / "orders.csv")

    def write_orders(self):
        with self.input.open("w", encoding="utf-8-sig", newline="") as file:
            csv.writer(file).writerows(self.records)

    def run_cli(self):
        return subprocess.run(
            [sys.executable, ROOT / "fulfillment_csv.py", self.input, self.mapping, self.output],
            capture_output=True,
            text=True,
        )

    def assert_conversion_error(self, result, location):
        self.assertEqual(result.returncode, 1, result.stderr)
        self.assertIn(location, result.stderr)
        self.assertEqual(result.stdout, "")
        for value in ("Sample Recipient", "Example Lane", "Fictional Lane", "DEMO-001"):
            self.assertNotIn(value, result.stderr)

    def test_example_preserves_multi_item_order_and_starts_new_shipping_group(self):
        self.write_orders()
        self.output.write_bytes(b"old data")
        result = self.run_cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(read_csv(self.output), read_csv(EXAMPLES / "expected-fulfillment.csv"))

    def test_required_shipping_value_does_not_leak_into_new_order(self):
        self.records[-1][self.records[0].index("Shipping Address1")] = ""
        self.write_orders()
        self.output.write_bytes(b"keep existing output")
        self.assert_conversion_error(self.run_cli(), "row 5, column Shipping Address1")
        self.assertEqual(self.output.read_bytes(), b"keep existing output")
        self.assertEqual(set(self.output.parent.iterdir()), {self.input, self.output})

    def test_invalid_quantity_does_not_publish_output(self):
        for invalid_quantity in ("", "0", "-1", "1.5", "１", "Secret demo phone +0 000 000 000"):
            with self.subTest(quantity=invalid_quantity):
                self.records[2][2] = invalid_quantity
                self.write_orders()
                result = self.run_cli()
                self.assert_conversion_error(result, "row 3, column Lineitem quantity")
                self.assertNotIn("Secret demo phone", result.stderr)
                self.assertEqual(list(self.output.parent.iterdir()), [self.input])

    def test_required_item_value_is_not_carried_forward(self):
        self.records[2][4] = ""
        self.write_orders()
        self.assert_conversion_error(self.run_cli(), "row 3, column Lineitem SKU")
        self.assertFalse(self.output.exists())

    def test_multiline_csv_uses_physical_starting_line_and_preserves_newline(self):
        self.records[1][6] += "\nDemonstration only"
        self.records[1][2] = " 002 "
        self.write_orders()
        result = self.run_cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(read_csv(self.output)[1][5], self.records[1][6])
        self.assertEqual(read_csv(self.output)[1][2], "2")

        self.records[2][2] = "0"
        self.write_orders()
        self.assert_conversion_error(self.run_cli(), "row 4, column Lineitem quantity")

    def test_blank_name_cannot_start_the_file(self):
        self.records[1][0] = ""
        self.write_orders()
        self.assert_conversion_error(self.run_cli(), "row 2, column Name")

    def test_conflicting_id_cannot_continue_an_order(self):
        self.records[2][0] = ""
        self.records[2][1] = self.records[-1][1]
        self.write_orders()
        self.assert_conversion_error(self.run_cli(), "row 3, column Id")

    def test_noncontiguous_order_is_rejected(self):
        self.records.append(self.records[1])
        self.write_orders()
        self.assert_conversion_error(self.run_cli(), "row 6, column Name")

    def test_duplicate_unused_shopify_phone_headers_are_accepted(self):
        self.records[0].extend(["Phone", "Phone"])
        for record in self.records[1:]:
            record.extend(["", ""])
        self.write_orders()
        result = self.run_cli()
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(read_csv(self.output), read_csv(EXAMPLES / "expected-fulfillment.csv"))

    def test_missing_or_duplicate_mapped_header_is_rejected(self):
        header = self.records[0]
        for issue, changed_header in (
            ("missing", header[:6] + ["Other"] + header[7:]),
            ("ambiguous", header + ["Shipping Address1"]),
        ):
            with self.subTest(issue=issue):
                self.records[0] = changed_header
                self.write_orders()
                self.assert_conversion_error(self.run_cli(), f"row 1, column Shipping Address1: {issue}")

    def test_short_and_malformed_rows_are_rejected(self):
        source = io.StringIO(newline="")
        csv.writer(source).writerows(self.records[:2])
        for row, location in (("only one field\n", "row 3, column 2"), ('"unterminated', "row 3")):
            with self.subTest(location=location):
                self.input.write_text(source.getvalue() + row, encoding="utf-8")
                self.assert_conversion_error(self.run_cli(), location)
                self.assertFalse(self.output.exists())

    def test_output_cannot_replace_input(self):
        self.write_orders()
        original = self.input.read_bytes()
        self.output = self.input
        self.assert_conversion_error(self.run_cli(), "output must be separate")
        self.assertEqual(self.input.read_bytes(), original)
