// Synthetic storefront pages for the visual lab. Self-contained HTML: no external assets.
// Each screen has three states:
//   'product' - the application is defective;
//   'test'    - the application is correct, but not in the way the test assumes;
//   'fixed'   - the product defect is removed.
// The state name is never written into the page.

const CSS = `
*{box-sizing:border-box}
html,body{margin:0;background:#f5f3ee;color:#1f2a26;font:14px/1.4 "Segoe UI",Helvetica,Arial,sans-serif}
header{height:58px;background:#fff;border-bottom:1px solid #e4e0d6;display:flex;align-items:center;padding:0 32px;gap:28px}
.logo{display:flex;align-items:center;gap:9px;font-size:18px;font-weight:700;color:#1d4d3c}
nav{display:flex;gap:20px;color:#5d6963;flex:1}
main{padding:16px 32px 0}
.crumbs{font-size:12px;color:#7a847f}
.crumbs b{color:#1d4d3c}
h1{margin:2px 0 12px;font-size:24px}
h2{margin:0 0 10px;font-size:16px}
.cols{display:grid;grid-template-columns:1fr 340px;gap:22px;align-items:start}
.card{position:relative;background:#fff;border:1px solid #e0dcd1;border-radius:12px;padding:16px 18px;margin-bottom:14px}
ul{list-style:none;margin:0;padding:0}
.item{display:flex;align-items:center;gap:12px;height:50px;border-bottom:1px solid #efece4}
.item div{flex:1}
.item small{display:block;color:#7a847f;font-size:12px}
.row{display:flex;justify-content:space-between;padding:4px 0}
.row.total{border-top:1px solid #d9d5ca;margin-top:6px;padding-top:9px;font-size:18px;font-weight:700}
.primary,.secondary{display:block;width:100%;height:42px;border-radius:8px;border:1px solid #1d4d3c;font:600 14px "Segoe UI",Arial,sans-serif;cursor:pointer}
.primary{background:#1d4d3c;color:#fff;margin-top:12px}
.secondary{background:#fff;color:#1d4d3c;margin-top:12px}
.fields{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.field{border:1px solid #d5d1c6;border-radius:8px;padding:5px 10px;height:46px}
.field small{display:block;font-size:11px;color:#7a847f}
.wide{grid-column:1/-1}
footer{padding:10px 32px;color:#8a928e;font-size:12px}
.overlay{position:fixed;inset:0;background:rgba(24,34,30,.55);display:flex;align-items:center;justify-content:center}
.dialog{position:relative;width:520px;background:#fff;border-radius:14px;padding:22px 24px}
.options{display:grid;grid-template-columns:1fr 1fr;gap:12px}
.option{border:1px solid #d5d1c6;border-radius:10px;padding:10px 12px}
.option b{display:block;margin-bottom:4px}
.actions{display:flex;gap:12px}
table{width:100%;border-collapse:collapse}
th{text-align:left;font-size:12px;color:#7a847f;border-bottom:1px solid #d9d5ca;padding:6px 0}
td{padding:9px 0;border-bottom:1px solid #efece4}
th.n,td.n{text-align:right}
.sum{width:320px;margin:10px 0 0 auto}
.tabs{display:flex;gap:6px;border-bottom:1px solid #e0dcd1;margin-bottom:4px}
.tabs button{border:0;background:none;padding:7px 12px;font:600 13px "Segoe UI",Arial,sans-serif;color:#6b756f;border-bottom:3px solid transparent}
.tabs button[aria-selected="true"]{color:#1d4d3c;border-bottom-color:#1d4d3c}
`;

