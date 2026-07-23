const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

const handler = read('src/handlers/vpsManagementHandler.js');
const bot = read('src/Bot.js');
const model = read('src/models/VpsInstance.js');
const loading = read('src/services/loadingLabels.js');

assert(handler.includes("const DO_SUSPENDED_FILTER = { provider: 'digitalocean', status: 'suspended' }"));
assert(handler.includes('async function renderSuspendedHome'));
assert(handler.includes('async function renderSuspendedList'));
assert(handler.includes('async function renderSuspendedDetail'));
assert(handler.includes('async function updateSuspendedWarrantyStatus'));
assert(handler.includes("User.find({ telegramId: { $in: userIds } }"));
assert(handler.includes('user.username || order.username'));
assert(handler.includes('Username'));
assert(handler.includes('Telegram ID'));
assert(handler.includes('Garansi Aktif'));
assert(handler.includes('warrantyRemainingLabel'));
assert(handler.includes('Mulai Proses Garansi'));
assert(handler.includes('Tandai Garansi Selesai'));
assert(handler.includes('Hubungi Pemilik'));
assert(handler.includes("audit.log('vps.suspended_warranty_status'"));
assert(handler.includes('Data VPS tidak dihapus'));

for (const route of [
  "bot.action('v:susp:home'",
  'v:sl:(active|pending|processing|completed|expired|all)',
  'v:sd:([a-f0-9]+)',
  'v:sw:(processing|completed|reset)',
]) assert(bot.includes(route), `missing route ${route}`);

for (const field of [
  'warrantyProcessStatus',
  'warrantyProcessAt',
  'warrantyProcessBy',
  'warrantyCompletedAt',
]) assert(model.includes(field), `missing model field ${field}`);

assert(loading.includes('Memuat VPS suspended'));
assert(loading.includes('Memuat data garansi'));

console.log('✅ Suspended DigitalOcean warranty management: PASS');
