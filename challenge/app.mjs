// "Harbor Desk": a small room-booking dashboard served entirely through Playwright routing.
// `flags` switch behaviour inside the app; none of their names ever reach the browser.
export const ORIGIN = 'http://app.test';
export const FILES = 'http://files.app.test';
export const METRICS = 'http://metrics.app.test';

const PAGES = {
  rooms: `<h1>Rooms</h1><p id="room-count">…</p><button id="filter-large">Large</button>
<button id="filter-small">Small</button><button id="day-sat">Saturday</button><button id="rooms-cta">…</button><ul id="rooms"></ul>`,
  bookings: `<h1>Bookings</h1><input id="title"><input id="date"><label><input type="checkbox" id="accept">Accept terms</label>
<button id="save">Save</button><p id="flash"></p><ul id="list"></ul>`,
  dashboard: `<h1>Dashboard</h1><p id="occupancy">…</p><p id="open-tickets">…</p><ul id="activity"></ul>
<button id="refresh">Refresh</button><p id="updated"></p>`,
  billing: `<h1>Billing</h1><table><tbody id="invoices"></tbody></table><p id="due">…</p><button id="pay">Pay all</button>
<button id="EXPORT_ID">Export</button><p id="export-status"></p>`,
  team: `<h1>Team</h1><ul id="members"></ul><input id="email"><button id="invite">Invite</button><p id="team-flash"></p>`,
  settings: `<h1>Settings</h1><input id="display"><button id="save-profile">Save</button><p id="profile-flash"></p>
<p id="tz">…</p><button class="theme" id="theme-light">Light</button><button class="theme" id="theme-dark">Dark</button><p id="theme-name">Light</p>`,
};

const core = (flags, noisy) => `
const $ = (s) => document.querySelector(s);
const money = (n) => '€' + ${flags.has('noDecimals') ? 'n' : 'n.toFixed(2)'};
async function api(method, url, body) {
  try {
    const res = await fetch(url, { method, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json().catch(() => null);
    if (!res.ok) console.error(method + ' ' + url + ' failed with ' + res.status);
    return { ok: res.ok, data };
  } catch (e) {
    console.error(method + ' ' + url + ': ' + e.message);
    return { ok: false, data: null };
  }
}
fetch('${METRICS}/v1/beat').catch(() => {});
${noisy ? "console.warn('[ui] date-picker v1 is deprecated');" : ''}
`;

