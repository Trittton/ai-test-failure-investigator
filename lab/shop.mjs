// Deterministic in-memory shop served entirely through Playwright request routing.
export const ORIGIN = 'http://shop.test';
export const INVENTORY = 'http://inventory.shop.test';

const DELIVERY = 499;
const FREE_FROM = 7500;
const USER = { email: 'dana@shop.test', password: 'orchid-42', name: 'Dana' };

const APP_JS = (exactCents) => `
const $ = (s) => document.querySelector(s);
const money = (c) => '€' + ${exactCents ? '(c / 100).toFixed(2)' : '(c / 100)'};
async function api(method, url, body) {
  try {
    const res = await fetch(url, { method, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) console.warn(method + ' ' + new URL(res.url).pathname + ' returned ' + res.status);
    return { ok: res.ok, status: res.status, data };
  } catch (e) {
    console.error(method + ' ' + url + ' failed: ' + e.message);
    return { ok: false, status: 0, data: {} };
  }
}
const failure = (r) => r.data.reason || 'Request failed (' + r.status + ')';
const badge = (cart) => { $('#badge').textContent = cart.lines.reduce((n, l) => n + l.qty, 0); };
const greet = async () => {
  const r = await api('GET', '/api/me');
  $('#greeting').textContent = r.data.name ? 'Hello, ' + r.data.name : 'Guest';
};
greet();
api('GET', '/api/cart').then((r) => r.ok && badge(r.data));
$('#logout').onclick = async () => { await api('POST', '/api/logout'); await greet(); };

const card = (p) => '<div class="card"><h3 id="name-' + p.id + '">' + p.name + '</h3><span id="price-' + p.id + '">' +
  money(p.price) + '</span> <button id="add-' + p.id + '">Add</button></div>';
async function catalog(query) {
  const r = await api('GET', '/api/products' + query);
  if (!r.ok) { $('#list').textContent = failure(r); return; }
  $('#list').innerHTML = r.data.items.map(card).join('');
  for (const p of r.data.items) $('#add-' + p.id).onclick = async () => {
    const c = await api('POST', '/api/cart', { id: p.id });
    if (c.ok) badge(c.data);
  };
}
const path = location.pathname;
if (path === '/') {
  catalog('');
  $('#search-btn').onclick = () => catalog('?q=' + encodeURIComponent($('#search').value));
  $('#cat-home').onclick = () => catalog('?category=home');
  $('#cat-office').onclick = () => catalog('?category=office');
}
if (path === '/product') {
  const id = new URLSearchParams(location.search).get('id');
  api('GET', '/api/products/' + id).then((r) => { if (r.ok) $('#price').textContent = money(r.data.price); });
  api('GET', '${INVENTORY}/stock/' + id).then((r) => {
    $('#stock').textContent = r.ok ? 'In stock: ' + r.data.count : 'Stock unavailable';
  });
}
if (path === '/login') $('#submit').onclick = async () => {
  $('#login-error').textContent = '';
  const r = await api('POST', '/api/login', { email: $('#email').value, password: $('#password').value });
  if (r.ok) await greet();
  else $('#login-error').textContent = r.data.reason || (r.status === 401 ? '' : failure(r));
};
if (path === '/checkout' || path === '/profile') api('GET', '/api/profile').then((r) => {
  if (r.ok) $('#address').value = r.data.address;
  $('#form').hidden = false;
});
if (path === '/profile') $('#save').onclick = async () => {
  const r = await api('PUT', '/api/profile', { address: $('#address').value });
  $('#saved').textContent = r.ok ? 'Saved' : failure(r);
};
if (path === '/checkout') $('#place').onclick = async () => {
  $('#checkout-error').textContent = '';
  const r = await api('POST', '/api/orders', { address: $('#address').value });
  if (r.ok) { $('#confirm').textContent = 'Order ' + r.data.id + ' confirmed'; badge({ lines: [] }); }
  else $('#checkout-error').textContent = failure(r);
};
if (path === '/orders') api('GET', '/api/orders').then((r) => {
  $('#orders').innerHTML = (r.data.orders || []).map((o) =>
    '<li class="order">' + o.id + ' <span class="order-total">' + money(o.total) + '</span></li>').join('');
  $('#orders-state').textContent = r.ok ? 'Loaded' : failure(r);
});
`;

const CART_JS = `
function draw(c) {
  badge(c);
  $('#cart').innerHTML = c.lines.length ? c.lines.map((l) =>
    '<div class="line">' + l.name + ' <input id="qty-' + l.id + '" value="' + l.qty + '">' +
    '<button id="update-' + l.id + '">Update</button><button id="remove-' + l.id + '">Remove</button></div>').join('') +
    '<p>Subtotal <b id="subtotal">' + money(c.subtotal) + '</b></p><p>Discount <b id="discount">-' + money(c.discount) +
    '</b></p><p>Delivery <b id="delivery">' + money(c.delivery) + '</b></p><p>Total <b id="total">' + money(c.total) + '</b></p>'
    : '<p id="empty">Your cart is empty</p>';
  for (const l of c.lines) {
    $('#update-' + l.id).onclick = async () => {
      const r = await api('PATCH', '/api/cart', { id: l.id, qty: Number($('#qty-' + l.id).value) });
      if (r.ok) draw(r.data);
      $('#status').textContent = r.ok ? 'Cart updated' : failure(r);
    };
    $('#remove-' + l.id).onclick = async () => {
      const r = await api('DELETE', '/api/cart', { id: l.id });
      if (r.ok) draw(r.data);
      $('#status').textContent = r.ok ? 'Item removed' : failure(r);
    };
  }
}
api('GET', '/api/cart').then((r) => r.ok && draw(r.data));
$('#apply').onclick = async () => {
  const r = await api('POST', '/api/coupon', { code: $('#coupon').value });
  if (r.ok) draw(r.data);
  $('#status').textContent = r.ok ? 'Coupon applied' : failure(r);
};
`;

