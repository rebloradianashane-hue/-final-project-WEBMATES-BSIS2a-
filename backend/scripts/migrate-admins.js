const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mongoose = require('mongoose');
const User = require('../models/user');
const Admin = require('../models/admin');

function storedValue(value) {
    if (value === undefined || value === null) {
        return null;
    }
    return value instanceof Date ? value.toISOString() : String(value);
}

function matchesMigratedAdmin(existing, legacyAdmin) {
    const fields = [
        'name', 'email', 'contactNumber', 'password', 'address',
        'role', 'adminLevel', 'createdBy', 'deletedAt', 'createdAt', 'updatedAt'
    ];
    return String(existing._id) === String(legacyAdmin._id) &&
        fields.every(field => storedValue(existing[field]) === storedValue(legacyAdmin[field]));
}

function matchesDuplicateIdentity(existing, legacyAdmin) {
    return String(existing._id) === String(legacyAdmin._id) ||
        (existing.email === legacyAdmin.email &&
            existing.contactNumber === legacyAdmin.contactNumber &&
            existing.name === legacyAdmin.name);
}

function matchesPreservedAdmin(existing, preservedAdmin) {
    const fields = [
        'name', 'email', 'contactNumber', 'password', 'address',
        'role', 'adminLevel', 'deletedAt', 'createdAt', 'updatedAt'
    ];
    return String(existing._id) === String(preservedAdmin._id) &&
        fields.every(field => storedValue(existing[field]) === storedValue(preservedAdmin[field]));
}

async function migrateLegacyAdmins() {
    await Admin.init();
    const userCollection = User.collection;
    const adminCollection = Admin.collection;
    const legacyAdmins = await userCollection.find({ role: 'Admin' }).toArray();

    if (legacyAdmins.length === 0) {
        console.log('No legacy admin accounts found in users.');
        return 0;
    }

    const migratedAdmins = legacyAdmins.map(admin => ({
        ...admin,
        name: String(admin.name).trim(),
        email: String(admin.email).trim().toLowerCase(),
        contactNumber: String(admin.contactNumber).trim(),
        address: String(admin.address).trim(),
        role: 'Admin',
        adminLevel: admin.adminLevel === 'manager' ? 'sub_admin' : (admin.adminLevel || 'sub_admin')
    }));

    const migrationPlan = [];
    for (const admin of migratedAdmins) {
        const conflictingUser = await userCollection.findOne({
            role: { $ne: 'Admin' },
            $or: [{ email: admin.email }, { contactNumber: admin.contactNumber }]
        });
        if (conflictingUser) {
            throw new Error('A legacy admin email or contact number conflicts with a non-admin user. Resolve the duplicate before migrating.');
        }

        const matches = await adminCollection.find({
            $or: [
                { _id: admin._id },
                { email: admin.email },
                { contactNumber: admin.contactNumber }
            ]
        }).toArray();

        if (matches.length > 1) {
            throw new Error('The admin collection contains conflicting records. Resolve them before migrating.');
        }
        if (matches.length === 1) {
            if (!matchesMigratedAdmin(matches[0], admin)) {
                if (!matchesDuplicateIdentity(matches[0], admin)) {
                    throw new Error('A legacy admin conflicts with an existing admin record. Resolve the duplicate before migrating.');
                }
                migrationPlan.push({
                    legacyAdmin: admin,
                    preservedAdmin: matches[0],
                    duplicate: true
                });
                continue;
            }
            migrationPlan.push({ legacyAdmin: admin, preservedAdmin: matches[0], duplicate: true });
            continue;
        }

        await adminCollection.insertOne(admin);
        migrationPlan.push({ legacyAdmin: admin, preservedAdmin: admin, duplicate: false });
    }

    for (const plan of migrationPlan) {
        const persisted = await adminCollection.findOne({ _id: plan.preservedAdmin._id });
        const isVerified = plan.duplicate
            ? matchesPreservedAdmin(persisted || {}, plan.preservedAdmin)
            : matchesMigratedAdmin(persisted || {}, plan.legacyAdmin);
        if (!isVerified) {
            throw new Error('Admin migration verification failed. Legacy user records were kept.');
        }
    }

    for (const plan of migrationPlan) {
        if (String(plan.legacyAdmin._id) === String(plan.preservedAdmin._id)) {
            continue;
        }
        await adminCollection.updateMany(
            { createdBy: plan.legacyAdmin._id },
            { $set: { createdBy: plan.preservedAdmin._id } }
        );
    }

    for (const plan of migrationPlan) {
        if (String(plan.legacyAdmin._id) !== String(plan.preservedAdmin._id) &&
            await adminCollection.countDocuments({ createdBy: plan.legacyAdmin._id })) {
            throw new Error('Admin creator references could not be migrated. Legacy user records were kept.');
        }
    }

    const deletion = await userCollection.deleteMany({
        _id: { $in: legacyAdmins.map(admin => admin._id) },
        role: 'Admin'
    });
    if (deletion.deletedCount !== legacyAdmins.length) {
        throw new Error('Not all legacy admin records were removed. Check the database before retrying.');
    }

    const duplicateCount = migrationPlan.filter(plan => plan.duplicate).length;
    const migratedCount = migrationPlan.length - duplicateCount;
    console.log(`Processed ${legacyAdmins.length} legacy admin record(s): ${migratedCount} migrated and ${duplicateCount} merged into existing atudta_admins accounts.`);
    return legacyAdmins.length;
}

if (require.main === module) {
    if (!process.env.MONGO_URI) {
        console.error('MONGO_URI environment variable is required.');
        process.exitCode = 1;
    } else {
        mongoose.connect(process.env.MONGO_URI)
            .then(migrateLegacyAdmins)
            .catch(error => {
                console.error('Could not migrate admin accounts:', error.message);
                process.exitCode = 1;
            })
            .finally(async () => {
                await mongoose.disconnect();
            });
    }
}

module.exports = migrateLegacyAdmins;
