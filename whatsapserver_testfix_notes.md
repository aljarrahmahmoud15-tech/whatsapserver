
## 2026-12-18/19 session
- 16:18Z group switched to 120363431107036255@g.us. QR grant TTL now 3600s (aba4d8c).
- Captain phone login: direct for active registered official-group members; owner approval for others (2e3f079).
- «السعر 30 دينار» added (e194fac).
- BOT_PHONE/BOT_PHONE_INTL temporarily 962795528016 (permanent 962778960765); session id waslni-962778960765.
- ZERO_BALANCE_NEVER_TOPPED_REMOVAL_ENABLED=false (7613874): auto captain removal disabled.
- Admin @الكل messages never deleted (10db166).
- Wallet keyword reply: البنك العربي الاسلامي / DARBRIHAN / بشار نصيرات / https://alwatan-vip-frankfurt-dvlp.onrender.com/captain (c712eec).
- Owner-protected captains (no delete): 962788171786 962787400067 962790636381 962778754669 962777163063 962798690353 962788005405 962779709696 962796114017 962775741160 962785772155 962779169448 (+bot numbers).
- 2026-12-19: BOT_PHONE=962771171953 (owner-approved), WHATSAPP_CLIENT_ID=waslni-962771171953. Official group switched to 120363433814059497@g.us («ًوصلني», invite GPMR0xvyTisBBbQOeKwqlV, 13 members, bot admin). Previous groups: 120363431107036255 (410), 120363430812277737 (190, bot not member). Old-session-profiles for 962771171953 archived. New route /api/admin/group/membership-check.
- 2026-12-19: owner: captain login only with owner approval. Added CAPTAIN_GROUP_AUTO_LOGIN flag (default off) gating tryAutoApproveOfficialGroupCaptainLogin. test_captain_phone_login_runtime covers both modes.
- 2026-12-19 20:24 +03: owner approved new official group: 120363414805680404@g.us "Jordan Express" (invite HoUljDTaRUl6CUDT0640Ss). Bot 962771171953 joined via acceptInvite (works now on webVersion 2.3000.1060013425). Env WHATSAPP_GROUP_ID/NAME/INVITE_URL updated; deploy dep-dcjbrf3tqb8s73bvha9g ready; sync members=3 registered=0. Bot NOT admin in this group yet. Previous official: 120363433814059497.
- 2026-12-19 23:08 +03: owner approved new official group: 120363433132022764@g.us "Jordan Express 👑" (invite HfY7wyV1Lm8FQDnByHvx8B). Bot joined via acceptInvite and is admin (adminCount=3). Env updated; deploy dep-dcje8afavr4c73cnl380 ready; ready: 962771171953; sync members=7 registered=0; deletion in new group working. Previous official: 120363414805680404.
- 2026-12-19 23:37 +03: owner: "الأشخاص الذين لا تحذف لهم فقط المشرفين، كل دون ذلك يتم حذف الغير معتمد". General unapproved deletion in official group now exempts only group admins + setup owners/bot; removed exempt-phones list and protected-sender (962776532858) exemptions for this path. Voice path unchanged. Pre-existing failures (baseline too): membership_auto_status, revoke_stub_confirmation, v26_manual_debit_buttons, voice_deletion_isolated, zero_balance_group_removal(timeout).
- 2026-12-20 00:42 +03: owner briefly switched official group to 120363433545895997 "JORDAN EXPRESS الرئيسي" (K1kmjtADwpYGa54K4y3OxZ) then ordered back to 120363433132022764 "Jordan Express 👑". Env invite link updated to live code FffbF4BRDE4JLMotkE6d1W (HfY7... rotated by WhatsApp). ready: 962771171953.
- 2026-12-20 01:02 +03: owner final: official group = 120363433545895997 "JORDAN EXPRESS الرئيسي" (K1kmjtADwpYGa54K4y3OxZ). Bot member+admin (6 admins), 60 members. Deploy dep-dcjftq61egvs73bge5m0 live; ready: 962771171953. Previous official 120363433132022764 remains non-official.
- 2026-12-20 01:06 +03: owner: "فقط رقم البوت ورقم المشرفين لا تحذف لهم". General unapproved deletion exempts only the bot number + group admins; superadmins counted as admins in the admin snapshot. Non-bot setup owners no longer exempt on this path.
- 2026-12-20 02:22 +03: owner final: official group = 120363414817698422 "🕸️وصلني الان 🕸️" (HFVUWQ445h48jCDQOCLj3y). Bot member+admin (1 admin). Deploy dep-dcjh3hqvcj2c738gfo9g live; ready: 962771171953.
- 2026-12-20 02:47 +03: owner approved: official_group_unapproved_keep_phones default 12 numbers (962788171786,962787400067,962790636381,962778754669,962777163063,962798690353,962788005405,962779709696,962796114017,962785772155,962775741160,962779169448) exempt from unapproved deletion together with bot+admins; «تم» without sufficient balance still deleted for every captain.
- 2026-12-20 02:38 +03 evidence in new official group 120363414817698422: price order posted by bot (msg 4517, "السعر 20 عمان->المفرق"), candidate 2753; 23:38:58 captain 499 (…76658, not in keep list) «تم» quoted, required 3.00 vs balance 1.82 -> rejected, «تم» revoked=true within ~3s, order reopened. Works as designed.

