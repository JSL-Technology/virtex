# Point of sale (POS)

The point of sale is **its own application** — `apps/pos` — deployed apart from the ERP. The ERP no
longer embeds a till: its *Ventas › Punto de venta* entry is a door that opens the POS, and its
*Tickets de punto de venta* list is the back-office journal of what the tills sold.

There used to be two tills: a screen embedded in the ERP (`features/sales/pos`) and this
application. They had different features, different rules and different bugs — the embedded one,
for instance, never sent the `Idempotency-Key` that `POST /pos/sales` requires, so every sale it
attempted was refused with `common.idempotency_key_required`. They are now one application with the
union of both feature sets, and the API behind them is the same `pos` module.

## Sign-in: same accounts, same session

- There is no separate POS account. Anyone whose role carries **`pos:view`** signs in to the POS with
  their usual email and password (and second factor, if their account has one).
- The POS and the ERP are served from the **same origin** (the POS under `/pos/`), so the host-only
  session and CSRF cookies are shared: signing in to either signs in to both, and *Abrir el punto de
  venta* in the ERP opens the till already signed in. Locally, `localhost:4200` (ERP) and
  `localhost:4300` (POS) share cookies the same way — cookies do not distinguish ports.
- An expired access token is renewed from the refresh cookie (one renewal for a burst of 401s) and
  the request replayed; a session that cannot be renewed sends the till to the sign-in screen with
  the reason. The shift lives on the server, so nothing is lost.