const SCRIPTS = {
  rooms: (flags) => `
let rooms = [], weekend = false, size = null;
function draw() {
  const shown = rooms.filter((r) => !size || r.size === size);
  $('#rooms').innerHTML = shown.map((r) => '<li class="room">' + r.name + ' <span id="rate-' + r.id + '">'
    + money(weekend ? r.rate * ${flags.has('weekend20') ? '1.2' : '1.25'} : r.rate) + '/h</span></li>').join('');
  $('#room-count').textContent = shown.length + ' rooms';
}
$('#filter-large').onclick = () => { size = 'large'; draw(); };
$('#filter-small').onclick = () => { size = 'small'; draw(); };
$('#day-sat').onclick = () => { weekend = true; draw(); };
api('GET', '/api/rooms').then((r) => {
  if (!r.ok) return;
  rooms = r.data.rooms;
  $('#rooms-cta').textContent = '${flags.has('ctaRenamed') ? 'Book a room' : 'Reserve a room'}';
  draw();
});
`,
  bookings: () => `
function draw(list) {
  $('#list').innerHTML = list.map((b) => '<li data-id="' + b.id + '"><span>' + b.title + ' · ' + b.date + '</span><button>Cancel</button></li>').join('');
}
$('#list').onclick = async (e) => {
  if (e.target.tagName !== 'BUTTON') return;
  const r = await api('DELETE', '/api/bookings/' + e.target.parentElement.dataset.id);
  if (r.ok) draw(r.data.bookings); else $('#flash').textContent = 'Could not cancel';
};
$('#save').onclick = async () => {
  const r = await api('POST', '/api/bookings', { title: $('#title').value, date: $('#date').value, accepted: $('#accept').checked });
  if (r.ok) { draw(r.data.bookings); $('#flash').textContent = 'Booking saved'; }
  else $('#flash').textContent = (r.data && r.data.reason) || 'Could not save';
};
api('GET', '/api/bookings').then((r) => r.ok && draw(r.data.bookings));
`,
  dashboard: (flags) => `
api('GET', '/api/stats').then((r) => {
  if (!r.ok) return;
  $('#occupancy').textContent = r.data.occupancy + '%';
  $('#open-tickets').textContent = String(r.data.tickets);
});
${flags.has('activityCrash') ? 'const widgets = {}; widgets.activity.mount();' : ''}
$('#refresh').onclick = async () => {
  const r = await api('POST', '/api/refresh');
  $('#updated').textContent = r.ok ? 'Up to date' : 'Refresh failed';
};
api('GET', '/api/activity').then((r) => {
  if (r.ok) $('#activity').innerHTML = r.data.entries.map((x) => '<li>' + x + '</li>').join('');
});
`,
  billing: (flags) => `
function draw(d) {
  $('#invoices').innerHTML = d.invoices.map((i) => '<tr><td>' + i.ref + '</td><td>' + money(i.amount) + '</td></tr>').join('');
  const sum = d.invoices.reduce((a, i) => a + i.amount, 0);
  $('#due').textContent = money(d.paid ? 0 : sum${flags.has('noTax') ? '' : ' + d.tax'});
}
$('#pay').onclick = async () => { const r = await api('POST', '/api/invoices/pay'); if (r.ok) draw(r.data); };
$('#${flags.has('exportRenamed') ? 'export-csv' : 'export'}').onclick = async () => {
  const r = await api('GET', '${FILES}/export');
  $('#export-status').textContent = r.ok ? 'Export ready' : 'Export failed';
};
api('GET', '/api/invoices').then((r) => r.ok && draw(r.data));
`,
  team: () => `
function draw(list) {
  $('#members').innerHTML = list.map((m) => '<li>' + m.name + ' <span id="role-' + m.id + '">' + m.role
    + '</span> <button id="promote-' + m.id + '">Promote</button></li>').join('');
}
$('#members').onclick = async (e) => {
  if (e.target.tagName !== 'BUTTON') return;
  const id = e.target.id.slice('promote-'.length);
  const r = await api('POST', '/api/team/role', { id });
  if (r.ok) $('#role-' + id).textContent = r.data.role;
};
$('#invite').onclick = async () => {
  const r = await api('POST', '/api/team/invite', { email: $('#email').value });
  if (r.ok) draw(r.data.members);
  $('#team-flash').textContent = r.ok ? 'Invitation sent' : (r.data && r.data.reason) || 'Invitation failed';
};
api('GET', '/api/team').then((r) => r.ok && draw(r.data.members));
`,
  settings: () => `
$('#theme-light').onclick = () => { $('#theme-name').textContent = 'Light'; };
$('#theme-dark').onclick = () => { $('#theme-name').textContent = 'Dark'; };
$('#save-profile').onclick = async () => {
  const r = await api('PUT', '/api/profile', { name: $('#display').value });
  $('#profile-flash').textContent = r.ok ? 'Saved' : 'Save failed';
};
api('GET', '/api/profile').then((r) => {
  if (!r.ok) return;
  $('#display').value = r.data.name;
  $('#tz').textContent = r.data.timezone;
});
`,
};

