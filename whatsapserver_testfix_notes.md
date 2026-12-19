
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