const PAGES = {
  '/': '<input id="search"><button id="search-btn">Search</button><button id="cat-home">Home</button><button id="cat-office">Office</button><div id="list"></div>',
  '/product': '<p id="price"></p><p id="stock"></p>',
  '/login': '<input id="email"><input id="password" type="password"><button id="submit">Sign in</button><p id="login-error"></p>',
  '/cart': '<div id="cart"></div><input id="coupon"><button id="apply">Apply</button><p id="status"></p>',
  '/checkout': '<div id="form" hidden><input id="address"><button id="place">Pay</button></div><p id="checkout-error"></p><p id="confirm"></p>',
  '/profile': '<div id="form" hidden><input id="address"><button id="save">Save</button></div><p id="saved"></p>',
  '/orders': '<ul id="orders"></ul><p id="orders-state"></p>',
};

const html = (path) => `<!doctype html><meta charset="utf-8"><link rel="icon" href="data:,"><title>Shop</title>
<header><span id="greeting"></span> <button id="logout">Log out</button> Cart <span id="badge">0</span></header>
${PAGES[path]}<script src="/app.js"></script>${path === '/cart' ? '<script src="/cart.js"></script>' : ''}`;

// flags: product behaviour switches. A fresh shop is created for every attempt.
export function createShop(flags = {}, attempt = 1) {
  const products = [
    { id: 'p1', name: 'Canvas Tote', price: 1800, category: 'home', stock: 14 },
    { id: 'p2', name: 'Steel Bottle', price: 2450, category: 'home', stock: 8 },
    { id: 'p3', name: 'Desk Lamp', price: 3900, category: 'office', stock: 5 },
    { id: 'p4', name: 'Notebook Set', price: 1200, category: 'office', stock: 21 },
  ];
  if (flags.wrongPrice) products[1].price = 2650;
  let user = null;
  let cart = [];
  let percent = 0;
  let address = '';
  const orders = [];

  const view = () => {
    const lines = cart.map((l) => ({ id: l.id, name: products.find((p) => p.id === l.id).name, qty: l.qty }));
    const subtotal = cart.reduce((s, l) => s + l.qty * products.find((p) => p.id === l.id).price, 0);
    const discount = Math.round(subtotal * percent / 100);
    const delivery = !subtotal || subtotal >= FREE_FROM ? 0 : DELIVERY;
    const total = subtotal - discount + (flags.feeNotAdded ? 0 : delivery);
    return { lines, subtotal, discount, delivery, total };
  };
  const json = (body, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(body) });

  return function handle(method, url, body) {
    const { pathname: p, searchParams: q, origin } = url;
    if (origin === INVENTORY) {
      const item = products.find((x) => p === `/stock/${x.id}`);
      return item ? json({ count: item.stock }) : json({}, 404);
    }
    if (p in PAGES) return { status: 200, contentType: 'text/html', body: html(p) };
    if (p === '/app.js') return { status: 200, contentType: 'text/javascript', body: APP_JS(!flags.shortMoney) };
    if (p === '/cart.js') return { status: 200, contentType: 'text/javascript', body: CART_JS };

    if (p === '/api/products') {
      let items = products;
      if (q.get('category')) items = items.filter((x) => x.category === q.get('category'));
      if (q.get('q') && !flags.searchIgnored) items = items.filter((x) => x.name.toLowerCase().includes(q.get('q').toLowerCase()));
      return json({ items: items.map(({ id, name, price }) => ({ id, name, price })) });
    }
    if (p.startsWith('/api/products/')) {
      const item = products.find((x) => p.endsWith(`/${x.id}`));
      return item ? json({ id: item.id, price: item.price }) : json({}, 404);
    }
    if (p === '/api/me') return json({ name: user?.name ?? null });
    if (p === '/api/login') {
      if (body.email === USER.email && body.password === USER.password) { user = USER; return json({ name: USER.name }); }
      return json(flags.noReason ? { error: 'unauthorized' } : { reason: 'Email or password is incorrect' }, 401);
    }
    if (p === '/api/logout') { user = null; return json({ ok: true }); }
    if (p === '/api/cart') {
      const line = cart.find((l) => l.id === body?.id);
      if (method === 'POST') line ? line.qty++ : cart.push({ id: body.id, qty: 1 });
      if (method === 'PATCH') {
        if (flags.qtyNotStored) {
          const stored = line.qty;
          line.qty = body.qty;
          const shown = view();
          line.qty = stored;
          return json(shown);
        }
        line.qty = body.qty;
      }
      if (method === 'DELETE') cart = flags.removesLast ? cart.slice(0, -1) : cart.filter((l) => l.id !== body.id);
      return json(view());
    }
    if (p === '/api/coupon') {
      if (body.code !== 'SAVE10') return json({ reason: 'Unknown coupon' }, 400);
      percent = 10;
      return json(view());
    }
    if (p === '/api/profile') {
      if (method === 'PUT') address = flags.shortAddress ? body.address.slice(0, 20) : body.address;
      return json({ address });
    }
    if (p === '/api/orders') {
      if (method === 'GET') return user ? json({ orders }) : json({ reason: 'Sign in first' }, 401);
      if (!body.address && !flags.blankAddressAccepted) return json({ reason: 'Address is required' }, 400);
      const order = { id: `A-${1000 + attempt}`, total: view().total };
      if (!flags.orderNotRecorded) orders.push(order);
      cart = [];
      percent = 0;
      return json(order, 201);
    }
    return json({ reason: 'Not found' }, 404);
  };
}
