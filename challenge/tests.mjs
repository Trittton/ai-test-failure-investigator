// Browser tests for Harbor Desk. `d` records each step and performs real assertions.
// `v` overrides individual values or steps; the defaults are the correct test.

async function rooms(d) {
  await d.goto('/rooms');
  await d.count('.room', 4);
}

async function book(d, v, title, date) {
  await d.goto('/bookings');
  await d.count('#list li', 1);
  await d.fill('#title', title);
  await d.fill('#date', date);
  if (!v.skipAccept) await d.click('#accept');
  await d.click('#save');
  await d.text('#flash', 'Booking saved');
}

const members = (d, v, n) => d.count(v.memberRows ?? '#members li', n);

export const TESTS = {
  roomList: { title: 'rooms page lists all four rooms', run: async (d) => {
    await rooms(d);
    await d.text('#room-count', '4 rooms');
  } },
  roomFilter: { title: 'large filter keeps the two large rooms', run: async (d, v) => {
    await rooms(d);
    await d.click(v.filter ?? '#filter-large');
    await d.count('.room', 2);
  } },
  roomRate: { title: 'Oak shows its weekday rate of €40.00', run: async (d) => {
    await rooms(d);
    await d.text('#rate-oak', '€40.00/h');
  } },
  weekendRate: { title: 'Saturday adds a 25% surcharge to the €40.00 Oak rate', run: async (d) => {
    await rooms(d);
    await d.click('#day-sat');
    await d.text('#rate-oak', '€50.00/h');
  } },
  roomAction: { title: 'rooms page offers the booking action', run: async (d) => {
    await rooms(d);
    await d.text('#rooms-cta', 'Reserve a room');
  } },
  bookingCreate: { title: 'a new booking is saved and listed', run: async (d, v) => {
    await book(d, v, 'Design review', '2027-03-02');
    await d.count('#list li', 2);
  } },
  bookingSlot: { title: 'the Friday slot can be booked', run: async (d, v) => {
    await book(d, v, 'Retro', '2027-03-05');
  } },
  bookingCancel: { title: 'cancelling the only booking empties the list', run: async (d) => {
    await d.goto('/bookings');
    await d.click('li[data-id="b1"] button');
    await d.count('#list li', 0);
  } },
  bookingValidation: { title: 'a booking without a title is rejected', run: async (d) => {
    await d.goto('/bookings');
    await d.count('#list li', 1);
    await d.click('#accept');
    await d.click('#save');
    await d.text('#flash', 'Title is required');
  } },
  occupancy: { title: 'dashboard shows current occupancy', run: async (d, v) => {
    await d.goto(v.dashboardPath ?? '/dashboard');
    await d.text('#occupancy', '62%');
  } },
  openTickets: { title: 'dashboard shows the open ticket count', run: async (d, v) => {
    await d.goto(v.dashboardPath ?? '/dashboard');
    await d.text('#open-tickets', '3');
  } },
  activity: { title: 'dashboard lists recent activity', run: async (d) => {
    await d.goto('/dashboard');
    await d.count('#activity li', 3);
  } },
  refresh: { title: 'refresh reports that data is current', run: async (d) => {
    await d.goto('/dashboard');
    await d.click('#refresh');
    await d.text('#updated', 'Up to date');
  } },
  invoiceTotal: { title: 'amount due is €156.00 of invoices plus €30.00 tax', run: async (d) => {
    await d.goto('/billing');
    await d.text('#due', '€186.00');
  } },
  invoiceRows: { title: 'billing lists the three open invoices', run: async (d, v) => {
    await d.goto('/billing');
    await d.count('#invoices tr', v.invoiceCount ?? 3);
  } },
  payment: { title: 'paying all invoices clears the amount due', run: async (d) => {
    await d.goto('/billing');
    await d.count('#invoices tr', 3);
    await d.click('#pay');
    await d.text('#due', '€0.00');
  } },
  exportCsv: { title: 'invoices can be exported', run: async (d) => {
    await d.goto('/billing');
    await d.click('#export');
    await d.text('#export-status', 'Export ready');
  } },
  teamList: { title: 'team page lists three members', run: async (d, v) => {
    await d.goto('/team');
    await members(d, v, 3);
  } },
  teamInvite: { title: 'inviting a colleague adds them to the team', run: async (d, v) => {
    await d.goto('/team');
    await members(d, v, 3);
    await d.fill('#email', v.email ?? 'sam@example.test');
    await d.click('#invite');
    await d.text('#team-flash', 'Invitation sent');
    await members(d, v, 4);
  } },
  teamRole: { title: 'a member can be promoted to admin', run: async (d) => {
    await d.goto('/team');
    await d.click('#promote-ana');
    await d.text('#role-ana', 'Admin');
  } },
  profileName: { title: 'a saved display name survives reload', run: async (d, v) => {
    await d.goto('/settings');
    await d.value('#display', 'Robin');
    await d.fill('#display', 'Robin Hale');
    if (!v.skipSave) {
      await d.click('#save-profile');
      await d.text('#profile-flash', 'Saved');
    }
    await d.reload();
    await d.value('#display', 'Robin Hale');
  } },
  theme: { title: 'dark theme can be selected', run: async (d, v) => {
    await d.goto('/settings');
    await d.value('#display', 'Robin');
    await d.click(v.themeButton ?? '#theme-dark');
    await d.text('#theme-name', 'Dark');
  } },
  timezone: { title: 'settings show the account timezone', run: async (d) => {
    await d.goto('/settings');
    await d.text('#tz', 'Europe/Berlin');
  } },
};