- A person whose role lacks the till is told so on the sign-in screen. If they signed in from the
  POS, the session is closed again; if they arrived signed in from the ERP, it is left alone (it is
  the ERP's session too).
- reCAPTCHA v3 is honoured exactly as the ERP does it (`RECAPTCHA_DISABLED` decides on the server).

| Permission | Allows |
| --- | --- |
| `pos:view` | Open the POS: catalogue, shift, its sales and reports. |
| `pos:operate` | Open/close one's own shift and ring sales on it. |
| `pos:manage_shifts` | Supervisor: act on another cashier's shift, void sales. |

The tenant administrator's `*` holds all three — `dev@virtex.local` signs in to both applications.

## What the till does

- **Catalogue** — `GET /pos/catalog`: active products priced and taxed exactly as the server will
  charge them (the tax rule is resolved on the server, never re-derived in the browser). Search by
  name, SKU or barcode; category chips; pictures with an initials fallback; stock badges; goods out
  of stock cannot be added, services never run out.
- **Barcode scanning** — a handheld scanner types the code and Enter into the search box; an exact
  barcode/SKU match is added and the box cleared for the next scan.
- **Ticket** — customer name (walk-in by default), quantity steppers and direct entry, per-line
  totals, subtotal / tax at its rate / total, the market's "configure your tax" warning.
- **Park and recall** tickets (per terminal, kept across reloads).
- **Payment** — cash with quick note amounts and change, card, transfer (with reference) and split
  card + cash. The server checks the tenders cover the total and that only cash produces change.
- **Receipt** — printed for 80 mm thermal paper through a hidden iframe (no pop-up to unblock),
  optionally automatically after every sale.
- **Shift** — opened with the counted float, in a branch; the X report (by tender, best sellers,
  average ticket, voids) at any time; cash-up against the counted drawer with the difference shown
  as it is typed; the Z report after closing, printable for signature.
- **Journal** — the shift's sales: search, reprint, and — supervisors — **void** with a reason. A
  void returns the goods to stock and takes the sale out of the takings, in one transaction; it is
  refused on a shift already cashed up.
- **Idempotent sales** — every charge carries an `Idempotency-Key` kept across retries of the same
  cart, so a sale whose response was lost is never rung (nor its stock moved) twice.
- **Terminal per device** — each device is configured as its own till (`CAJA-1`, …); each till has
  its own shift.
- Keyboard: `F2` search/scan, `F4` customer, `F6` journal, `F7` shift, `F8` park, `F9` charge,
  `+`/`−`/`Supr` on the selected line, `Esc` closes dialogs. Full-screen mode, online indicator.
- Text in Spanish, English and Portuguese from the shared catalogue; amounts in the tenant's
  currency and locale.

## Selling without a connection

A till that loses the server goes on selling, one of two ways. Both draw on numbers the server set
aside for that till while it was connected, and both hand their sales over by themselves when the
connection is back.

| | Electronic (`E32`, and `E31` for a buyer with a tax id) | Pre-printed (`B02`) |
| --- | --- | --- |
| Needs | The company to allow it, the device to be authorised, a shift opened with the server | A contingency declared to the authority |
| The customer gets | The signed e-CF: QR, security code and the contingency legend | The NCF ticket |
| The authority gets | The same document, sent when the server receives the sale | The e-CF that replaces it, within 30 days |
| Rule | Lack of connectivity: *Instructivo de Contingencia*, *Informe Técnico e-CF* §19, Decree 587-24 art. 40 | Impossibility to issue |

The electronic way is used whenever the till has the means; the other is what is left when it does
not (`offlineOutlook`, `apps/pos/src/app/domain/offline-sale.ts`).

### Letting a till sign

1. **Settings › Fiscal documents › Till sales without a connection** turns it on for the company and sets the
   hours a till may go on signing (72 by default, 168 at most) and the numbers of each type it keeps.
2. A supervisor asks for it on the device, in the till's settings. The device makes an RSA key pair
   whose private half the browser never lets out, and shows the code of the public one.
3. An administrator compares that code with the one in the list and authorises it, proving again who
   they are. A till has one authorised device: authorising another takes its place.

While it is connected and has a shift open, the till renews its key and its numbers every ten
minutes. Withdrawing the authorisation stops the renewals; a till that is cut off cannot be told, so
it may sign until the hours it was given run out, and the list says until when. The numbers of a
device that will not come back can be given up once that moment has passed, and are then among the
ones to declare void.

### What protects the signing key

- It leaves the server under AES-256-GCM with a key wrapped for that one device (RSA-OAEP), bound to
  its lease; it is opened in memory as a non-extractable `CryptoKey` and is **never written to the
  device**, not even encrypted. Reloading the page without the server therefore ends the electronic
  way until it is back: the till warns before leaving.
- The server takes a document only if it was signed with that lease's certificate, within its hours,
  and says exactly what the sale beside it says. One signed after the device was withdrawn is taken,
  since the customer holds it, and left on the audit trail.
- What this does not cover: whoever controls the device while the key is in memory can sign with it.
  Use a certificate dedicated to invoicing, keep the hours as short as the shop allows, and withdraw
  a lost device at once.

### Whose tax number it is

With the server, the till says whose number the buyer gave and in what state, from the authority's
registry ([ADR-0034](arquitectura/adr/0034-registro-de-contribuyentes.md)), and fills in the registered
name of a company when the cashier typed none. Without it, it answers from two filters it renews with
its numbers: one of the active taxpayers, one of the real numbers whose check digit is wrong. A filter
says whether a number is in it and cannot be read back into a list. A number that is neither active nor
invalid is sold to with a word of caution; only an invalid one is refused. The server checks every sale
when it receives it, and the till shows what it has to say.

### When the answer is lost

If the connection drops after the server recorded a sale and before the till knew, the cashier
charges again and the sale exists twice. The offline sale names the attempt it stands in for, so the
server recognises the pair, and the till asks for the one the customer does not hold to be returned.

## API (`/pos`, behind auth + permissions)

| Method | Path | Permission | Purpose |
| --- | --- | --- | --- |
| GET | `/pos/catalog` | `pos:view` | Sellable catalogue, priced and taxed |
| GET | `/pos/context` | `pos:view` | Currency, standard rate, company identity for the ticket |
| GET | `/pos/shifts/active?terminalId=` | `pos:view` | Current open shift |
| POST | `/pos/shifts` | `pos:operate` | Open a shift |
| POST | `/pos/shifts/:id/close` | `pos:operate` | Close and cash up |
| GET | `/pos/shifts/:id/report` | `pos:view` | X report (open) / Z report (closed) |
| POST | `/pos/sales` | `pos:operate` | Ring a sale (`Idempotency-Key` required) |
| GET | `/pos/sales?shiftId=` | `pos:view` | Sales journal |
| GET | `/pos/sales/:id` | `pos:view` | One sale (reprint) |
| POST | `/pos/sales/:id/void` | `pos:manage_shifts` | Void on an open shift (`Idempotency-Key` required) |
| GET/POST | `/pos/offline-numbers` | `pos:operate` | Numbers the till holds / top them up |
| GET | `/pos/offline-taxpayers?have=` | `pos:operate` | The filters of the registry in use, when it is not the one held |
| POST | `/pos/offline-numbers/release` | `pos:operate` | Give back the ones it did not use |
| GET | `/pos/offline-duplicates?terminalId=` | `pos:operate` | Sales recorded twice, to be returned |
| GET | `/pos/offline-signing/terminal` | `pos:operate` | Where this device stands |
| POST | `/pos/offline-signing/devices` | `pos:manage_shifts` | Ask for a device to be authorised |
| POST | `/pos/offline-signing/kit` | `pos:operate` | The sealed key for an authorised device with a shift open |
| GET/PUT | `/pos/offline-signing/policy` | `settings:edit_company` | What the company allows (step-up to change it) |
| GET | `/pos/offline-signing/devices` | `settings:edit_company` | The devices and their state |
| POST | `/pos/offline-signing/devices/:id/authorize` | `settings:edit_company` | Authorise it (step-up) |
| POST | `/pos/offline-signing/devices/:id/revoke` | `settings:edit_company` | Refuse or withdraw it, with a reason |
| POST | `/pos/offline-signing/devices/:id/retire-numbers` | `settings:edit_company` | Give up the numbers of one that can no longer sign |

A cashier therefore needs nothing but `pos:*` (plus their own branches, `GET
/organizations/branches/mine`) — no back-office catalogue or invoicing permission.

## Model

- **`PosShift`** — a till session on one terminal: who opened it, opening float, running totals,
  cash takings, voids, and at close the expected drawer, the counted cash and the variance. At most
  one open shift per terminal (partial unique index).
- **`PosSale`** — an immutable ticket; lines as JSON, priced by the server; tenders, cash handed over
  and change; and, when voided, who, when and why (`voided_at`, `voided_by_id`, `void_reason`).

`PosService.processSale` runs in one transaction with the shift row locked: stock moves (row-locked,
tenant-scoped), the ticket is recorded and the shift totals updated, or none of it happens.
`voidSale` is the mirror image.

## Running it

```bash
npm run dev:api     # :3000
npm run dev:web     # ERP on :4200
npm run dev:pos     # POS on :4300
```

`CORS_ORIGIN` defaults in development to both dev servers (`http://localhost:4200,http://localhost:4300`).

## Deployment

```bash
API_URL=https://app.example.com/api/v1 RECAPTCHA_V3_SITE_KEY=… npm run build:pos
```

`tools/generate-environment.mjs --app=pos` writes the POS's production environment (`ERP_URL`
defaults to `/`), and the bundle is built with `<base href="/pos/">`. Serve `dist/apps/pos/browser`
under `/pos/` **on the ERP's origin**, with SPA fallback to `/pos/index.html`. Its security headers
are in `apps/pos/public/serve.json` (the ERP's policy plus Google's reCAPTCHA hosts); replicate them
if another server fronts the bundle. The ERP's link to the till is `POS_URL` (default `/pos/`).

How many sales a server takes, what limits one company and how to measure it on another machine is in
`docs/operacion/despliegue-y-monitoreo.md`, «Capacidad».
