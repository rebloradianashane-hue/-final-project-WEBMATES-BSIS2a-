const assert = require('node:assert/strict');
const test = require('node:test');
const {
  VENDOR_AGREEMENT_TERMS,
  VENDOR_AGREEMENT_VERSION,
  calculateMonthlyVendorEarnings,
  getManilaMonthRange,
  isVendorAgreementAccepted
} = require('./vendorAgreement');

const vendor = {
  _id: 'vendor-1',
  vendorAgreementVersion: VENDOR_AGREEMENT_VERSION,
  vendorAgreementAcceptedAt: new Date('2025-03-10T00:00:00.000Z')
};

test('exposes agreement terms as titled clauses', () => {
  assert.ok(Array.isArray(VENDOR_AGREEMENT_TERMS));
  assert.ok(VENDOR_AGREEMENT_TERMS.length > 0);
  assert.ok(VENDOR_AGREEMENT_TERMS.every(term =>
    typeof term.title === 'string' && typeof term.description === 'string'
  ));
});

function eligibleOrder(overrides = {}) {
  return {
    orderStatus: 'Delivered',
    paymentStatus: 'Paid Digital',
    createdAt: new Date('2025-03-11T00:00:00.000Z'),
    deliveryConfirmedAt: new Date('2025-03-12T00:00:00.000Z'),
    items: [{ vendorID: vendor._id, price: 10.11, quantity: 3 }],
    ...overrides
  };
}

test('reports completed paid vendor sales and excludes unpaid, undelivered, and out-of-period orders', () => {
  const period = getManilaMonthRange(new Date('2025-03-15T00:00:00.000Z'));
  const summaries = calculateMonthlyVendorEarnings([vendor], [
    eligibleOrder(),
    eligibleOrder({
      createdAt: new Date('2025-03-09T23:59:59.999Z'),
      items: [{ vendorID: vendor._id, price: 12.34, quantity: 1 }]
    }),
    eligibleOrder({ paymentStatus: 'Pending COD' }),
    eligibleOrder({ orderStatus: 'Out for Delivery' }),
    eligibleOrder({ deliveryConfirmedAt: new Date('2025-03-31T16:00:00.000Z') })
  ], period);

  assert.deepEqual(summaries.get(vendor._id), {
    period: 'March 2025',
    agreementAccepted: true,
    agreementAcceptedAt: vendor.vendorAgreementAcceptedAt,
    eligibleOrderCount: 2,
    eligibleProductSubtotal: 42.67
  });
});

test('requires a new produce agreement acceptance without suppressing historical sales', () => {
  const period = getManilaMonthRange(new Date('2025-03-15T00:00:00.000Z'));
  const previousAgreementVendor = {
    ...vendor,
    vendorAgreementVersion: 'monthly-platform-fee-3-percent-v1'
  };
  const summaries = calculateMonthlyVendorEarnings([previousAgreementVendor], [
    eligibleOrder({ items: [{ vendorID: vendor._id, price: 0.16, quantity: 1 }] }),
    eligibleOrder({ items: [{ vendorID: vendor._id, price: 0.16, quantity: 1 }] })
  ], period);

  assert.equal(isVendorAgreementAccepted(previousAgreementVendor), false);
  assert.equal(summaries.get(vendor._id).agreementAccepted, false);
  assert.equal(summaries.get(vendor._id).eligibleProductSubtotal, 0.32);
  assert.equal(summaries.get(vendor._id).eligibleOrderCount, 2);
});
