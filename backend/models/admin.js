const mongoose = require('mongoose');

const adminSchema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
        trim: true
    },
    email: {
        type: String,
        required: true,
        trim: true,
        lowercase: true,
        unique: true
    },
    role: {
        type: String,
        required: true,
        enum: ['Admin'],
        default: 'Admin'
    },
    adminTitle: {
        type: String,
        trim: true,
        maxlength: 80,
        default: 'Admin'
    },
    adminLevel: {
        type: String,
        enum: ['super_admin', 'sub_admin'],
        default: 'sub_admin'
    },
    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Admin',
        default: null
    },
    password: {
        type: String,
        required: true,
        select: false
    },
    contactNumber: {
        type: String,
        required: true,
        trim: true,
        unique: true
    },
    address: {
        type: String,
        required: true,
        trim: true
    },
    deletedAt: {
        type: Date,
        default: null
    }
}, {
    collection: 'atudta_admins',
    timestamps: true
});

module.exports = mongoose.model('Admin', adminSchema, 'atudta_admins');
