const sample = {
  orders: [
    "Name,Id,Lineitem quantity,Lineitem name,Lineitem SKU,Shipping Name,Shipping Address1,Shipping Address2,Shipping City,Shipping Zip,Shipping Country",
    "#DEMO-001,900000001,2,\"모형 컵, 파랑\",DEMO-CUP,Sample Recipient A,\"10 Example Lane, Demo Block\",\"Suite \"\"A\"\"\",Example City,00123,United States",
    "#DEMO-001,,2,\"모형 컵, 파랑\",DEMO-CUP,,,,,,",
    ",,1,Demo postcard,DEMO-CARD,,,,,,",
    "#DEMO-002,900000002,1,Demo postcard,DEMO-CARD,Sample Recipient B,20 Fictional Lane,,Example City,00456,United States",
    "",
  ].join("\n"),
  mapping: [
    {"column": "demo_order", "source": "Name", "required": true},
    {"column": "demo_sku", "source": "Lineitem SKU", "required": true},
    {"column": "demo_units", "source": "Lineitem quantity", "required": true},
    {"column": "demo_item", "source": "Lineitem name", "required": true},
    {"column": "demo_recipient", "source": "Shipping Name", "required": true},
    {"column": "demo_address", "source": "Shipping Address1", "required": true},
    {"column": "demo_address_extra", "source": "Shipping Address2", "required": false},
    {"column": "demo_city", "source": "Shipping City", "required": true},
    {"column": "demo_postal_code", "source": "Shipping Zip", "required": true},
    {"column": "demo_country", "source": "Shipping Country", "required": true},
  ],
};
