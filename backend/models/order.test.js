const assert = require('node:assert/strict');
const test = require('node:test');
const Order = require('./order');

const customerID = '507f1f77bcf86cd799439011';
const productID = '507f1f77bcf86cd799439012';
const vendorID = '507f1f77bcf86cd799439013';

function makeOrder(rating, comment = '') {
    return new Order({
        orderNumber: 'ORD-TEST',
        customerID,
        customerName: 'Test Customer',
        address: 'Test Address',
        items: [{
            productID,
            vendorID,
            productName: 'Test Product',
            vendorName: 'Test Vendor',
            businessId: 'vendor:test',
            stockUnit: 'piece',
            quantity: 1,
            price: 10
        }],
        itemsSubtotal: 10,
        totalAmount: 68,
        paymentStatus: 'Paid Digital',
        paymentMethod: 'GCash',
        courierReview: { customerID, rating, comment }
    });
}

test('courier review accepts integer ratings from 1 through 5', async () => {
    await assert.doesNotReject(() => makeOrder(1).validate());
    await assert.doesNotReject(() => makeOrder(5).validate());
});

test('courier review rejects ratings outside 1 through 5 and fractional ratings', async () => {
    for (const rating of [0, 6, 2.5]) {
        await assert.rejects(makeOrder(rating).validate(), error => Boolean(error.errors['courierReview.rating']));
    }
});

test('courier review comments are limited to 1000 characters', async () => {
    await assert.doesNotReject(() => makeOrder(5, 'a'.repeat(1000)).validate());
    await assert.rejects(
        makeOrder(5, 'a'.repeat(1001)).validate(),
        error => Boolean(error.errors['courierReview.comment'])
    );
});

function makeStoreReviewOrder(rating, comment = '') {
    const order = makeOrder(5);
    order.storeReviews.push({
        customerID,
        businessId: 'vendor:test',
        storeName: 'Test Vendor',
        rating,
        comment
    });
    return order;
}

test('store reviews accept integer ratings from 1 through 5', async () => {
    await assert.doesNotReject(() => makeStoreReviewOrder(1).validate());
    await assert.doesNotReject(() => makeStoreReviewOrder(5).validate());
});

test('store reviews reject ratings outside 1 through 5 and fractional ratings', async () => {
    for (const rating of [0, 6, 2.5]) {
        await assert.rejects(
            makeStoreReviewOrder(rating).validate(),
            error => Boolean(error.errors['storeReviews.0.rating'])
        );
    }
});
