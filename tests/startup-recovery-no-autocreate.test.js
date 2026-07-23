'use strict';

const assert = require('assert');
const recovery = require('../src/services/provisionRecoveryService');

const now = new Date('2026-07-18T10:00:00.000Z');
const old = new Date(now.getTime() - recovery.RECOVERY_GRACE_MS - 60_000);

function base(overrides = {}) {
  return {
    _id: '507f1f77bcf86cd799439011',
    category: 'rdp',
    status: 'rdp_processing',
    autoProvision: true,
    paidAt: old,
    provisionRequestedAt: old,
    purchasePreflightStatus: 'passed',
    provisionStatus: 'queued',
    provisionLeaseUntil: null,
    vpsInstanceId: '',
    credentials: '',
    ...overrides,
  };
}

// Exact regression: old database rows must not trigger infrastructure creation
// merely because they happened to be left in a processing status.
assert.strictEqual(recovery.isRecoveryEligible(base({ provisionRequestedAt: null }), now), false);
assert.strictEqual(recovery.isRecoveryEligible(base({ paidAt: null }), now), false);
assert.strictEqual(recovery.isRecoveryEligible(base({ autoProvision: false }), now), false);
assert.strictEqual(recovery.isRecoveryEligible(base({ purchasePreflightStatus: '' }), now), false);
assert.strictEqual(recovery.isRecoveryEligible(base({ status: 'waiting_payment' }), now), false);
assert.strictEqual(recovery.isRecoveryEligible(base({ provisionStatus: '' }), now), false);
assert.strictEqual(recovery.isRecoveryEligible(base({ provisionStatus: 'success' }), now), false);
assert.strictEqual(recovery.isRecoveryEligible(base({ credentials: 'delivered' }), now), false);
assert.strictEqual(recovery.isRecoveryEligible(base({ vpsInstanceId: 'mongo-vps-id' }), now), false);
assert.strictEqual(recovery.isRecoveryEligible(base({ provisionLeaseUntil: new Date(now.getTime() + 60_000) }), now), false);
assert.strictEqual(recovery.isRecoveryEligible(base({ provisionRequestedAt: new Date(now.getTime() - 10_000) }), now), false);

// A genuinely paid, explicitly requested, stale and undelivered run remains recoverable.
assert.strictEqual(recovery.isRecoveryEligible(base(), now), true);
assert.strictEqual(recovery.isRecoveryEligible(base({ category: 'vps', status: 'processing' }), now), true);

const query = recovery.recoveryQuery(now);
assert.strictEqual(query.autoProvision, true);
assert(query.paidAt && query.paidAt.$ne === null);
assert(query.provisionRequestedAt && query.provisionRequestedAt.$ne === null);
assert.strictEqual(query.purchasePreflightStatus, 'passed');
assert(!JSON.stringify(query).includes('provisionRunId'), 'empty runId must not authorize recovery');

console.log('startup-recovery-no-autocreate.test.js: PASS');
