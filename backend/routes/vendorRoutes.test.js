const assert = require('node:assert/strict');
const test = require('node:test');
const express = require('express');

const sessionAuthPath = require.resolve('../middleware/sessionAuth');
const sessionAuth = require(sessionAuthPath);
const vendorAccount = {
  role: 'Vendor',
  vendorAgreementVersion: 'monthly-platform-fee-3-percent-v1',
  vendorAgreementAcceptedAt: new Date('2025-03-10T00:00:00.000Z')
};
let savedUpdate;
vendorAccount.updateOne = async (update, options) => {
  savedUpdate = { update, options };
  return { matchedCount: 1 };
};

require.cache[sessionAuthPath].exports = {
  requireSession(req, res, next) {
    req.authUser = vendorAccount;
    return next();
  }
};

const vendorRoutesPath = require.resolve('./vendorRoutes');
delete require.cache[vendorRoutesPath];
const router = require('./vendorRoutes');
require.cache[sessionAuthPath].exports = sessionAuth;

const { VENDOR_AGREEMENT_VERSION } = require('../utils/vendorAgreement');

test('accepts the current vendor agreement with a targeted account update', async t => {
  const app = express();
  app.use(express.json());
  app.use('/api/vendor', router);
  const server = app.listen(0);
  t.after(() => new Promise(resolve => server.close(resolve)));
  await new Promise(resolve => server.once('listening', resolve));

  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/vendor/agreement/accept`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ version: VENDOR_AGREEMENT_VERSION })
  });
  const result = await response.json();

  assert.equal(response.status, 200);
  assert.equal(result.message, 'The vendor agreement was accepted.');
  assert.deepEqual(Object.keys(savedUpdate.update.$set).sort(), [
    'vendorAgreementAcceptedAt',
    'vendorAgreementVersion'
  ]);
  assert.equal(savedUpdate.update.$set.vendorAgreementVersion, VENDOR_AGREEMENT_VERSION);
  assert.equal(new Date(result.acceptedAt).getTime(), savedUpdate.update.$set.vendorAgreementAcceptedAt.getTime());
  assert.equal(savedUpdate.options.runValidators, true);
});
