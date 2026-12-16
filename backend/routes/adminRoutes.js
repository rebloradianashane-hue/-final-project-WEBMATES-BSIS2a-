const express = require('express');
const mongoose = require('mongoose');
const User = require('../models/user');
const Admin = require('../models/admin');
const Product = require('../models/product');
const Order = require('../models/order');
const Review = require('../models/review');
const Delivery = require('../models/delivery');
const Payment = require('../models/payment');
const { requireSession, revokeUserSessions } = require('../middleware/sessionAuth');
const { publicAccount } = require('../utils/account');
const { getMonthlyVendorEarnings } = require('../utils/vendorAgreement');

const router = express.Router();
router.use(requireSession, (req, res, next) => {
  if (req.authUser.role !== 'Admin') {
    return res.status(403).json({ error: 'Admin access required.' });
  }
  return next();
});

function isSuperAdmin(user) {
  return user.role === 'Admin' && user.adminLevel === 'super_admin';
}

router.get('/dashboard', async (req, res) => {
  try {
    const [
      activeUserAccounts, suspendedUserAccounts, legacyAdmins, storedAdmins,
      customers, vendors, riders,
      products, orders, reviews, deliveries, payments
    ] = await Promise.all([
      User.countDocuments({ role: { $ne: 'Admin' }, deletedAt: null }),
      User.countDocuments({ role: { $ne: 'Admin' }, deletedAt: { $ne: null } }),
      User.find({ role: 'Admin' }).select('_id deletedAt').lean(),
      Admin.find().select('_id deletedAt').lean(),
      User.countDocuments({ role: 'Customer', deletedAt: null }),
      User.countDocuments({ role: 'Vendor', deletedAt: null }),
      User.countDocuments({ role: 'Rider', deletedAt: null }),
      Product.countDocuments(),
      Order.countDocuments(),
      Review.countDocuments(),
      Delivery.countDocuments(),
      Payment.countDocuments()
    ]);
    const adminStates = new Map();
    for (const admin of legacyAdmins) {
      adminStates.set(String(admin._id), admin.deletedAt);
    }
    for (const admin of storedAdmins) {
      adminStates.set(String(admin._id), admin.deletedAt);
    }
    const adminStateValues = [...adminStates.values()];
    const activeAdmins = adminStateValues.filter(deletedAt => !deletedAt).length;
    const suspendedAdmins = adminStateValues.length - activeAdmins;
    const activeUsers = activeUserAccounts + activeAdmins;
    const suspendedUsers = suspendedUserAccounts + suspendedAdmins;
    const admins = activeAdmins;
    return res.json({
      currentAdminLevel: req.authUser.adminLevel || 'sub_admin',
      users: { active: activeUsers, suspended: suspendedUsers, customers, vendors, riders, admins },
      products,
      orders,
      reviews,
      deliveries,
      payments
    });
  } catch (error) {
    console.error('Could not load admin dashboard:', error);
    return res.status(500).json({ error: 'Could not load dashboard data.' });
  }
});