- 2026-12-20 19:32 +03: owner «فعل فيه 27 وجميع مساراتها». V27 routes re-activated: /v27, /v27.html, /admin-v27.html, /waslni-v27 -> public/admin-v27.html; /v27/special-booking + /special-booking-settings.html -> special-booking-settings.html; /v27/direct-rides + /direct-ride-admin.html -> direct-ride-admin.html; /captain-link-test.html; /captain/ride -> ride-captain.html; /special-booking/confirm.html -> special-booking-confirmation.html. Removed from RETIRED_PANEL_PATHS; /admin, /admin.html, /admin-v24, /admin-v26, merged-readonly, /waslni-now, /waslni-v26 stay 410. Tests updated (dead_routes, v27_phase2).

## 2026-12-20 V27 captain card buttons (owner approved 17:49Z, commit 4a93d98)
- public/admin-v27.html only; server.js untouched. Added: five-card, withdrawal approve, topup approve, PIN info, status toggle, access requests, debit, outside-group remove; credit/debit instant card update + background sync. Test: test_v27_captain_card_buttons.js (puppeteer, mocked APIs).
- After deploy WhatsApp needed QR re-scan (session UNPAIRED); temporary QR link issued 18:06Z.

- 2026-12-20 21:18 +03: owner: «المشروع على V26 فقط» + «اعتمد المشروع» (link /admin-v26.html?locale=ar). Reverted 0c84590: V27 routes retired again (410), V26 /admin-v26.html sole admin panel. V27 captain-card work (4a93d98) stays in repo but unreachable. server.js change = pure route revert; no money/session code.

## 2026-12-20 owner order: executor ride receipt
- CAPTAIN_SETTLEMENT_NOTICE_ENABLED=true, producer notice split into CAPTAIN_PRODUCER_NOTICE_ENABLED=false.
- Receipt text is the single line "تم تنفيذ الرحلة بنجاح" (no balance). Tests updated.
- 22:15 owner order: producer captain also receives "تم تنفيذ الرحلة بنجاح" (CAPTAIN_PRODUCER_NOTICE_ENABLED=true).
- 22:24 owner order: captain login /captain = phone + PIN 00000, direct login for active non-bot non-merged official-group captains (no owner approval); wrong PIN rate-limited + audited; tests updated.
- 22:39 owner order: V26 captain card shows direct credit/debit result instantly (balance before/after, amount, ledger #, toast, flash) like V27; X-Idempotency-Key on debit; server.js untouched. Test: test_v26_captain_card_instant_balance.js.
