const mongoose = require('mongoose');

const productReturnRequestSchema = new mongoose.Schema({
    customerID: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    reason: {
        type: String,
        required: true,
        trim: true,
        maxlength: 1000
    },
    proofImageData: {
        type: String,
        required: true,
        maxlength: 1500000,
        match: /^data:image\/(?:jpeg|png|webp);base64,/
    },
    status: {
        type: String,
        enum: ['Pending Vendor Approval', 'Approved', 'Declined'],
        default: 'Pending Vendor Approval',
        required: true
    },
    requestedAt: {
        type: Date,
        required: true,
        default: Date.now
    },
    reviewedAt: {
        type: Date,
        default: null
    }
}, { _id: false });

const orderItemSchema = new mongoose.Schema({
    productID: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Product',
        required: true
    },
    vendorID: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    productName: {
        type: String,
        required: true
    },
    vendorName: {
        type: String,
        required: true
    },
    businessId: {
        type: String,
        required: true
    },
    stockUnit: {
        type: String,
        enum: ['piece', 'kg'],
        required: true
    },
    quantity: {
        type: Number,
        required: true,
        min: 0.01
    },
    price: {
        type: Number,
        required: true,
        min: 0
    },
    returnRequest: {
        type: productReturnRequestSchema,
        default: null
    }
}, { _id: false });

const deliveryProofSchema = new mongoose.Schema({
    imageData: {
        type: String,
        required: true,
        maxlength: 1500000,
        match: /^data:image\/(?:jpeg|png|webp);base64,/
    },
    uploadedAt: {
        type: Date,
        required: true,
        default: Date.now
    }
}, { _id: false });

const unsuccessfulDeliveryReportSchema = new mongoose.Schema({
    customerID: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    courierID: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    courierName: {
        type: String,
        required: true
    },
    reason: {
        type: String,
        required: true,
        trim: true,
        maxlength: 1000
    },
    reportedAt: {
        type: Date,
        required: true,
        default: Date.now
    }
}, { _id: false });

const courierReviewSchema = new mongoose.Schema({
    customerID: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    rating: {
        type: Number,
        required: true,
        min: 1,
        max: 5,
        validate: Number.isInteger
    },
    comment: {
        type: String,
        trim: true,
        maxlength: 1000,
        default: ''
    },
    reviewedAt: {
        type: Date,
        required: true,
        default: Date.now
    }
}, { _id: false });

const storeReviewSchema = new mongoose.Schema({
    customerID: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    businessId: {
        type: String,
        required: true,
        trim: true,
        maxlength: 200
    },
    storeName: {
        type: String,
        required: true,
        trim: true,
        maxlength: 120
    },
    rating: {
        type: Number,
        required: true,
        min: 1,
        max: 5,
        validate: Number.isInteger
    },
    comment: {
        type: String,
        trim: true,
        maxlength: 1000,
        default: ''
    },
    reviewedAt: {
        type: Date,
        required: true,
        default: Date.now
    }
}, { _id: false });

const orderSchema = new mongoose.Schema({
    orderNumber: {
        type: String,
        required: true
    },
    customerID: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true
    },
    customerName: {
        type: String,
        required: true
    },
    address: {
        type: String,
        required: true,
        trim: true
    },
    items: {
        type: [orderItemSchema],
        required: true,
        validate: items => items.length > 0
    },
    itemsSubtotal: {
        type: Number,
        required: true,
        min: 0
    },
    deliveryFee: {
        type: Number,
        required: true,
        default: 58,
        min: 0
    },
    totalAmount: {
        type: Number,
        required: true,
        min: 0
    },
    paymentStatus: {
        type: String,
        required: true
    },
    paymentMethod: {
        type: String,
        enum: ['Cash on Delivery', 'GCash', 'Maya'],
        required: true
    },
    orderStatus: {
        type: String,
        enum: ['Pending', 'Packed', 'Out for Delivery', 'Delivered', 'Unsuccessful Delivery'],
        default: 'Pending',
        required: true
    },
    courierID: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        default: null
    },
    courierName: {
        type: String,
        default: 'Unassigned'
    },
    declinedBy: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
    }],
    packedBy: [{
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User'
    }],
    pickupAt: {
        type: Date,
        default: null
    },
    estimatedDeliveryAt: {
        type: Date,
        default: null
    },
    deliveryConfirmedAt: {
        type: Date,
        default: null
    },
    deliveryFailureAt: {
        type: Date,
        default: null
    },
    deliveryFailureReason: {
        type: String,
        trim: true,
        default: null
    },
    deliveryProof: {
        type: [deliveryProofSchema],
        default: []
    },
    unsuccessfulDeliveryReport: {
        type: unsuccessfulDeliveryReportSchema,
        default: null
    },
    courierReview: {
        type: courierReviewSchema,
        default: null
    },
    storeReviews: {
        type: [storeReviewSchema],
        default: []
    }
}, { timestamps: true });

module.exports = mongoose.model('Order', orderSchema);
