// Owner order 2026-12-10 («فعل الحذف الغير معتمد»): prove at runtime that the general
// unapproved-message handler deletes a plain message, keeps approved markers, and skips
// images without a caption. The handler runs in a VM with mocked WhatsApp primitives so no
// live message is touched.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const source = fs.readFileSync('server.js', 'utf8');
const GROUP = '120363430667522217@g.us';

function slice(startMarker, endMarker) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, `slice ${startMarker}`);
  return source.slice(start, end);
}

const handler = [
  slice('function messageTextForPolicy(message)', 'function isCaptionedImageMessage'),
  slice('function isCaptionedImageMessage(message)', 'async function handleIncomingGeneralMessageDeletionPolicy'),
  slice('async function handleIncomingGeneralMessageDeletionPolicy', '\nfunction snapshotFromGroupChat'),
].join('\n');

async function run(message, overrides = {}) {
  const calls = { deletions: [], notices: [], audits: [] };
  const context = {
    isOfficialGroupDeletionExemptPhone: (phone) => String(phone || "").replace(/^\\+/, "").replace(/^00/, "") === "962782192665",
    configuredRuntimeGroupId: () => GROUP,
    isIncomingVoiceMessage: () => false,
    generalMessageDeletionEnabled: () => overrides.enabled !== false,
    generalMessageDeletionEmergencyStopped: () => false,
    phoneWithCountry: (value) => String(value || '').replace(/[^0-9]/g, ''),
    isGroupSetupOwner: () => false,
    isBotPhone: () => false,
    isOfficialGroupUnapprovedKeepPhone: () => false,
    isOfficialGroupAdminPhone: () => overrides.senderIsAdmin === true,
    officialGroupAdminSnapshotReady: () => true,
    serializedMessageId: (msg) => msg.id?._serialized || null,
    messageIdCandidates: () => [],
    deleteWhatsAppMessageForEveryone: async (id, ctx) => {
      calls.deletions.push({ id, ctx });
      return { ok: true, revoked: true, method: 'revoke', reason: ctx.reason };
    },
    notifyOfficialGroupMessageDeletionReason: async (payload) => { calls.notices.push(payload); },
    messageDeletionReasonSenderName: () => 'كابتن',
    audit: (...args) => calls.audits.push(args),
    GENERAL_UNAPPROVED_MESSAGE_DELETE_PERMIT: Symbol('permit'),
    console,
  };
  vm.createContext(context);
  vm.runInContext(handler, context, { timeout: 2000 });
  const result = await context.handleIncomingGeneralMessageDeletionPolicy(message, { groupId: GROUP, senderPhone: '962799000111' });
  return { result, calls };
}

const plain = () => ({ id: { _serialized: 'm-plain' }, body: 'طيب شباب وباقي الكباتن وينكو', type: 'chat', fromMe: false });

test('a plain non-order message is deleted and the sender gets «تم حذف الغير معتمد»', async () => {
  const { result, calls } = await run(plain());
  assert.equal(result.status, 'deleted');
  assert.equal(calls.deletions.length, 1);
  assert.equal(calls.deletions[0].ctx.reason, 'unapproved_general_message');
  assert.equal(calls.deletions[0].ctx.policyAction, 'general_unapproved_message');
  assert.equal(calls.notices.length, 1);
});

test('approved markers stay in the group', async () => {
  for (const body of ['تم', 'راكب من العبدلي', 'اوردر 5', 'السعر 5', 'من اربد الى عمان 3 دينار', 'https://chat.whatsapp.com/BTOl0Uhip986dWngMRch4N']) {
    const { result, calls } = await run({ id: { _serialized: 'm-ok' }, body, type: 'chat', fromMe: false });
    assert.equal(result.status, 'preserved', body);
    assert.equal(calls.deletions.length, 0, body);
  }
});

test('the owner and group admins are never touched', async () => {
  const admin = await run(plain(), { senderIsAdmin: true });
  assert.equal(admin.result.status, 'skipped');
  assert.equal(admin.calls.deletions.length, 0);
});

test('a captain wallet keyword message is never deleted by the general policy', async () => {
  for (const body of ['محفظة', 'محفظه', 'محفظة؟', 'بدي محفظة', 'شحن محفظه', 'محفظة 🌹', 'محفضه', 'شحن', 'بدي أشحن رصيد']) {
    const { result, calls } = await run({ id: { _serialized: `m-wallet-${body.length}` }, body, type: 'chat', fromMe: false });
    assert.equal(result.status, 'preserved', body);
    assert.equal(result.reason, 'wallet_keyword', body);
    assert.equal(calls.deletions.length, 0, body);
    assert.equal(calls.notices.length, 0, body);
  }
});

test('images without a caption are preserved and the setting switches the path off', async () => {
  const image = await run({ id: { _serialized: 'm-img' }, body: '', type: 'image', fromMe: false });
  assert.equal(image.result.status, 'skipped');
  assert.equal(image.result.reason, 'image_visual_price_unverified');
  const disabled = await run(plain(), { enabled: false });
  assert.equal(disabled.result.status, 'disabled');
  assert.equal(disabled.calls.deletions.length, 0);
});

console.log('general unapproved-message deletion runtime: delete, preserve, protect, switch verified');
