// Ground truth. Never give this file to the investigator or the baseline.
// expect: per test, the outcome of attempts 1..3 (F = fail, P = pass). Tests not listed must pass.
// on: attempts where a network fault is active (default: all).
const fail = (names, pattern = 'FFF') => Object.fromEntries(names.split(' ').map((n) => [n, pattern]));

export const DEV = [
  { cause: 'product', summary: 'The catalog holds a wrong price for one product.',
    shop: { wrongPrice: true }, expect: fail('catalogPrices productDetail deliveryTotal orderHistory') },
  { cause: 'product', summary: 'A rejected login response no longer carries a reason.',
    shop: { noReason: true }, expect: fail('loginRejected') },
  { cause: 'product', summary: 'A quantity update is answered as successful but never stored.',
    shop: { qtyNotStored: true }, expect: fail('quantityUpdate') },
  { cause: 'product', summary: 'The delivery fee is shown but not added to the total.',
    shop: { feeNotAdded: true }, expect: fail('deliveryTotal coupon orderHistory') },
  { cause: 'product', summary: 'A paid order is not recorded in order history.',
    shop: { orderNotRecorded: true }, expect: fail('orderHistory') },
  { cause: 'test', summary: 'The login test looks for an element that does not exist.',
    variant: { greeting: '#welcome' }, expect: fail('loginValid') },
  { cause: 'infrastructure', summary: 'A gateway intermittently returns 502 for order submission.',
    on: [1, 3], net: { path: '/api/orders', method: 'POST', status: 502, body: 'Bad Gateway' },
    expect: fail('checkoutConfirm checkoutValidation orderHistory cartCleared', 'FPF') },
];

export const EVAL = [
  { cause: 'product', summary: 'Money formatting drops trailing zeros.',
    shop: { shortMoney: true }, expect: fail('catalogPrices productDetail deliveryTotal freeDelivery coupon') },
  { cause: 'product', summary: 'The server truncates saved addresses.',
    shop: { shortAddress: true }, expect: fail('profileSave addressPrefill') },
  { cause: 'product', summary: 'Catalog search ignores the query.',
    shop: { searchIgnored: true }, expect: fail('search') },
  { cause: 'product', summary: 'Removing a cart line deletes the last line instead of the chosen one.',
    shop: { removesLast: true }, expect: fail('removeLine') },
  { cause: 'product', summary: 'Checkout accepts an order with a blank address.',
    shop: { blankAddressAccepted: true }, expect: fail('checkoutValidation') },

  { cause: 'test', summary: 'The shared payment helper submits before entering the address.',
    variant: { payBeforeAddress: true }, expect: fail('checkoutConfirm orderHistory cartCleared') },
  { cause: 'test', summary: 'The checkout test hard-codes an order number that comes from a shared sequence.',
    variant: { confirmation: 'Order A-1001 confirmed' }, expect: fail('checkoutConfirm', 'PFF') },
  { cause: 'test', summary: 'The category test clicks the wrong category button.',
    variant: { categoryButton: '#cat-home' }, expect: fail('categoryFilter') },
  { cause: 'test', summary: 'The search test types a term that matches no product name.',
    variant: { term: 'lamps' }, expect: fail('search') },
  { cause: 'test', summary: 'The empty-cart test asserts outdated wording.',
    variant: { emptyText: 'Your basket is empty' }, expect: fail('emptyCart') },

  { cause: 'infrastructure', summary: 'The connection is reset while loading the cart script.',
    net: { path: '/cart.js', abort: 'connectionreset' },
    expect: fail('quantityUpdate removeLine deliveryTotal freeDelivery coupon emptyCart cartCleared') },
  { cause: 'infrastructure', summary: 'The profile service intermittently times out at the gateway.',
    on: [1, 3], net: { path: '/api/profile', status: 504, body: 'Gateway Timeout' },
    expect: fail('profileSave addressPrefill', 'FPF') },
  { cause: 'infrastructure', summary: 'The inventory host name does not resolve.',
    net: { host: 'inventory.shop.test', abort: 'namenotresolved' }, expect: fail('productDetail') },
  { cause: 'infrastructure', summary: 'A search request intermittently times out in the network.',
    on: [2], net: { path: '/api/products', query: 'q', abort: 'timedout' }, expect: fail('search', 'PFP') },
  { cause: 'infrastructure', summary: 'The coupon service database is unavailable.',
    net: { path: '/api/coupon', status: 503, body: '{"reason":"Database connection pool exhausted"}' },
    expect: fail('coupon') },
];
