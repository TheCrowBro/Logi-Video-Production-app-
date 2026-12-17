# Sample exports for spec 401 (Vdex Buyers' imports)

Read by `tests/specs/401-buyers-import.cjs`. Made up: no real buyer, order or payment. The column headings follow the
files Stripe and Google Play Console give (Stripe does not publish its export's columns, so these are the names seen in
real exports; buyers/app/import.js matches each through a list of names and reports any it cannot find).

| File | What it stands for |
|---|---|
| `stripe-payments.csv` | Stripe → Transactions → Export, all columns: a sale, a full refund, a partial refund, a dispute, a declined card, a team subscription's payment (an invoice), a name that is a spreadsheet formula, a description with a line break inside quotes, accents, and a yen payment (no decimals, "1,500"). |
| `stripe-payments-semicolon.csv` | The same export as a European spreadsheet saves it: semicolons and decimal commas ("20,00", "1.234,50"). |
| `stripe-subscriptions.csv` | Stripe → Billing → Subscriptions → Export: a team's seats and a storage add-on (cancelled). |
| `play-sales.zip` | Play Console → Download reports → Financial → Estimated sales: a ZIP holding one UTF-16 CSV, as Google gives it, with another app's order mixed in and a refund. |
| `play-earnings.csv` | Play Console's Earnings report (UTF-8 with a byte-order mark): charges, Google's fee and tax lines, a refund. |
