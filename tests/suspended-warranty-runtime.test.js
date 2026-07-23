const assert = require('assert');
const Module = require('module');
const path = require('path');

const handlerPath = path.join(__dirname, '..', 'src', 'handlers', 'vpsManagementHandler.js');
const warrantyService = require('../src/services/warrantyService');

const now = new Date();
const paidAt = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);
const vpsId = '64b000000000000000000001';
const orderId = '64b000000000000000000002';
const apiId = '64b000000000000000000003';
const instances = [{
  _id: vpsId,
  orderId,
  userId: '123456789',
  provider: 'digitalocean',
  apiId,
  status: 'suspended',
  instanceId: '584792571',
  publicIp: '203.0.113.10',
  region: 'sgp1',
  osLabel: 'Ubuntu 22.04',
  size: 's-2vcpu-2gb',
  lifecycle: 'vps',
  providerError: 'Your account is locked or suspended',
  managementHiddenAt: now,
  createdAt: paidAt,
  warrantyProcessStatus: '',
  async save() { this.saved = true; return this; },
}];
const orders = [{
  _id: orderId,
  invoice: 'INV-WARRANTY-001',
  userId: '123456789',
  username: 'old_username',
  name: 'Customer Name',
  category: 'vps',
  tier: 'low',
  slot: 1,
  productName: 'VPS LOW - Spec 1',
  warranty: '30 Hari',
  paidAt,
  createdAt: paidAt,
}];
const users = [{ telegramId: '123456789', username: 'current_owner', name: 'Current Owner' }];
const apis = [{ _id: apiId, label: 'DO Account 1', status: 'SUSPENDED', lastError: 'account suspended' }];

function leanResult(value) {
  return { lean: async () => value };
}
function sortedLeanResult(value) {
  return { sort() { return this; }, lean: async () => value };
}

let lastRender = null;
const safeEdit = {
  respondInSession: async () => {},
  answerCb: async () => {},
  safeEditText: async (_ctx, text, extra) => { lastRender = { text, extra }; return lastRender; },
};
const Markup = {
  button: {
    callback: (text, callback_data) => ({ text, callback_data }),
    url: (text, url) => ({ text, url }),
  },
  inlineKeyboard: (inline_keyboard) => ({ reply_markup: { inline_keyboard } }),
};
const mocks = {
  telegraf: { Markup },
  '../utils/safeEdit': safeEdit,
  '../models/VpsInstance': {
    find: () => sortedLeanResult(instances),
    findOne: async () => instances[0],
    countDocuments: async () => 0,
  },
  '../models/Order': { find: () => leanResult(orders), countDocuments: async () => 0 },
  '../models/User': { find: () => leanResult(users) },
  '../models/ProviderApi': { find: () => leanResult(apis) },
  '../providers/actions': { forProvider: () => null },
  './sessionStore': { clearSession() {}, getSession() { return null; }, openInputSession() {} },
  '../services/settingService': { getSettings: async () => ({ tierWarrantyLow: '30 Hari' }), updateSetting: async () => {} },
  '../services/providerFailureClassifier': { isPermanentProviderFailure: () => false, classifyProviderFailure: () => ({ permanent: false, message: '' }) },
  '../services/providerIncidentService': { suspendProviderAccess: async () => ({}) },
  '../services/auditService': { log: async () => {} },
  '../services/warrantyService': warrantyService,
};

const originalLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
  if (Object.prototype.hasOwnProperty.call(mocks, request)) return mocks[request];
  return originalLoad.call(this, request, parent, isMain);
};

delete require.cache[handlerPath];
const handler = require(handlerPath);

(async () => {
  const ctx = { from: { id: 999, username: 'admin' } };
  await handler.renderSuspendedList(ctx, 'active', 1);
  assert(lastRender.text.includes('@current\\_owner'), 'uses latest User.username');
  assert(lastRender.text.includes('INV-WARRANTY-001'));
  assert(lastRender.text.includes('belum diproses'));

  await handler.renderSuspendedDetail(ctx, vpsId, 'active', 1);
  assert(lastRender.text.includes('Username'));
  assert(lastRender.text.includes('@current\\_owner'));
  assert(lastRender.text.includes('Telegram ID'));
  assert(lastRender.text.includes('VPS LOW - Spec 1'));
  assert(lastRender.text.includes('Your account is locked or suspended'));
  const rows = lastRender.extra.reply_markup.inline_keyboard.flat();
  assert(rows.some((button) => button.text === '💬 Hubungi Pemilik' && button.url === 'https://t.me/current_owner'));
  assert(rows.some((button) => button.text === '🛠 Mulai Proses Garansi'));

  await handler.updateSuspendedWarrantyStatus(ctx, 'processing', vpsId, 'active', 1);
  assert.strictEqual(instances[0].warrantyProcessStatus, 'processing');
  assert(instances[0].warrantyProcessAt instanceof Date);
  assert(instances[0].warrantyProcessBy.includes('@admin'));
  assert.strictEqual(instances[0].saved, true);

  await handler.updateSuspendedWarrantyStatus(ctx, 'completed', vpsId, 'processing', 1);
  assert.strictEqual(instances[0].warrantyProcessStatus, 'completed');
  assert(instances[0].warrantyCompletedAt instanceof Date);

  console.log('✅ Suspended warranty runtime rendering: PASS');
})().finally(() => {
  Module._load = originalLoad;
  delete require.cache[handlerPath];
}).catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
