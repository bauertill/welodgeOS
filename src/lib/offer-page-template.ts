/**
 * The one look for every offer a client sees (the owner, 2026-12-10: "moving forward we need to keep
 * a standard look for offers"): the room offer's page (doc §4.11) as a self-contained HTML document,
 * for pages Claude makes (§4.13) — transfers, services, anything priced for a client. Same font,
 * colours, header, tables and closing box as the room offer and the services proposal (§4.15).
 *
 * Claude fills the marked parts and deletes the examples it does not need; it does not restyle.
 */
export const OFFER_PAGE_TEMPLATE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Offer — We Lodge</title>
<link href="https://fonts.googleapis.com/css2?family=Poppins:wght@300;400;500;600&display=swap" rel="stylesheet">
<style>
/* The We Lodge offer look — do not change these rules; only fill the content. */
:root{--brand-50:#f6f0fd;--brand-500:#9a6fdb;--brand-700:#614fc9;--ink-50:#f2f2f2;--ink-200:#d0d0d0;--ink-500:#3e3e3e;--ink-700:#292929;--ink-900:#1b1b1b}
*{box-sizing:border-box}
body{margin:0;background:var(--ink-50);color:var(--ink-700);font-family:Poppins,Arial,sans-serif;-webkit-font-smoothing:antialiased}
.page{max-width:1024px;margin:0 auto;padding:40px 32px 80px}
.toolbar{display:flex;justify-content:flex-end;margin-bottom:16px}
.toolbar button{font:inherit;font-size:13px;border:1px solid var(--ink-200);background:#fff;border-radius:999px;padding:8px 16px;cursor:pointer}
article{background:#fff;border-radius:16px;padding:36px 32px;box-shadow:0 1px 3px rgba(0,0,0,.06)}
header{display:flex;flex-wrap:wrap;justify-content:space-between;align-items:flex-start;gap:24px;padding-bottom:24px;border-bottom:1px solid rgba(208,208,208,.7)}
.eyebrow{margin:0;color:var(--brand-700);font-size:11px;font-weight:500;letter-spacing:.18em;text-transform:uppercase}
h1{margin:4px 0 0;color:var(--ink-900);font-size:24px;font-weight:600}
.prepared{margin:4px 0 0;color:var(--ink-500);font-size:14px;font-weight:300}
.logo{height:28px;width:auto;margin-top:4px}
section{margin-top:24px;break-inside:avoid}
h2{margin:0 0 8px;color:var(--ink-900);font-size:15px;font-weight:600}
h2 small{margin-left:8px;color:var(--ink-500);font-size:13px;font-weight:300}
p.text{margin:0 0 8px;color:var(--ink-700);font-size:13px;font-weight:300;line-height:1.6}
.choose{margin-top:24px;background:var(--brand-50);color:var(--ink-900);border-radius:12px;padding:12px 20px;font-size:14px;font-weight:500}
.table{overflow-x:auto;border-radius:12px}
table{width:100%;border-collapse:collapse;text-align:left}
thead{background:var(--brand-500)}
th{padding:10px 12px;color:#fff;font-size:11px;font-weight:500;letter-spacing:.03em;text-transform:uppercase;white-space:nowrap}
td{padding:10px 12px;font-size:13px;vertical-align:top}
tbody tr+tr td{border-top:1px solid rgba(208,208,208,.7)}
td.what{color:var(--ink-900);font-weight:500}
td small{display:block;color:var(--ink-500);font-size:12px;font-weight:300}
.r{text-align:right;white-space:nowrap}
td.money{color:var(--ink-900);font-weight:500}
tfoot tr{background:var(--brand-50)}
tfoot td{color:var(--ink-900);font-weight:600}
tfoot td.r{font-size:15px}
.note{margin-top:8px;color:var(--ink-700);font-size:13px;font-weight:300}
.grid{margin-top:24px;display:grid;gap:24px;grid-template-columns:repeat(auto-fit,minmax(280px,1fr))}
.grid section{margin-top:0}
ul{margin:0;padding-left:18px;color:var(--ink-700);font-size:13px;font-weight:300}
li{margin:2px 0}
.closing{margin-top:24px;background:rgba(246,240,253,.7);border-radius:12px;padding:16px 20px}
.closing .lead{margin:0;color:var(--ink-900);font-size:14px;font-weight:500}
.closing .then{margin:4px 0 0;color:var(--ink-700);font-size:13px;font-weight:300}
.closing .fine{margin:8px 0 0;color:var(--ink-500);font-size:11px;font-weight:300}
@media(max-width:640px){.page{padding:16px 12px 48px}article{padding:24px 18px}.wide-only{display:none}}
.phone-only{display:none;color:var(--ink-500);font-size:12px;font-weight:300}
@media(max-width:640px){.phone-only{display:block}}
@media print{body{background:#fff}.page{padding:0;max-width:none}.toolbar{display:none}article{box-shadow:none;border-radius:0;padding:0}thead,tfoot tr,.choose,.closing{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
</style></head><body>
<div class="page">
  <div class="toolbar"><button onclick="window.print()">Save as PDF or print</button></div>
  <article>
    <header>
      <div>
        <p class="eyebrow">Offer · <!-- WHAT: Airport transfers / Meeting room / Accommodation --></p>
        <h1><!-- EVENT, e.g. FIFA Women's World Cup 2027 --></h1>
        <p class="prepared">Prepared for <!-- CLIENT --> on <!-- DATE, e.g. 10 Dec 2026 --></p>
      </div>
      <img class="logo" src="https://os.welodge.net/welodge-logo.svg" alt="We Lodge" width="150" height="28">
    </header>

    <!-- Optional: what it is, in a sentence or two -->
    <section>
      <h2>The service</h2>
      <p class="text"><!-- DESCRIPTION --></p>
    </section>

    <!-- One section per item, group or option. Each table: what, details, quantity/unit, price each, subtotal; a total row. On a phone only the first and last columns show: give the middle columns class="wide-only" (th and td) and repeat their facts under the first cell in <span class="phone-only">. -->
    <section>
      <h2><!-- TITLE, e.g. Group A — 3 passengers with luggage --><small><!-- e.g. Car, up to 4 passengers --></small></h2>
      <div class="table"><table>
        <thead><tr><th>Service</th><th class="wide-only">Unit</th><th class="r wide-only">Quantity</th><th class="r wide-only">Price each</th><th class="r">Subtotal</th></tr></thead>
        <tbody>
          <tr><td class="what">Arrival: airport → hotel<span class="phone-only">1 × US$ 85.00 per vehicle</span></td><td class="wide-only">per vehicle</td><td class="r wide-only">1</td><td class="r wide-only">US$ 85.00</td><td class="r money">US$ 85.00</td></tr>
        </tbody>
        <tfoot><tr><td>Total</td><td class="wide-only" colspan="3"></td><td class="r">US$ 85.00</td></tr></tfoot>
      </table></div>
      <p class="note"><!-- Optional condition for this item --></p>
    </section>

    <!-- Options the client chooses between: put this line before them, title each "Option 1 — …", and never add options together. -->
    <p class="choose">2 options — choose one. Each has its own price and total.</p>

    <div class="grid">
      <section><h2>Included</h2><ul><li><!-- e.g. All taxes --></li></ul></section>
      <section><h2>Conditions</h2><ul><li><!-- e.g. Subject to the supplier's confirmation --></li></ul></section>
    </div>

    <div class="closing">
      <p class="lead"><!-- e.g. This offer holds until 31 Jan 2027. --></p>
      <p class="then">Once you are happy with it, tell your contact at We Lodge and we confirm it with the supplier.</p>
      <p class="fine">Prices in <!-- CURRENCY -->, <!-- taxes included / plus taxes -->. We Lodge · welodge.net</p>
    </div>
  </article>
</div>
</body></html>`;
