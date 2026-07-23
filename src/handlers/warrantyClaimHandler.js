const { Markup } = require('telegraf');
const claimService = require('../services/warrantyClaimService');
const { getSettings } = require('../services/settingService');
const { safeEditMedia, safeEditText, answerCb, respondInSession } = require('../utils/safeEdit');
const { getSession, setSession, clearSession, openInputSession } = require('./sessionStore');
const i18n = require('../services/i18nService');
const { parseReplacementCredentials } = require('../utils/warrantyClaimPolicy');

const USER_PAGE_SIZE = 6;
const ADMIN_PAGE_SIZE = 6;

function esc(value) {
  return String(value == null || value === '' ? '-' : value)
    .replace(/[_*`[\]\\]/g, (char) => `\\${char}`);
}

function shortInvoice(invoice) {
  const text = String(invoice || '-');
  return text.length > 14 ? text.slice(-14) : text;
}

function shortProduct(order) {
  const category = String(order && order.category || '').toUpperCase();
  const tier = String(order && order.tier || '').toUpperCase();
  return `${category} ${tier}`.trim() || 'LAYANAN';
}

function claimStatusLabel(status, deliveryStatus = '') {
  if (status === 'pending') return '⏳ Menunggu admin';
  if (status === 'processing') return '🛠 Sedang diproses';
  if (status === 'completed' && deliveryStatus === 'failed') return '📭 Selesai, pengiriman gagal';
  if (status === 'completed') return '✅ Selesai';
  if (status === 'rejected') return '❌ Ditolak';
  return String(status || '-');
}

async function sendDirect(ctx, userId, text) {
  const payload = await i18n.localizeDirect(userId, text, { parse_mode: 'Markdown' });
  return ctx.telegram.sendMessage(userId, payload.text, payload.extra);
}

function userRows(items, page, totalPages) {
  const rows = items.map((item) => {
    if (item.type === 'active') {
      return [Markup.button.callback(
        `⏳ ${shortProduct(item.entry.order)} • ${shortInvoice(item.entry.order.invoice)}`,
        `claim:status:${item.entry.activeClaim._id}:${page}`,
      )];
    }
    return [Markup.button.callback(
      `${item.entry.order.category === 'rdp' ? '🖥' : '☁'} ${shortProduct(item.entry.order)} • ${shortInvoice(item.entry.order.invoice)}`,
      `claim:pick:${item.entry.order._id}:${page}`,
    )];
  });
  const nav = [];
  if (page > 1) nav.push(Markup.button.callback('⬅️', `claim:user:${page - 1}`));
  if (totalPages > 1) nav.push(Markup.button.callback(`${page}/${totalPages}`, 'noop'));
  if (page < totalPages) nav.push(Markup.button.callback('➡️', `claim:user:${page + 1}`));
  if (nav.length) rows.push(nav);
  rows.push([Markup.button.callback('⬅️ Kembali', 'menu:home')]);
  return Markup.inlineKeyboard(rows);
}

async function renderUserHome(ctx, requestedPage = 1) {
  const [{ claimable, active }, settings] = await Promise.all([
    claimService.listUserOptions(ctx.from.id),
    getSettings(),
  ]);
  const items = [
    ...active.map((entry) => ({ type: 'active', entry })),
    ...claimable.map((entry) => ({ type: 'claimable', entry })),
  ];
  const totalPages = Math.max(1, Math.ceil(items.length / USER_PAGE_SIZE));
  const page = Math.min(Math.max(1, Number(requestedPage) || 1), totalPages);
  const pageItems = items.slice((page - 1) * USER_PAGE_SIZE, page * USER_PAGE_SIZE);
  const caption = items.length
    ? `🛡 *CLAIM GARANSI / REPLACE*\n\nPilih layanan yang ingin diklaim.\nTanda ⏳ berarti claim masih aktif.`
    : `🛡 *CLAIM GARANSI / REPLACE*\n\nBelum ada layanan yang dapat diklaim.`;
  return safeEditMedia(ctx, {
    type: 'photo',
    media: settings.homeBanner,
    caption,
    parse_mode: 'Markdown',
  }, userRows(pageItems, page, totalPages));
}

async function renderUserConfirm(ctx, orderId, page = 1) {
  try {
    const entry = await claimService.getUserOrderEligibility(ctx.from.id, orderId);
    if (!entry.eligible) {
      await answerCb(ctx, entry.activeClaim
        ? 'Claim invoice ini masih aktif.'
        : 'Layanan ini sudah tidak dapat diklaim.', true);
      return renderUserHome(ctx, page);
    }
    const settings = await getSettings();
    const caption =
`🛡 *KONFIRMASI CLAIM*

🧾 \`${esc(entry.order.invoice)}\`
📦 ${esc(shortProduct(entry.order))}

Ajukan claim garansi / replace?`;
    const kb = Markup.inlineKeyboard([
      [Markup.button.callback('✅ Ajukan', `claim:submit:${entry.order._id}:${page}`)],
      [Markup.button.callback('❌ Batal', `claim:user:${page}`)],
    ]);
    return safeEditMedia(ctx, {
      type: 'photo', media: settings.homeBanner,
      caption, parse_mode: 'Markdown',
    }, kb);
  } catch (error) {
    await answerCb(ctx, error.message || 'Layanan tidak ditemukan.', true);
    return renderUserHome(ctx, page);
  }
}

async function submitUserClaim(ctx, orderId, page = 1) {
  try {
    const claim = await claimService.createClaim(ctx.from.id, orderId);
    try {
      require('../services/adminNotifyService').notifyRaw(
`━━━━━━━━━━━━━━━━━━
🛡 *CLAIM GARANSI BARU*

👤 ${claim.username ? `@${esc(claim.username)}` : '-'}
🧾 \`${esc(claim.invoice)}\`
📦 ${esc(shortProduct(claim))}
🔖 ${esc(claim.claimNo)}
━━━━━━━━━━━━━━━━━━`,
      );
    } catch (_) {}
    const settings = await getSettings();
    const caption =
`✅ *Claim berhasil dikirim.*

Status: ⏳ Menunggu admin.
Nomor: \`${esc(claim.claimNo)}\``;
    const kb = Markup.inlineKeyboard([
      [Markup.button.callback('🛡 Lihat Claim', `claim:status:${claim._id}:${page}`)],
      [Markup.button.callback('⬅️ Kembali', `claim:user:${page}`)],
    ]);
    await answerCb(ctx, '✅ Claim dikirim');
    return safeEditMedia(ctx, {
      type: 'photo', media: settings.homeBanner,
      caption, parse_mode: 'Markdown',
    }, kb);
  } catch (error) {
    await answerCb(ctx, error.message || 'Claim gagal dikirim.', true);
    return renderUserHome(ctx, page);
  }
}

async function renderUserStatus(ctx, claimId, page = 1) {
  try {
    const [claim, settings] = await Promise.all([
      claimService.getUserClaim(ctx.from.id, claimId),
      getSettings(),
    ]);
    const caption =
`🛡 *STATUS CLAIM*

🔖 \`${esc(claim.claimNo)}\`
🧾 \`${esc(claim.invoice)}\`
📦 ${esc(shortProduct(claim))}

${claimStatusLabel(claim.status)}`;
    return safeEditMedia(ctx, {
      type: 'photo', media: settings.homeBanner,
      caption, parse_mode: 'Markdown',
    }, Markup.inlineKeyboard([
      [Markup.button.callback('⬅️ Kembali', `claim:user:${page}`)],
    ]));
  } catch (error) {
    await answerCb(ctx, error.message || 'Claim tidak ditemukan.', true);
    return renderUserHome(ctx, page);
  }
}

function adminQueueRows(items, page, totalPages) {
  const rows = items.map((claim, index) => [Markup.button.callback(
    `${(page - 1) * ADMIN_PAGE_SIZE + index + 1}. ${claim.username ? `@${claim.username}` : claim.userId} • ${shortProduct(claim)}`,
    `a:claim:d:${claim._id}:${page}`,
  )]);
  if (totalPages > 1) {
    const nav = [];
    if (page > 1) nav.push(Markup.button.callback('⬅️', `a:claim:list:${page - 1}`));
    nav.push(Markup.button.callback(`${page}/${totalPages}`, 'noop'));
    if (page < totalPages) nav.push(Markup.button.callback('➡️', `a:claim:list:${page + 1}`));
    rows.push(nav);
  }
  rows.push([Markup.button.callback('🔄 Refresh', `a:claim:list:${page}`)]);
  rows.push([Markup.button.callback('⬅️ Admin Panel', 'a:home')]);
  return Markup.inlineKeyboard(rows);
}

async function renderAdminQueue(ctx, requestedPage = 1) {
  const data = await claimService.listAdminClaims(requestedPage, ADMIN_PAGE_SIZE);
  const lines = data.items.map((claim, index) => {
    const number = (data.page - 1) * ADMIN_PAGE_SIZE + index + 1;
    const owner = claim.username ? `@${claim.username}` : claim.userId;
    const marker = claim.status === 'processing' ? '🛠' : claim.deliveryStatus === 'failed' ? '📭' : '⏳';
    return `${number}. ${esc(owner)} • ${esc(shortProduct(claim))} • ${marker}`;
  }).join('\n');
  const text =
`🛡 *CLAIM GARANSI* (${data.total})

${lines || 'Belum ada claim aktif.'}`;
  await answerCb(ctx);
  return safeEditText(ctx, text, {
    parse_mode: 'Markdown',
    ...adminQueueRows(data.items, data.page, data.totalPages),
  });
}

async function renderAdminDetail(ctx, claimId, page = 1) {
  try {
    const { claim, eligibility } = await claimService.getClaimWithOrder(claimId);
    const submittedAt = new Date(claim.submittedAt);
    const warrantyEndsAt = new Date(claim.warrantyEndsAt);
    const submittedInWarranty = !Number.isNaN(submittedAt.getTime())
      && !Number.isNaN(warrantyEndsAt.getTime())
      && submittedAt <= warrantyEndsAt;
    const warranty = eligibility.warranty.active
      ? '✅ Aktif'
      : submittedInWarranty && ['pending', 'processing'].includes(claim.status)
        ? '✅ Claim valid'
        : '⌛ Habis';
    const text =
`🛡 *DETAIL CLAIM*

👤 ${claim.username ? `@${esc(claim.username)}` : `ID ${esc(claim.userId)}`}
🧾 \`${esc(claim.invoice)}\`
📦 ${esc(shortProduct(claim))}
♻️ Replace: *${eligibility.replaceUsed}/${eligibility.replaceLimit}*
🛡 Garansi: *${warranty}*
📌 Status: *${claimStatusLabel(claim.status, claim.deliveryStatus)}*`;
    const rows = [];
    if (claim.status === 'pending') {
      rows.push([Markup.button.callback('✅ Proses', `a:claim:proc:${claim._id}:${page}`)]);
      rows.push([Markup.button.callback('❌ Tolak', `a:claim:reject:${claim._id}:${page}`)]);
    } else if (claim.status === 'processing') {
      rows.push([Markup.button.callback('📨 Masukkan Data', `a:claim:input:${claim._id}:${page}`)]);
      rows.push([Markup.button.callback('❌ Tolak', `a:claim:reject:${claim._id}:${page}`)]);
    } else if (claim.status === 'completed' && claim.deliveryStatus === 'failed') {
      rows.push([Markup.button.callback('📨 Kirim Ulang', `a:claim:resend:${claim._id}:${page}`)]);
    }
    rows.push([Markup.button.callback('⬅️ Daftar Claim', `a:claim:list:${page}`)]);
    await answerCb(ctx);
    return safeEditText(ctx, text, { parse_mode: 'Markdown', ...Markup.inlineKeyboard(rows) });
  } catch (error) {
    await answerCb(ctx, error.message || 'Claim tidak ditemukan.', true);
    return renderAdminQueue(ctx, page);
  }
}

async function processAdminClaim(ctx, claimId, page = 1) {
  try {
    const claim = await claimService.startProcessing(claimId, ctx.from);
    await sendDirect(ctx, claim.userId,
`🛠 *Claim sedang diproses.*

🧾 \`${esc(claim.invoice)}\`
Mohon menunggu data pengganti dari admin.`).catch(() => {});
    await answerCb(ctx, '🛠 Claim diproses');
    return renderAdminDetail(ctx, claimId, page);
  } catch (error) {
    await answerCb(ctx, error.message || 'Claim gagal diproses.', true);
    return renderAdminDetail(ctx, claimId, page);
  }
}

function credentialPrompt() {
  return `📨 *DATA REPLACE*

Kirim 4 baris dalam satu pesan:

IP
Username
Password
Port

Contoh:
\`1.2.3.4
Administrator
Password123
3389\``;
}

async function startCredentialInput(ctx, claimId, page = 1) {
  try {
    const { claim } = await claimService.getClaimWithOrder(claimId);
    if (claim.status !== 'processing') {
      await answerCb(ctx, 'Claim harus diproses terlebih dahulu.', true);
      return renderAdminDetail(ctx, claimId, page);
    }
    openInputSession(ctx, { action: 'claim_credentials', claimId: String(claimId), page: Number(page) || 1 });
    await answerCb(ctx);
    return safeEditText(ctx, credentialPrompt(), {
      parse_mode: 'Markdown',
      ...Markup.inlineKeyboard([[Markup.button.callback('❌ Batal', `a:claim:d:${claimId}:${page}`)]]),
    });
  } catch (error) {
    await answerCb(ctx, error.message || 'Claim tidak ditemukan.', true);
    return renderAdminQueue(ctx, page);
  }
}

const parseCredentials = parseReplacementCredentials;

async function handleCredentialText(ctx, session, text) {
  try {
    const credentials = parseCredentials(text);
    setSession(ctx.from.id, { ...session, action: 'claim_credentials_preview', credentials });
    const masked = '•'.repeat(Math.max(8, Math.min(16, credentials.password.length)));
    return respondInSession(ctx,
`📨 *KONFIRMASI DATA*

IP: \`${esc(credentials.ip)}\`
Username: \`${esc(credentials.username)}\`
Password: \`${masked}\`
Port: \`${credentials.port}\``, {
      parse_mode: 'Markdown',
      ...Markup.inlineKeyboard([
        [Markup.button.callback('✅ Kirim ke User', `a:claim:send:${session.claimId}:${session.page}`)],
        [Markup.button.callback('🔄 Ulangi', `a:claim:input:${session.claimId}:${session.page}`)],
        [Markup.button.callback('❌ Batal', `a:claim:d:${session.claimId}:${session.page}`)],
      ]),
    });
  } catch (error) {
    return respondInSession(ctx, `${credentialPrompt()}\n\n❌ ${esc(error.message)}`, {
      parse_mode: 'Markdown',
      ...Markup.inlineKeyboard([[Markup.button.callback('❌ Batal', `a:claim:d:${session.claimId}:${session.page}`)]]),
    });
  }
}

async function deliverCompletedClaim(ctx, claim) {
  const text =
`✅ *CLAIM GARANSI SELESAI*

🧾 \`${esc(claim.invoice)}\`
📦 ${esc(shortProduct(claim))}

IP: \`${esc(claim.replacementIp)}\`
Username: \`${esc(claim.replacementUsername)}\`
Password: \`${esc(claim.replacementPassword)}\`
Port: \`${claim.replacementPort}\``;
  try {
    await sendDirect(ctx, claim.userId, text);
    await claimService.markDelivery(claim._id, true);
    return { ok: true };
  } catch (error) {
    await claimService.markDelivery(claim._id, false, error.message);
    return { ok: false, error };
  }
}

async function sendCredentialToUser(ctx, claimId, page = 1) {
  const session = getSession(ctx.from.id);
  if (!session || session.action !== 'claim_credentials_preview'
      || String(session.claimId) !== String(claimId) || !session.credentials) {
    await answerCb(ctx, 'Data replace belum diisi.', true);
    return startCredentialInput(ctx, claimId, page);
  }
  try {
    const claim = await claimService.completeClaim(claimId, ctx.from, session.credentials);
    clearSession(ctx.from.id);
    const delivery = await deliverCompletedClaim(ctx, claim);
    await answerCb(ctx, delivery.ok ? '✅ Data dikirim ke user' : '⚠️ Claim selesai, pengiriman gagal', !delivery.ok);
    return delivery.ok
      ? renderAdminQueue(ctx, page)
      : renderAdminDetail(ctx, claimId, page);
  } catch (error) {
    await answerCb(ctx, error.message || 'Claim gagal diselesaikan.', true);
    return renderAdminDetail(ctx, claimId, page);
  }
}

async function resendClaim(ctx, claimId, page = 1) {
  try {
    const { claim } = await claimService.getClaimWithOrder(claimId);
    if (claim.status !== 'completed' || !claim.replacementIp) {
      await answerCb(ctx, 'Data replace belum tersedia.', true);
      return renderAdminDetail(ctx, claimId, page);
    }
    const delivery = await deliverCompletedClaim(ctx, claim);
    await answerCb(ctx, delivery.ok ? '✅ Data dikirim ulang' : '❌ Pengiriman masih gagal', !delivery.ok);
    return delivery.ok
      ? renderAdminQueue(ctx, page)
      : renderAdminDetail(ctx, claimId, page);
  } catch (error) {
    await answerCb(ctx, error.message || 'Pengiriman gagal.', true);
    return renderAdminQueue(ctx, page);
  }
}

async function startRejectInput(ctx, claimId, page = 1) {
  openInputSession(ctx, { action: 'claim_reject', claimId: String(claimId), page: Number(page) || 1 });
  await answerCb(ctx);
  return safeEditText(ctx, '❌ *TOLAK CLAIM*\n\nKirim alasan penolakan dalam satu pesan.', {
    parse_mode: 'Markdown',
    ...Markup.inlineKeyboard([[Markup.button.callback('❌ Batal', `a:claim:d:${claimId}:${page}`)]]),
  });
}

async function handleRejectText(ctx, session, text) {
  const reason = String(text || '').trim();
  if (!reason) {
    return respondInSession(ctx, '❌ *TOLAK CLAIM*\n\nAlasan tidak boleh kosong.', {
      parse_mode: 'Markdown',
      ...Markup.inlineKeyboard([[Markup.button.callback('❌ Batal', `a:claim:d:${session.claimId}:${session.page}`)]]),
    });
  }
  try {
    const claim = await claimService.rejectClaim(session.claimId, ctx.from, reason);
    clearSession(ctx.from.id);
    await sendDirect(ctx, claim.userId,
`❌ *Claim ditolak.*

🧾 \`${esc(claim.invoice)}\`
Alasan: ${esc(claim.rejectReason)}`).catch(() => {});
    return respondInSession(ctx, '✅ Claim ditolak dan pemberitahuan dikirim ke user.', {
      parse_mode: 'Markdown',
      ...Markup.inlineKeyboard([[Markup.button.callback('⬅️ Daftar Claim', `a:claim:list:${session.page}`)]]),
    });
  } catch (error) {
    return respondInSession(ctx, `❌ ${esc(error.message || 'Claim gagal ditolak.')}`, {
      parse_mode: 'Markdown',
      ...Markup.inlineKeyboard([[Markup.button.callback('⬅️ Kembali', `a:claim:d:${session.claimId}:${session.page}`)]]),
    });
  }
}

async function handleAdminText(ctx, text) {
  const session = getSession(ctx.from.id);
  if (!session || !String(session.action || '').startsWith('claim_')) return false;
  if (session.action === 'claim_credentials') {
    await handleCredentialText(ctx, session, text);
    return true;
  }
  if (session.action === 'claim_reject') {
    await handleRejectText(ctx, session, text);
    return true;
  }
  if (session.action === 'claim_credentials_preview') {
    await respondInSession(ctx, 'Gunakan tombol *Kirim ke User* atau *Ulangi* pada panel claim.', {
      parse_mode: 'Markdown',
      ...Markup.inlineKeyboard([
        [Markup.button.callback('✅ Kirim ke User', `a:claim:send:${session.claimId}:${session.page}`)],
        [Markup.button.callback('🔄 Ulangi', `a:claim:input:${session.claimId}:${session.page}`)],
      ]),
    });
    return true;
  }
  return false;
}

module.exports = {
  renderUserHome,
  renderUserConfirm,
  submitUserClaim,
  renderUserStatus,
  renderAdminQueue,
  renderAdminDetail,
  processAdminClaim,
  startCredentialInput,
  sendCredentialToUser,
  resendClaim,
  startRejectInput,
  handleAdminText,
  parseCredentials,
  claimStatusLabel,
};
