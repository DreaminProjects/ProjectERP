# Payments due — why there is no separate "payee" list

Krishna's question (2026-12-23): payees are naturally suppliers or employees —
salary payment for employees, due payment for suppliers — so why create payees
when suppliers/employees are recorded separately?

He is right. The old "Payees & partial pay" page duplicated people who already
exist elsewhere:

- **Employees** already exist for attendance and payroll (people_records).
- **Suppliers** already exist as account parties from purchases, with balances.

## Model now

- **Salary dues** attach directly to an **employee**: create a salary due for a
  period, record full/partial salary payments against it.
- **Supplier dues** come automatically from **open purchase transactions**
  (balance > 0). Recording a supplier payment settles that purchase and
  reduces the supplier balance — the same settlement flow as Purchases.
- One **Payments due** page shows both totals and both lists, so the owner
  sees "who do I have to pay" in one place.
- No "Add payee" form. Legacy payee obligations created earlier remain visible
  and payable, labelled "(legacy payee)" — no live data was deleted or hidden.
  The backend `people_records.record_type = 'payee'` rows are kept for history;
  new salary dues should be created for employees only.

## Attendance

- Rolling last-5-days grid ending today (Asia/Katmandu), auto-updates daily.
- Ticking Present auto-saves immediately (optimistic, Saved indicator,
  rollback on error). Previous days in the window stay editable; older dates
  via the calendar window picker.
- Full-time defaults to 8 hrs/day (configurable in Settings, per device),
  editable per day. Part-time/daily hours editable per day.