router.get('/records/:type', async (req, res) => {
  const { type } = req.params;
  if (!['riders', 'customers', 'vendors', 'orders', 'products', 'deliveries'].includes(type)) {
    return res.status(404).json({ error: 'Admin record type not found.' });
  }

  try {
    let records;
    if (['riders', 'customers', 'vendors'].includes(type)) {
      const role = { riders: 'Rider', customers: 'Customer', vendors: 'Vendor' }[type];
      const fields = type === 'riders'
        ? 'name email contactNumber licenseNumber deletedAt createdAt'
        : type === 'vendors'
          ? 'name email contactNumber stallName businessRole vendorAgreementVersion vendorAgreementAcceptedAt deletedAt createdAt'
          : 'name email contactNumber deletedAt createdAt';
      records = await User.find({ role })
        .select(fields)
        .sort({ createdAt: -1 })
        .lean();
      if (type === 'riders') {
        const riderIds = records.map(rider => rider._id);
        const riderOrders = riderIds.length
          ? await Order.find({ courierID: { $in: riderIds } })
            .select('courierID orderNumber orderStatus courierReview.rating unsuccessfulDeliveryReport.reason unsuccessfulDeliveryReport.reportedAt')
            .lean()
          : [];
        const performanceByRider = new Map(riderIds.map(id => [String(id), {
          completedDeliveries: 0,
          ratings: [],
          reports: []
        }]));
        riderOrders.forEach(order => {
          const performance = performanceByRider.get(String(order.courierID));
          if (!performance) {
            return;
          }
          if (order.orderStatus === 'Delivered') {
            performance.completedDeliveries += 1;
          }
          if (order.courierReview?.rating) {
            performance.ratings.push(order.courierReview.rating);
          }
          if (order.unsuccessfulDeliveryReport) {
            performance.reports.push({
              orderNumber: order.orderNumber,
              reason: order.unsuccessfulDeliveryReport.reason,
              reportedAt: order.unsuccessfulDeliveryReport.reportedAt
            });
          }
        });
        records = records.map(rider => {
          const performance = performanceByRider.get(String(rider._id));
          const ratingCount = performance.ratings.length;
          const averageRating = ratingCount
            ? performance.ratings.reduce((total, rating) => total + rating, 0) / ratingCount
            : null;
          return {
            ...rider,
            completedDeliveries: performance.completedDeliveries,
            averageRating,
            ratingCount,
            reportCount: performance.reports.length,
            reportDetails: performance.reports
              .sort((a, b) => new Date(b.reportedAt) - new Date(a.reportedAt))
              .slice(0, 5),
            performanceNeedsReview: performance.reports.length > 0 ||
              (averageRating !== null && averageRating < 3)
          };
        });
      } else if (type === 'vendors') {
        const earningsByVendor = await getMonthlyVendorEarnings(records);
        records = records.map(vendor => ({
          ...vendor,
          earnings: earningsByVendor.get(String(vendor._id))
        }));
      }
    } else if (type === 'products') {
      records = await Product.find()
        .select('vendorID productName price stock stockUnit category inStock deletedAt createdAt')
        .populate('vendorID', 'name')
        .sort({ createdAt: -1 })
        .lean();
    } else if (type === 'orders') {
      records = await Order.find()
        .select('orderNumber customerName items.productName items.quantity items.stockUnit totalAmount paymentMethod paymentStatus orderStatus courierName createdAt')
        .sort({ createdAt: -1 })
        .lean();
    } else {
      records = await Delivery.find()
        .select('orderID courierName courierID deliveryStatus estimatedDeliveryDate pickupAt deliveredAt createdAt')
        .populate('orderID', 'orderNumber')
        .populate('courierID', 'name')
        .sort({ createdAt: -1 })
        .lean();
    }

    return res.json(records);
  } catch (error) {
    console.error(`Could not load admin ${type} records:`, error);
    return res.status(500).json({ error: `Could not load ${type}.` });
  }
});

router.post('/users', async (req, res) => {
  if (!isSuperAdmin(req.authUser)) {
    return res.status(403).json({ error: 'Only the ATUDTA Super Admin can create Admin Users.' });
  }

  const { name, email, password, contactNumber, address, adminTitle } = req.body || {};
  if (typeof name !== 'string' || !name.trim()) {
    return res.status(400).json({ error: 'Admin name is required.' });
  }
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return res.status(400).json({ error: 'Valid Admin email is required.' });
  }
  if (typeof password !== 'string' || password.length < 6 ||
      !/[A-Z]/.test(password) || !/[0-9]/.test(password)) {
    return res.status(400).json({ error: 'Password must have at least 6 characters, one uppercase letter, and one number.' });
  }
  if (typeof contactNumber !== 'string' || !/^09\d{9}$/.test(contactNumber.trim())) {
    return res.status(400).json({ error: 'Enter a valid 11-digit Admin mobile number starting with 09.' });
  }
  if (typeof address !== 'string' || !address.trim()) {
    return res.status(400).json({ error: 'Admin address is required.' });
  }
  if (typeof adminTitle !== 'string' || !adminTitle.trim() || adminTitle.trim().length > 80) {
    return res.status(400).json({ error: 'Enter an Admin role or position up to 80 characters.' });
  }

  try {
    const { createAccount } = require('../utils/account');
    const adminUser = await createAccount({
      name: name.trim(),
      email: email.trim().toLowerCase(),
      password,
      contactNumber: contactNumber.trim(),
      address: address.trim(),
      role: 'Admin',
      adminTitle: adminTitle.trim(),
      adminLevel: 'sub_admin',
      createdBy: req.authUser._id
    });
    return res.status(201).json({
      message: `Admin user ${adminUser.email} was created successfully.`,
      user: { ...publicAccount(adminUser), accountType: 'admin' }
    });
  } catch (error) {
    if (error.code === 11000) {
      return res.status(409).json({ error: 'Email or contact number is already registered.' });
    }
    console.error('Could not create Admin User:', error);
    return res.status(500).json({ error: 'Could not create the Admin User account.' });
  }
});

