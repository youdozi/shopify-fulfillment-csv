# Shopify Fulfillment CSV

Convert a Shopify Orders CSV export into a custom CSV layout with one output row per line item. [Open the browser converter](https://youdozi.github.io/shopify-fulfillment-csv/) to try the synthetic sample or convert your own file. The browser processes your files locally.

The CLI runs locally with Python 3.10 or later and uses the standard library. It needs no Shopify credentials or network connection.

Verify in Shopify which orders and items are ready to ship before preparing the input. Review the converted file against your destination's import rules before submitting it. The included layout and CSVs are fictional examples.

## Run the example

```sh
git clone https://github.com/youdozi/shopify-fulfillment-csv.git
cd shopify-fulfillment-csv
python3 fulfillment_csv.py examples/orders.csv examples/mapping.json fulfillment.csv
```

Compare the result with `examples/expected-fulfillment.csv`. The output uses UTF-8 and CRLF record endings. Real exports and their converted files can contain customer data. Keep both out of version control.

To convert your own files, export orders from Shopify's **Orders** page and run:

```sh
python3 fulfillment_csv.py /path/to/orders.csv /path/to/mapping.json /path/to/fulfillment.csv
```

The output directory must exist. A successful run replaces any existing destination. Input validation stops at the first error and exits with status `1`, leaving the destination absent or unchanged. Field validation reports the source column and the starting physical line of the CSV record, counting the header as row 1. Errors omit cell values.

## Map the columns

Copy `examples/mapping.json` and list the output columns in the order your destination expects. Each entry has a unique `column` for the output header, a case-sensitive Shopify `source` header, and a Boolean `required` that controls whether the value may be blank. Every mapped source must exist in the CSV, including optional fields. `Name` and `Lineitem quantity` are always required as input headers.

Supported order sources are `Name`, `Id`, `Shipping Method`, `Shipping Name`, `Shipping Street`, `Shipping Address1`, `Shipping Address2`, `Shipping Company`, `Shipping City`, `Shipping Zip`, `Shipping Province`, `Shipping Province Name`, `Shipping Country`, and `Shipping Phone`. Supported item sources are `Lineitem quantity`, `Lineitem name`, and `Lineitem SKU`.

## Supported inputs and limits

- Use an unmodified, UTF-8, comma-delimited Shopify Orders export from one store, or a subset of whole contiguous order groups with the same headers. A UTF-8 BOM and quoted commas, quotes, and newlines are supported. Transaction history exports are outside this format.
- The first item in each order group needs its order number in `Name`. Subsequent items can repeat that number or leave it blank. The CLI uses order fields from the first item in that group. A different `Name` starts a new group with its own values, including blanks. A continuation row with a nonblank conflicting mapped order value or conflicting `Id` is rejected. Preserve row order and the identifying first row when selecting orders. [Shopify Orders CSV structure](https://help.shopify.com/en/manual/fulfillment/managing-orders/exporting-orders#order-export-csv-structure)
- Each input item yields one output row in input order, including identical items. Item values are never carried forward. Quantities must be positive whole numbers written with ASCII digits. Surrounding whitespace and leading zeros are removed from quantities. Other mapped values are copied as text.
- The CLI does not determine shipping eligibility or remaining quantities. Cancellations, refunds, non-shippable items, partial fulfillments, split shipments, and prior shipments or resends require review outside the CLI. Rerunning the converter can produce the same rows again. It does not mark orders fulfilled or submit shipments.
- The CSV contains raw text values for downstream import. If you inspect untrusted data in a spreadsheet, import the fields as text to avoid formula execution and preserve leading zeros.

## Run tests

```sh
python3 -m unittest discover -s tests -v
```
