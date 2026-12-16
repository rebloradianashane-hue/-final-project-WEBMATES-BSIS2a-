const express = require('express');
const { requireSession } = require('../middleware/sessionAuth');
const {
  VENDOR_AGREEMENT_TERMS,
  VENDOR_AGREEMENT_VERSION,
  getMonthlyVendorEarnings,
  isVendorAgreementAccepted
} = require('../utils/vendorAgreement');

const router = express.Router();

router.use(requireSession, (req, res, next) => {
  if (req.authUser.role !== 'Vendor') {
    return res.status(403).json({ error: 'Vendor access required.' });
  }
  return next();
});

router.get('/earnings', async (req, res) => {
  try {
    const summaries = await getMonthlyVendorEarnings([req.authUser]);
    return res.json({
      agreement: {
        version: VENDOR_AGREEMENT_VERSION,
        accepted: isVendorAgreementAccepted(req.authUser),
        acceptedAt: req.authUser.vendorAgreementAcceptedAt || null,
        terms: VENDOR_AGREEMENT_TERMS
      },
      earnings: summaries.get(String(req.authUser._id))
    });
  } catch (error) {
    console.error('Could not load vendor earnings:', error);
    return res.status(500).json({ error: 'Could not load vendor earnings.' });
  }
});

router.post('/agreement/accept', async (req, res) => {
  if (req.body?.version !== VENDOR_AGREEMENT_VERSION) {
    return res.status(409).json({ error: 'The vendor agreement has changed. Reload Settings and review the current terms.' });
  }

  if (isVendorAgreementAccepted(req.authUser)) {
    return res.json({
      message: 'The vendor agreement was already accepted.',
      acceptedAt: req.authUser.vendorAgreementAcceptedAt
    });
  }

  try {
    const acceptedAt = new Date();
    const result = await req.authUser.updateOne({
      $set: {
        vendorAgreementVersion: VENDOR_AGREEMENT_VERSION,
        vendorAgreementAcceptedAt: acceptedAt
      }
    }, { runValidators: true });
    if (result.matchedCount !== 1) {
      return res.status(404).json({ error: 'Vendor account not found.' });
    }
    return res.json({
      message: 'The vendor agreement was accepted.',
      acceptedAt
    });
  } catch (error) {
    console.error('Could not save vendor agreement acceptance:', error);
    return res.status(500).json({ error: 'Could not save the vendor agreement acceptance.' });
  }
});

module.exports = router;
