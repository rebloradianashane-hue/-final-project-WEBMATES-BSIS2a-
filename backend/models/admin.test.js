const assert = require('node:assert/strict');
const test = require('node:test');
const Admin = require('./admin');
const User = require('./user');
const { getAccountModel } = require('../utils/account');

test('Admin model stores accounts in the atudta_admins collection', () => {
    assert.equal(Admin.collection.collectionName, 'atudta_admins');
});

test('Admin model has a separate position title from the access role', () => {
    const adminTitle = Admin.schema.path('adminTitle');
    assert.equal(adminTitle.options.default, 'Admin');
    assert.equal(adminTitle.options.maxlength, 80);
});

test('account creation routes Admin accounts to Admin and other roles to User', () => {
    assert.equal(getAccountModel('Admin'), Admin);
    assert.equal(getAccountModel('Customer'), User);
});