const art = {
  mug: '<path d="M11 12h16v18a5 5 0 0 1-5 5h-6a5 5 0 0 1-5-5z" fill="#c8643f"/><path d="M27 17h3a5 5 0 0 1 0 10h-3" fill="none" stroke="#c8643f" stroke-width="3"/>',
  tote: '<path d="M9 15h22l-2 20H11z" fill="#8a9a6b"/><path d="M14 17v-4a6 6 0 0 1 12 0v4" fill="none" stroke="#4f5c3a" stroke-width="2.5"/>',
  book: '<rect x="11" y="7" width="19" height="27" rx="2" fill="#3d6478"/><path d="M15 7v27" stroke="#f3ead7" stroke-width="2"/><rect x="19" y="13" width="7" height="4" fill="#f3ead7"/>',
};
const thumb = (name) => `<svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="8" fill="#f1eee6"/>${art[name]}</svg>`;

const ITEMS = [
  { art: 'mug', name: 'Enamel trail mug', note: 'Terracotta', qty: 2, unit: 18 },
  { art: 'tote', name: 'Waxed canvas tote', note: 'Moss', qty: 1, unit: 42 },
  { art: 'book', name: 'Field notebook set', note: 'Set of three', qty: 1, unit: 50 },
];
const money = (n) => `$${n.toFixed(2)}`;
const rows = (items) => items.map((i) => `<li class="item">${thumb(i.art)}<div>${i.name}<small>${i.note} · Qty ${i.qty}</small></div><span>${money(i.qty * i.unit)}</span></li>`).join('');
const field = (label, value, wide = '') => `<div class="field ${wide}"><small>${label}</small>${value}</div>`;

const contact = `<section class="card"><h2>Contact</h2><div class="fields">${field('Full name', 'Robin Hale')}${field('Email', 'robin@example.test')}</div></section>`;
const delivery = (extra = '') => `<section class="card"><h2>Delivery address</h2><div class="fields">${field('Street', '18 Alder Lane, Apt 4', 'wide')}${field('City and state', 'Portland, OR')}${field('Postcode', '97205')}</div>${extra}</section>`;
const payment = `<section class="card"><h2>Payment method</h2><div class="fields">${field('Card number', '•••• •••• •••• 4242', 'wide')}${field('Expiry', '08 / 29')}${field('Security code', '•••')}</div></section>`;
const summary = (button) => `<aside class="card" id="summary"><h2>Order summary</h2><ul>${rows(ITEMS)}</ul>
<div class="row"><span>Subtotal</span><span>$128.00</span></div><div class="row"><span>Standard shipping</span><span>Free</span></div>
<div class="row total"><span>Total</span><span>$128.00</span></div>${button}</aside>`;

