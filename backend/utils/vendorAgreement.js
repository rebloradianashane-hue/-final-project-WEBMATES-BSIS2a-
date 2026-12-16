const Order = require('../models/order');

const VENDOR_AGREEMENT_VERSION = 'fresh-produce-honesty-v1';
const PAID_PAYMENT_STATUSES = ['Paid', 'Paid Digital', 'Paid COD'];
const VENDOR_AGREEMENT_TERMS = [
  {
    title: 'Honest product descriptions',
    description: 'Describe every product truthfully, including its freshness and condition.'
  },
  {
    title: 'Fresh produce quality',
    description: 'Only advertise produce as fresh when it is fresh, clean, and fit for sale. Do not list or sell spoiled, stale, or damaged produce as fresh.'
  },
  {
    title: 'Changes to product quality',
    description: 'Remove or update listings when product quality changes. Promptly notify customers if an item they ordered is no longer fresh.'
  }
];

function isVendorAgreementAccepted(vendor) {
  return Boolean(
    vendor &&
    vendor.vendorAgreementVersion === VENDOR_AGREEMENT_VERSION &&
    vendor.vendorAgreementAcceptedAt
  );
}

function getManilaMonthRange(now = new Date()) {
  const dateParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Manila',
    year: 'numeric',
    month: 'numeric'
  }).formatToParts(now);
  const year = Number(dateParts.find(part => part.type === 'year').value);
  const month = Number(dateParts.find(part => part.type === 'month').value);
  const manilaOffsetMs = 8 * 60 * 60 * 1000;

  return {
    start: new Date(Date.UTC(year, month - 1, 1) - manilaOffsetMs),
    end: new Date(Date.UTC(year, month, 1) - manilaOffsetMs),
    label: new Intl.DateTimeFormat('en-PH', {
      timeZone: 'Asia/Manila',
      month: 'long',
      year: 'numeric'
    }).format(now)
  };
}

function calculateMonthlyVendorEarnings(vendors, orders, period) {
  const vendorList = Array.isArray(vendors) ? vendors : [vendors];
  const summaries = new Map();

  for (const vendor of vendorList) {
    const id = String(vendor._id);
    const accepted = isVendorAgreementAccepted(vendor);
    summaries.set(id, {
      period: period.label,
      agreementAccepted: accepted,
      agreementAcceptedAt: accepted ? vendor.vendorAgreementAcceptedAt : null,
      eligibleOrderCount: 0,
      eligibleProductSubtotal: 0
    });
  }

  const vendorIds = new Set(vendorList.map(vendor => String(vendor._id)));
  const salesCentsByVendor = new Map();
  const orderCountByVendor = new Map();
  for (const order of orders) {
    const deliveryDate = new Date(order.deliveryConfirmedAt);
    if (!Number.isFinite(deliveryDate.getTime())) {
      continue;
    }
    if (order.orderStatus !== 'Delivered' ||
        !PAID_PAYMENT_STATUSES.includes(order.paymentStatus) ||
        deliveryDate < period.start || deliveryDate >= period.end) {
      continue;
    }

    const salesCentsForOrder = new Map();
    for (const item of order.items || []) {
      const vendorId = String(item.vendorID);
      if (!vendorIds.has(vendorId)) {
        continue;
      }

      const lineSubtotal = Number(item.price) * Number(item.quantity);
      if (!Number.isFinite(lineSubtotal) || lineSubtotal < 0) {
        continue;
      }
      salesCentsForOrder.set(
        vendorId,
        (salesCentsForOrder.get(vendorId) || 0) + lineSubtotal
      );
    }

    for (const [vendorId, subtotal] of salesCentsForOrder) {
      if (subtotal <= 0) {
        continue;
      }
      salesCentsByVendor.set(
        vendorId,
        (salesCentsByVendor.get(vendorId) || 0) + Math.round(subtotal * 100)
      );
      orderCountByVendor.set(vendorId, (orderCountByVendor.get(vendorId) || 0) + 1);
    }
  }

  for (const vendor of vendorList) {
    const vendorId = String(vendor._id);
    const grossCents = salesCentsByVendor.get(vendorId) || 0;
    const summary = summaries.get(vendorId);
    summary.eligibleOrderCount = orderCountByVendor.get(vendorId) || 0;
    summary.eligibleProductSubtotal = grossCents / 100;
  }

  return summaries;
}

async function getMonthlyVendorEarnings(vendors, now = new Date()) {
  const vendorList = Array.isArray(vendors) ? vendors : [vendors];
  const period = getManilaMonthRange(now);
  if (!vendorList.length) {
    return calculateMonthlyVendorEarnings(vendorList, [], period);
  }

  const orders = await Order.find({
    orderStatus: 'Delivered',
    paymentStatus: { $in: PAID_PAYMENT_STATUSES },
    deliveryConfirmedAt: { $gte: period.start, $lt: period.end },
    'items.vendorID': { $in: vendorList.map(vendor => vendor._id) }
  })
    .select('createdAt deliveryConfirmedAt orderStatus paymentStatus items.vendorID items.price items.quantity')
    .lean();

  return calculateMonthlyVendorEarnings(vendorList, orders, period);
}

module.exports = {
  VENDOR_AGREEMENT_TERMS,
  VENDOR_AGREEMENT_VERSION,
  calculateMonthlyVendorEarnings,
  getManilaMonthRange,
  getMonthlyVendorEarnings,
  isVendorAgreementAccepted
};
