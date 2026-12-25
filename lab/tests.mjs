// Browser checks. `t` is the recording driver; `v` holds values a test revision may carry.
const ADDRESS = '12 Harbour Street, Copenhagen';

async function signIn(t) {
  await t.goto('/login');
  await t.fill('#email', 'dana@shop.test');
  await t.fill('#password', 'orchid-42');
  await t.click('#submit');
  await t.text('#greeting', 'Hello, Dana');
}

async function add(t, id, count) {
  await t.goto('/');
  await t.click(`#add-${id}`);
  await t.text('#badge', String(count));
}

async function pay(t, v) {
  await t.goto('/checkout');
  if (v.payBeforeAddress) await t.click('#place');
  await t.fill('#address', ADDRESS);
  if (!v.payBeforeAddress) await t.click('#place');
}

async function placeOrder(t, v, id) {
  await signIn(t);
  await add(t, id, 1);
  await pay(t, v);
  await t.text('#confirm', /^Order A-\d+ confirmed$/);
}

export const TESTS = {
  catalogPrices: {
    title: 'catalog lists current prices',
    async run(t) {
      await t.goto('/');
      await t.text('#price-p1', '€18.00');
      await t.text('#price-p2', '€24.50');
    },
  },
  productDetail: {
    title: 'product page shows price and stock',
    async run(t) {
      await t.goto('/product?id=p2');
      await t.text('#price', '€24.50');
      await t.text('#stock', 'In stock: 8');
    },
  },
  search: {
    title: 'search narrows the catalog',
    async run(t, v) {
      await t.goto('/');
      await t.count('.card', 4);
      await t.fill('#search', v.term ?? 'lamp');
      await t.click('#search-btn');
      await t.count('.card', 1);
      await t.visible('#name-p3');
    },
  },
  categoryFilter: {
    title: 'category filter shows office products',
    async run(t, v) {
      await t.goto('/');
      await t.count('.card', 4);
      await t.click(v.categoryButton ?? '#cat-office');
      await t.count('.card', 2);
      await t.visible('#name-p3');
    },
  },
  loginValid: {
    title: 'valid login greets the customer',
    async run(t, v) {
      await t.goto('/login');
      await t.fill('#email', 'dana@shop.test');
      await t.fill('#password', 'orchid-42');
      await t.click('#submit');
      await t.text(v.greeting ?? '#greeting', 'Hello, Dana');
    },
  },
  loginRejected: {
    title: 'rejected login explains why',
    async run(t) {
      await t.goto('/login');
      await t.fill('#email', 'dana@shop.test');
      await t.fill('#password', 'not-the-password');
      await t.click('#submit');
      await t.text('#login-error', 'Email or password is incorrect');
    },
  },
  logout: {
    title: 'logout returns to guest state',
    async run(t) {
      await signIn(t);
      await t.click('#logout');
      await t.text('#greeting', 'Guest');
    },
  },
  quantityUpdate: {
    title: 'changed quantity survives reload',
    async run(t) {
      await add(t, 'p1', 1);
      await t.goto('/cart');
      await t.fill('#qty-p1', '3');
      await t.click('#update-p1');
      await t.text('#status', 'Cart updated');
      await t.reload();
      await t.value('#qty-p1', '3');
    },
  },
  removeLine: {
    title: 'removed line leaves the cart',
    async run(t) {
      await add(t, 'p1', 1);
      await add(t, 'p4', 2);
      await t.goto('/cart');
      await t.click('#remove-p1');
      await t.text('#status', 'Item removed');
      await t.count('.line', 1);
      await t.visible('#qty-p4');
    },
  },
  deliveryTotal: {
    title: 'cart total includes delivery fee',
    async run(t) {
      await add(t, 'p2', 1);
      await t.goto('/cart');
      await t.text('#subtotal', '€24.50');
      await t.text('#delivery', '€4.99');
      await t.text('#total', '€29.49');
    },
  },
  freeDelivery: {
    title: 'large orders ship free',
    async run(t) {
      await add(t, 'p3', 1);
      await add(t, 'p3', 2);
      await t.goto('/cart');
      await t.text('#delivery', '€0.00');
      await t.text('#total', '€78.00');
    },
  },
  coupon: {
    title: 'coupon reduces the total',
    async run(t) {
      await add(t, 'p3', 1);
      await t.goto('/cart');
      await t.fill('#coupon', 'SAVE10');
      await t.click('#apply');
      await t.text('#status', 'Coupon applied');
      await t.text('#discount', '-€3.90');
      await t.text('#total', '€40.09');
    },
  },
  emptyCart: {
    title: 'empty cart is explained',
    async run(t, v) {
      await t.goto('/cart');
      await t.text('#empty', v.emptyText ?? 'Your cart is empty');
    },
  },
  checkoutConfirm: {
    title: 'checkout confirms the order',
    async run(t, v) {
      await signIn(t);
      await add(t, 'p1', 1);
      await pay(t, v);
      await t.text('#confirm', v.confirmation ?? /^Order A-\d+ confirmed$/);
    },
  },
  checkoutValidation: {
    title: 'checkout requires an address',
    async run(t) {
      await signIn(t);
      await add(t, 'p1', 1);
      await t.goto('/checkout');
      await t.click('#place');
      await t.text('#checkout-error', 'Address is required');
    },
  },
  orderHistory: {
    title: 'paid order appears in history',
    async run(t, v) {
      await placeOrder(t, v, 'p2');
      await t.goto('/orders');
      await t.text('#orders-state', 'Loaded');
      await t.count('.order', 1);
      await t.text('.order-total', '€29.49');
    },
  },
  cartCleared: {
    title: 'cart is emptied after payment',
    async run(t, v) {
      await placeOrder(t, v, 'p1');
      await t.goto('/cart');
      await t.text('#empty', 'Your cart is empty');
    },
  },
  profileSave: {
    title: 'saved address is kept',
    async run(t) {
      await signIn(t);
      await t.goto('/profile');
      await t.fill('#address', ADDRESS);
      await t.click('#save');
      await t.text('#saved', 'Saved');
      await t.reload();
      await t.value('#address', ADDRESS);
    },
  },
  addressPrefill: {
    title: 'checkout prefills the saved address',
    async run(t) {
      await signIn(t);
      await t.goto('/profile');
      await t.fill('#address', ADDRESS);
      await t.click('#save');
      await t.text('#saved', 'Saved');
      await t.goto('/checkout');
      await t.value('#address', ADDRESS);
    },
  },
};