router.get('/users', async (req, res) => {
  try {
    let users;
    if (isSuperAdmin(req.authUser)) {
      const [userAccounts, adminAccounts, legacyAdminAccounts] = await Promise.all([
        User.find({ role: { $ne: 'Admin' } }).sort({ createdAt: -1 }),
        Admin.find().populate('createdBy', 'name email').sort({ createdAt: -1 }),
        User.find({ role: 'Admin' }).populate('createdBy', 'name email').sort({ createdAt: -1 })
      ]);
      const storedAdminIds = new Set(adminAccounts.map(admin => String(admin._id)));
      users = [
        ...userAccounts.map(user => ({ ...publicAccount(user), accountType: 'user' })),
        ...adminAccounts.map(admin => ({ ...publicAccount(admin), accountType: 'admin' })),
        ...legacyAdminAccounts
          .filter(admin => !storedAdminIds.has(String(admin._id)))
          .map(admin => ({ ...publicAccount(admin), accountType: 'admin' }))
      ];
    } else {
      const userAccounts = await User.find({ role: { $ne: 'Admin' } }).sort({ createdAt: -1 });
      users = userAccounts.map(user => ({ ...publicAccount(user), accountType: 'user' }));
    }
    return res.json(users);
  } catch (error) {
    console.error('Could not load admin users:', error);
    return res.status(500).json({ error: 'Could not load users.' });
  }
});

router.patch('/users/:id/status', async (req, res) => {
  const { suspended, accountType } = req.body || {};
  if (typeof suspended !== 'boolean') {
    return res.status(400).json({ error: 'Suspended must be true or false.' });
  }
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid user ID.' });
  }
  if (accountType !== undefined && !['admin', 'user'].includes(accountType)) {
    return res.status(400).json({ error: 'Account type must be admin or user.' });
  }

  try {
    const AccountModel = accountType === 'admin'
      ? Admin
      : accountType === 'user'
        ? User
        : null;
    let target = AccountModel ? await AccountModel.findById(req.params.id) : await User.findById(req.params.id);
    let targetModel = AccountModel || User;
    if (!target && accountType === 'admin') {
      target = await User.findOne({ _id: req.params.id, role: 'Admin' });
      targetModel = User;
    } else if (!target && !AccountModel) {
      target = await Admin.findById(req.params.id);
      targetModel = Admin;
    }
    if (!target) {
      return res.status(404).json({ error: 'User not found.' });
    }
    if (targetModel.modelName === req.authUser.constructor.modelName &&
        String(req.authUser._id) === req.params.id) {
      return res.status(400).json({ error: 'You cannot suspend your own admin account.' });
    }
    if (target.role === 'Admin' && !isSuperAdmin(req.authUser)) {
      return res.status(403).json({ error: 'Only the ATUDTA Super Admin can manage admin accounts.' });
    }
    if (target.adminLevel === 'super_admin') {
      return res.status(403).json({ error: 'The ATUDTA Super Admin account cannot be suspended.' });
    }
    if (target.role === 'Admin' && isSuperAdmin(req.authUser) &&
        String(target.createdBy || '') !== String(req.authUser._id)) {
      return res.status(403).json({ error: 'You can only manage Admin Users created under your account.' });
    }

    target.deletedAt = suspended ? new Date() : null;
    await target.save();
    if (suspended) {
      revokeUserSessions(target._id, targetModel.modelName);
    }
    return res.json({
      message: suspended ? 'User suspended successfully.' : 'User restored successfully.',
      user: { ...publicAccount(target), accountType: targetModel === Admin ? 'admin' : 'user' }
    });
  } catch (error) {
    console.error('Could not update user status:', error);
    return res.status(500).json({ error: 'Could not update user status.' });
  }
});

router.delete('/users/:id', async (req, res) => {
  if (!mongoose.isValidObjectId(req.params.id)) {
    return res.status(400).json({ error: 'Invalid user ID.' });
  }
  if (String(req.authUser._id) === req.params.id) {
    return res.status(400).json({ error: 'You cannot delete your own Super Admin account.' });
  }
  if (!isSuperAdmin(req.authUser)) {
    return res.status(403).json({ error: 'Only the ATUDTA Super Admin can delete Admin Users.' });
  }

  try {
    let targetModel = Admin;
    let target = await Admin.findById(req.params.id);
    if (!target) {
      target = await User.findOne({ _id: req.params.id, role: 'Admin' });
      targetModel = User;
    }
    if (!target) {
      return res.status(404).json({ error: 'Admin User not found.' });
    }
    if (target.role !== 'Admin' || target.adminLevel !== 'sub_admin') {
      return res.status(403).json({ error: 'Only subordinate Admin Users can be deleted.' });
    }
    if (String(target.createdBy || '') !== String(req.authUser._id)) {
      return res.status(403).json({ error: 'You can only delete Admin Users created under your account.' });
    }

    await targetModel.deleteOne({ _id: target._id });
    revokeUserSessions(target._id, targetModel.modelName);
    return res.json({ message: `Admin User ${target.email} was deleted successfully.` });
  } catch (error) {
    console.error('Could not delete Admin User:', error);
    return res.status(500).json({ error: 'Could not delete the Admin User.' });
  }
});

module.exports = router;
