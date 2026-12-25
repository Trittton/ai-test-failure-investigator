// Ground truth (spoilers). Never give this file to an investigator.
// tests: the tests that must fail. on: attempts where the fault is active (default: all).
// flags change the app, variant changes the test code, net changes traffic at the browser boundary.
const f = (cause, tests, summary, how) => ({ cause, tests: tests.split(' '), summary, ...how });
const product = (...a) => f('product', ...a);
const test = (...a) => f('test', ...a);
const infra = (...a) => f('infrastructure', ...a);
const unknown = (...a) => f('unknown', ...a);
const FILES_HOST = 'files.app.test';

export const FAULTS = {
  P1: product('weekendRate', 'The weekend surcharge is 20% instead of 25%.', { flags: ['weekend20'] }),
  P2: product('invoiceTotal', 'Tax is left out of the amount due.', { flags: ['noTax'] }),
  P3: product('roomRate weekendRate invoiceTotal payment', 'Shared money formatting drops the decimals.', { flags: ['noDecimals'] }),
  P4: product('activity refresh', 'The dashboard script throws during start-up.', { flags: ['activityCrash'] }),
  P5: product('bookingCancel', 'Cancelling a booking intermittently raises an application error.', {
    on: [1, 2], net: { path: '/api/bookings/b1', method: 'DELETE', status: 500, body: '{"reason":"Cannot read property of undefined (booking.owner)"}' } }),
  P6: product('teamRole', 'A promotion is answered as successful but the role is not changed.', { flags: ['roleNotStored'] }),
  P7: product('profileName', 'The server keeps only the first word of a display name.', { flags: ['nameTruncated'] }),
  P8: product('bookingValidation', 'The server accepts a booking without a title.', { flags: ['blankTitleOk'] }),

  T1: test('roomFilter', 'The test clicks the small filter while checking large rooms.', { variant: { filter: '#filter-small' } }),
  T2: test('bookingCreate bookingSlot', 'The shared booking helper never accepts the terms.', { variant: { skipAccept: true } }),
  T3: test('teamList teamInvite', 'The shared member-row selector matches nothing.', { variant: { memberRows: '.member' } }),
  T4: test('invoiceRows', 'The test expects four invoices although three are open.', { variant: { invoiceCount: 4 } }),
  T5: test('theme', 'The theme selector matches both theme buttons.', { variant: { themeButton: '.theme' } }),
  T6: test('teamInvite', 'The test types an e-mail address without an @ sign.', { variant: { email: 'sam.example.test' } }),
  T7: test('occupancy openTickets', 'The dashboard tests open a misspelled path.', { variant: { dashboardPath: '/dashbord' } }),
  T8: test('profileName', 'The test reloads without saving the new name.', { variant: { skipSave: true } }),

  I1: infra('roomList roomFilter roomRate weekendRate roomAction', 'The connection is reset while loading the rooms script.', {
    net: { path: '/assets/rooms.js', abort: 'connectionreset' } }),
  I2: infra('invoiceTotal invoiceRows payment', 'The billing database is unavailable.', {
    net: { path: '/api/invoices', method: 'GET', status: 503, body: '{"reason":"Database connection pool exhausted"}' } }),
  I3: infra('exportCsv', 'The file service host name does not resolve.', { net: { host: FILES_HOST, abort: 'namenotresolved' } }),
  I4: infra('occupancy openTickets', 'A gateway intermittently fails the statistics request.', {
    on: [1, 3], net: { path: '/api/stats', status: 502, body: 'Bad Gateway' } }),
  I5: infra('bookingCreate bookingSlot bookingValidation', 'Saving a booking intermittently times out in the network.', {
    on: [2], net: { path: '/api/bookings', method: 'POST', abort: 'timedout' } }),
  I6: infra('teamList teamInvite teamRole', 'The team service times out at the gateway.', {
    net: { path: '/api/team', method: 'GET', status: 504, body: 'Gateway Timeout' } }),
  I7: infra('profileName', 'The profile service refuses connections for writes.', {
    net: { path: '/api/profile', method: 'PUT', abort: 'connectionrefused' } }),
  I8: infra('profileName theme timezone', 'The connection closes while loading the settings script.', {
    net: { path: '/assets/settings.js', abort: 'connectionclosed' } }),

  U1: unknown('roomAction', 'The action label differs: changed product wording or an outdated expectation.', { flags: ['ctaRenamed'] }),
  U2: unknown('exportCsv', 'The export control is not found: renamed by the product or a stale selector.', { flags: ['exportRenamed'] }),
  U3: unknown('activity', 'Activity is intermittently late: slow service, slow application or too short a wait.', {
    on: [2], net: { path: '/api/activity', delay: 4800 } }),
  U4: unknown('bookingSlot', 'The slot is reported as taken: colliding test data or a wrong conflict check.', { flags: ['slotTaken'] }),
};

// Each pair is active at the same time and touches disjoint sets of tests.
export const BATCHES = [
  ['P1', 'I2'], ['P2', 'I5'], ['P3', 'T3'], ['P4', 'T2'], ['P5', 'I1'], ['P6', 'I4'], ['P7', 'U3'],
  ['P8', 'I3'], ['T1', 'I7'], ['T4', 'I8'], ['T5', 'U4'], ['T6', 'U1'], ['T7', 'U2'], ['T8', 'I6'],
];