function page(heading, step, body, script = '') {
  const crumbs = ['Bag', 'Details', 'Payment', 'Confirmation'].map((s) => (s === step ? `<b>${s}</b>` : s)).join(' &nbsp;›&nbsp; ');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Fernway Supply</title><style>${CSS}</style></head><body>
<header><span class="logo"><svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="14" fill="#1d4d3c"/><path d="M5 20l7-11 4 6 3-4 5 9z" fill="#f3ead7"/></svg>Fernway Supply</span>
<nav><span>Shop</span><span>Journal</span><span>Help</span></nav><span>Bag (3)</span></header>
<main><div class="crumbs">${crumbs}</div><h1>${heading}</h1>${body}</main>
<footer>Free returns within 30 days · Secure checkout · Fernway Supply Co.</footer>
<script>${script}</script></body></html>`;
}

// Screen 1: the order button in the summary.
function placeOrder(state) {
  const button = '<button class="primary">Place order</button>';
  if (state === 'test') {
    // A correct single-column layout: the summary follows the forms and the page scrolls.
    return page('Checkout', 'Details', `<div>${contact}${delivery()}${payment}${summary(button)}</div>`);
  }
  // The defect fixes the card height just above its last control.
  const clip = state === 'product'
    ? "const c=document.querySelector('#summary');c.style.height=(c.querySelector('.primary').offsetTop-6)+'px';c.style.overflow='hidden';"
    : '';
  return page('Checkout', 'Details', `<div class="cols"><div>${contact}${delivery()}</div>${summary(button)}</div>`, clip);
}

// Screen 2: an address confirmation dialog in front of the next step.
function addressDialog(state) {
  const entered = '18 Alder Lane, Apt 4<br>Portland, OR 97205';
  // In the product state the dialog asks the shopper to choose between identical addresses.
  const suggested = state === 'test' ? '18 Alder Lane, Apt 4B<br>Portland, OR 97209' : entered;
  const dialog = state === 'fixed' ? '' : `<div class="overlay"><div class="dialog" role="dialog" aria-modal="true" aria-labelledby="t">
<h2 id="t">Confirm your delivery address</h2><p>Please choose the address we should ship to.</p>
<div class="options"><div class="option"><b>You entered</b>${entered}</div><div class="option"><b>Postal service suggestion</b>${suggested}</div></div>
<div class="actions"><button class="secondary">Keep what I entered</button><button class="primary">Use suggested address</button></div></div></div>`;
  return page('Checkout', 'Details',
    `<div class="cols"><div id="step">${contact}${delivery('<button class="primary" id="next">Continue to payment</button>')}</div>${summary('')}</div>${dialog}`,
    `document.querySelectorAll('.actions button').forEach(b=>b.onclick=()=>document.querySelector('.overlay').remove());
document.querySelector('#next').onclick=()=>{document.querySelector('#step').innerHTML='<section class="card"><h2>Payment</h2><p>Choose how you would like to pay.</p></section>'};`);
}

// Screen 3: the invoice total.
function invoice(state) {
  const express = state === 'test';
  const total = state === 'fixed' ? 128 : 140;
  const lines = ITEMS.map((i) => `<tr><td>${i.name}</td><td class="n">${i.qty}</td><td class="n">${money(i.unit)}</td><td class="n">${money(i.qty * i.unit)}</td></tr>`).join('');
  return page('Thank you, your order is confirmed', 'Confirmation', `<section class="card"><h2>Invoice FW-20481</h2>
<div class="row"><span>Billed to Robin Hale, 18 Alder Lane, Portland</span><span>Delivery: ${express ? 'Express, next business day' : 'Standard, 3–5 business days'}</span></div>
<table><thead><tr><th>Item</th><th class="n">Qty</th><th class="n">Unit price</th><th class="n">Amount</th></tr></thead><tbody>${lines}</tbody></table>
<div class="sum"><div class="row"><span>Subtotal</span><span>$128.00</span></div>
<div class="row"><span>${express ? 'Express shipping' : 'Standard shipping'}</span><span>${express ? '$12.00' : 'Free'}</span></div>
<div class="row total"><span>Total paid</span><span data-testid="invoice-total">${money(total)}</span></div></div></section>`);
}

// Screen 4: the items under review.
function reviewItems(state) {
  const split = state === 'test';
  const first = state === 'fixed' ? ITEMS : ITEMS.slice(0, 2);
  const tabs = split ? ['Ships now (2)', 'Pre-order (1)'] : ['All items (3)', 'Saved for later (0)'];
  const second = split ? rows([{ ...ITEMS[2], note: 'Set of three · Ships 14 January' }]) : '';
  return page('Review your order', 'Payment', `<div class="cols"><section class="card"><h2>Items in this order</h2>
<div class="tabs" role="tablist">${tabs.map((t, n) => `<button role="tab" aria-selected="${n === 0}">${t}</button>`).join('')}</div>
<ul aria-label="Order items">${rows(first)}</ul><ul aria-label="Order items" hidden>${second}</ul></section>
<aside class="card"><h2>Order total</h2><div class="row"><span>Items</span><span>3</span></div><div class="row"><span>Subtotal</span><span>$128.00</span></div>
<div class="row"><span>Standard shipping</span><span>Free</span></div><div class="row total"><span>Total</span><span>$128.00</span></div>
<button class="primary">Pay $128.00</button></aside></div>`,
  `const t=[...document.querySelectorAll('[role=tab]')],l=[...document.querySelectorAll('ul[aria-label]')];
t.forEach((b,n)=>b.onclick=()=>t.forEach((x,m)=>{x.setAttribute('aria-selected',m===n);l[m].hidden=m!==n}));`);
}

export const SCREENS = Object.freeze({ placeOrder, addressDialog, invoice, reviewItems });