/** Fresh server state for one browser context. */
export function createApp(flags, noisy) {
  let bookings = [{ id: 'b1', title: 'Kickoff', date: '2027-03-01' }];
  const members = [
    { id: 'ana', name: 'Ana', role: 'Member' },
    { id: 'bo', name: 'Bo', role: 'Admin' },
    { id: 'cy', name: 'Cy', role: 'Member' },
  ];
  const billing = {
    paid: false,
    tax: 30,
    invoices: [{ ref: 'INV-7', amount: 60 }, { ref: 'INV-8', amount: 48 }, { ref: 'INV-9', amount: 48 }],
  };
  const profile = { name: 'Robin', timezone: 'Europe/Berlin' };
  const json = (data, status = 200) => ({ status, contentType: 'application/json', body: JSON.stringify(data) });
  const script = (body) => ({ status: 200, contentType: 'text/javascript; charset=utf-8', body });

  return (method, url, body) => {
    if (url.origin === FILES) return json({ file: 'invoices.csv' });
    const path = url.pathname;
    const page = path.slice(1);
    if (Object.hasOwn(PAGES, page)) {
      const html = PAGES[page].replace('EXPORT_ID', flags.has('exportRenamed') ? 'export-csv' : 'export');
      return {
        status: 200,
        contentType: 'text/html; charset=utf-8',
        body: `<!doctype html><link rel="icon" href="data:,">${html}<script src="/assets/core.js"></script><script src="/assets/${page}.js"></script>`,
      };
    }
    if (path === '/assets/core.js') return script(core(flags, noisy));
    const asset = path.match(/^\/assets\/(\w+)\.js$/)?.[1];
    if (asset && Object.hasOwn(SCRIPTS, asset)) return script(SCRIPTS[asset](flags));

    switch (`${method} ${path}`) {
      case 'GET /api/rooms':
        return json({ rooms: [
          { id: 'oak', name: 'Oak', size: 'large', rate: 40 },
          { id: 'elm', name: 'Elm', size: 'large', rate: 36 },
          { id: 'fir', name: 'Fir', size: 'small', rate: 18 },
          { id: 'ash', name: 'Ash', size: 'medium', rate: 24 },
        ] });
      case 'GET /api/bookings':
        return json({ bookings });
      case 'POST /api/bookings':
        if (!body.title && !flags.has('blankTitleOk')) return json({ reason: 'Title is required' }, 422);
        if (!body.accepted) return json({ reason: 'Terms must be accepted' }, 422);
        if (flags.has('slotTaken') && body.date === '2027-03-05') return json({ reason: 'Slot already booked' }, 409);
        bookings.push({ id: `b${bookings.length + 1}`, title: body.title, date: body.date });
        return json({ bookings });
      case 'DELETE /api/bookings/b1':
        bookings = bookings.filter((b) => b.id !== 'b1');
        return json({ bookings });
      case 'GET /api/stats':
        return json({ occupancy: 62, tickets: 3 });
      case 'GET /api/activity':
        return json({ entries: ['Oak booked', 'Elm released', 'Fir cleaned'] });
      case 'POST /api/refresh':
        return json({ refreshed: true });
      case 'GET /api/invoices':
        return json(billing);
      case 'POST /api/invoices/pay':
        billing.paid = true;
        return json(billing);
      case 'GET /api/team':
        return json({ members });
      case 'POST /api/team/invite':
        if (!/^\S+@\S+$/.test(body.email)) return json({ reason: 'Enter a valid email' }, 422);
        members.push({ id: 'new', name: body.email.split('@')[0], role: 'Member' });
        return json({ members });
      case 'POST /api/team/role': {
        const member = members.find((m) => m.id === body.id);
        if (!flags.has('roleNotStored')) member.role = 'Admin';
        return json({ id: member.id, role: member.role });
      }
      case 'GET /api/profile':
        return json(profile);
      case 'PUT /api/profile':
        profile.name = flags.has('nameTruncated') ? body.name.split(' ')[0] : body.name;
        return json(profile);
      default:
        return { status: 404, contentType: 'text/plain', body: 'Not Found' };
    }
  };
}
