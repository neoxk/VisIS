# visis-production

The production web UI, in four parts:

- **Orders** is a table of them; the selected one is worked out below it: how much of each product is
  through each kind of work. Double-click or Enter opens it. *New order* picks products from the catalogue; each
  asks only what the shop needs to know and brings its own steps, which can be changed per order.
- **Work** shows what is waiting at each kind of work, most urgent first. Ticking something off
  there, all or part of it, creates the blobs in the order's graph.
- **Customers** are added with their first order and can be filled in later.
- **Products** is where the office decides what each product asks, its steps, and when they apply.
  It starts from `src/domain/catalogue.ts`, drawn from a year of invoices.

Opening an order shows its graph: products
on the left, a blob for everything that happened to them, and the whole road ahead up to the
invoice. The + on a line puts a step in between (shirts that still have to be ordered); the + on
a blob adds what follows it, or connects it when dragged onto another blob. Whatever is selected
shows its details and controls on the right.

The graph is primarily an office view: plan prerequisites, record materials ordered or received,
and check where an order stands. Materials to order or await come first in the overview, with
supplier and expected arrival when recorded. Production work is usually recorded in Work.

It is a view of the shared order data, not a separate workflow or source of truth. Every entry
uses the same API as the other screens; entries from purchasing, goods received or another
service appear in the graph too. Layout, selection and zoom are local view state only.
Current status keeps labels readable; Whole order fits the complete graph. Selecting a step
keeps its path highlighted. Dashed connections mark prerequisites, and amounts are shown on
steps rather than inferred from line thickness. Awaiting materials is distinct from work in
progress; historical problems are muted once completed follow-up covers the affected quantity.

These are office screens, for mouse and keyboard. Screens for the shop floor come later. The frame,
colours and icons are [Siemens iX](https://ix.siemens.io) (MIT), used as plain web components
(`src/components/ix.ts`): its React wrapper is left out because it brings in vulnerable packages.

Built from the usage down. The screens are real; the backend is a stand-in that keeps
data in the browser (`localStorage`), starting from made-up orders.

```bash
cd apps/production
npm install
npm run dev      # http://localhost:5173
npm test
npm run build    # type check + dist/
```

| Where | What |
|---|---|
| `src/pages/` | Order list, one order, new order, work, customers, products |
| `src/domain/catalogue.ts` | The products to start with, and how a product's fields, steps and conditions become an order line |
| `src/components/graph.ts` | Which blobs an order has, where they sit, and the springs when one is dragged |
| `src/components/OrderGraph.tsx` | Draws the graph: drag, pan, zoom, the + |
| `src/domain/types.ts` | Orders and steps (a step = one blob; it can belong to several orders) |
| `src/domain/rules.ts` | Business rules as pure functions: what is left, what comes next, what is finished |
| `src/domain/actions.ts` | Every change, as functions the backend can reuse. The graph also previews with them |
| `src/data/api.ts` | Every action the screens can ask for. **The contract for the future backend** |
| `src/data/fake.ts` | The browser-only stand-in; swap it in `src/data/index.ts` |

**An order line has a fixed core and a `spec`.** What visis calculates, sorts or invoices with (amount, price, VAT,
due date) is a field of its own. Everything that only describes this product is in `spec`, a document whose shape comes
from the product's fields, plus `extra` for one-off things. It is meant to become a `jsonb` column in PostgreSQL.
`details` is the spec in words as it read when saved, so old orders stay readable when a product changes.

Orders and products are cancelled, not deleted, once work was done for them. There are no logins: a name can be left in
the header, is remembered on that computer and goes with what is recorded.

Each order line keeps its own copy of its steps (`route`), so changing the catalogue leaves old
orders alone. The road ahead is not stored: it is worked out from the route and what happened.
Only when something is put in between or attached to future work are the steps up to that point
written down, as `planned`. Amounts are kept per product (order line), never as one sum per order.

Not there yet: a shared database (customers are to come from Twenty CRM), files, invoices to e-računi, adding kinds of work, more than one material per product, printing machines reporting by themselves, backend, logins, Docker image and `compose.yaml` for TrueNAS.
