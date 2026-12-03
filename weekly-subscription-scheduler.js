'use strict';

const TIMEZONE = 'Asia/Amman';
const SETTING_KEY = 'captain_weekly_schedule_v1';
const POLL_MS = 60 * 1000;
const RETRY_DELAY_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 3;
const DAY_MS = 24 * 60 * 60 * 1000;
const localFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function localParts(stamp) {
  const date = new Date(stamp);
  if (!Number.isFinite(date.getTime())) throw new TypeError('Invalid schedule timestamp');
  const parts = Object.fromEntries(localFormatter.formatToParts(date)
    .filter((part) => part.type !== 'literal').map((part) => [part.type, part.value]));
  const dateKey = `${parts.year}-${parts.month}-${parts.day}`;
  return { dateKey, hour: Number(parts.hour), minute: Number(parts.minute),
    weekday: new Date(`${dateKey}T00:00:00.000Z`).getUTCDay() };
}

function shiftDate(dateKey, days) {
  return new Date(Date.parse(`${dateKey}T00:00:00.000Z`) + days * DAY_MS).toISOString().slice(0, 10);
}

function localDateTimeIso(dateKey, hour = 0, minute = 0) {
  const [year, month, day] = dateKey.split('-').map(Number);
  const desired = Date.UTC(year, month - 1, day, hour, minute);
  let candidate = desired;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const parts = localParts(candidate);
    const [localYear, localMonth, localDay] = parts.dateKey.split('-').map(Number);
    const observed = Date.UTC(localYear, localMonth - 1, localDay, parts.hour, parts.minute);
    candidate += desired - observed;
  }
  const actual = localParts(candidate);
  if (actual.dateKey !== dateKey || actual.hour !== hour || actual.minute !== minute) {
    throw new TypeError('Invalid local execution time');
  }
  return new Date(candidate).toISOString();
}

// The business week starts Thursday at 00:00 in Amman. This guard also finds
// historical manual fees written under the legacy UTC period keys.
function businessWeekPeriod(stamp) {
  const parts = localParts(stamp);
  const startDate = shiftDate(parts.dateKey, -((parts.weekday - 4 + 7) % 7));
  return { start: localDateTimeIso(startDate), end: localDateTimeIso(shiftDate(startDate, 7)) };
}

function nextWeeklyOccurrence(stamp, weekday = 5, hour = 14, minute = 0) {
  if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw new TypeError('Invalid schedule weekday');
  validateTime(hour, minute);
  const parts = localParts(stamp);
  let dateKey = shiftDate(parts.dateKey, (weekday - parts.weekday + 7) % 7);
  let candidate = localDateTimeIso(dateKey, hour, minute);
  if (Date.parse(candidate) <= Date.parse(stamp)) {
    dateKey = shiftDate(dateKey, 7);
    candidate = localDateTimeIso(dateKey, hour, minute);
  }
  return candidate;
}

function nextFridayOccurrence(stamp, hour = 14, minute = 0) {
  return nextWeeklyOccurrence(stamp, 5, hour, minute);
}

function validateTime(hour, minute) {
  if (!Number.isInteger(hour) || hour < 0 || hour > 23 ||
      !Number.isInteger(minute) || minute < 0 || minute > 59) {
    throw new TypeError('Invalid schedule hour or minute');
  }
}

function dueSlot(config, stamp) {
  if (!config.enabled || !config.firstRunAt) return null;
  const weekday = Number.isInteger(config.weekday) ? config.weekday : 5;
  const parts = localParts(stamp);
  if (parts.weekday !== weekday || parts.hour * 60 + parts.minute < config.hour * 60 + config.minute) return null;
  const scheduledAt = localDateTimeIso(parts.dateKey, config.hour, config.minute);
  if (Date.parse(scheduledAt) < Date.parse(config.firstRunAt)) return null;
  // Never catch up on a missed weekday or accumulate missed weeks.
  const weekdayName = ['SUNDAY', 'MONDAY', 'TUESDAY', 'WEDNESDAY', 'THURSDAY', 'FRIDAY', 'SATURDAY'][weekday];
  return { key: `${weekdayName}-${parts.dateKey}`, date: parts.dateKey, scheduledAt };
}

function createWeeklySubscriptionScheduler({ db, getSetting, setSetting, execute, audit,
  clock = () => new Date().toISOString(), logger = console,
  setIntervalFn = setInterval, clearIntervalFn = clearInterval, prepareExecution = null }) {
  db.exec(`CREATE TABLE IF NOT EXISTS captain_weekly_schedule_runs (
    schedule_key TEXT PRIMARY KEY,
    scheduled_at TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('running','completed','failed')),
    attempt_count INTEGER NOT NULL DEFAULT 1,
    last_attempt_at TEXT NOT NULL,
    completed_at TEXT,
    applied_count INTEGER NOT NULL DEFAULT 0,
    total_cents INTEGER NOT NULL DEFAULT 0,
    skipped_count INTEGER NOT NULL DEFAULT 0,
    active_count INTEGER NOT NULL DEFAULT 0,
    silent_count INTEGER NOT NULL DEFAULT 0,
    error TEXT
  )`);
  const runColumns = new Set(db.prepare('PRAGMA table_info(captain_weekly_schedule_runs)').all().map((row) => row.name));
  if (!runColumns.has('active_count')) db.exec('ALTER TABLE captain_weekly_schedule_runs ADD COLUMN active_count INTEGER NOT NULL DEFAULT 0');
  if (!runColumns.has('silent_count')) db.exec('ALTER TABLE captain_weekly_schedule_runs ADD COLUMN silent_count INTEGER NOT NULL DEFAULT 0');
  let timer = null;
  let running = false;
  let preparing = false;

  function config() {
    const fallback = { enabled: false, weekday: 5, hour: 14, minute: 0,
      timezone: TIMEZONE, firstRunAt: null };
    let saved;
    try { saved = JSON.parse(getSetting(SETTING_KEY, 'null')); } catch { return fallback; }
    if (!saved || typeof saved.enabled !== 'boolean') return fallback;
    try { validateTime(saved.hour, saved.minute); } catch { return fallback; }
    if (saved.enabled && !Number.isFinite(Date.parse(saved.firstRunAt))) return fallback;
    if (!Number.isInteger(saved.weekday) || saved.weekday < 0 || saved.weekday > 6) return fallback;
    return { ...fallback, ...saved, timezone: TIMEZONE };
  }

  function status(stamp = clock()) {
    const current = config();
    const lastRun = db.prepare(`SELECT schedule_key AS scheduleKey,scheduled_at AS scheduledAt,
      status,attempt_count AS attemptCount,last_attempt_at AS lastAttemptAt,
      completed_at AS completedAt,applied_count AS appliedCount,total_cents AS totalCents,
      skipped_count AS skippedCount,active_count AS activeCount,silent_count AS silentCount,error FROM captain_weekly_schedule_runs
      ORDER BY scheduled_at DESC LIMIT 1`).get() || null;
    let nextRunAt = current.enabled ? nextWeeklyOccurrence(stamp, current.weekday, current.hour, current.minute) : null;
    if (nextRunAt && Date.parse(nextRunAt) < Date.parse(current.firstRunAt)) nextRunAt = current.firstRunAt;
    const due = dueSlot(current, stamp);
    const dueRecord = due ? db.prepare('SELECT status,attempt_count FROM captain_weekly_schedule_runs WHERE schedule_key=?').get(due.key) : null;
    if (due && (!dueRecord || (dueRecord.status === 'failed' && dueRecord.attempt_count < MAX_ATTEMPTS))) nextRunAt = due.scheduledAt;
    return { ...current, nextRunAt, amountCents: 100, activeAmountCents: 100, silentAmountCents: 50,
      tierPolicy: 'official_group_member_active_100_silent_50',
      membershipPolicy: 'refresh_before_execution_current_official_group_members_only',
      activityPolicyStartsAt: getSetting('captain_weekly_activity_policy_start_v1', null),
      activityPeriod: 'previous_completed_Thursday_00_to_Thursday_00_Asia_Amman',
      eligibleScope: 'active_non_archived_official_group_members_charged_100_active_or_50_silent',
      excludeRegisteredOnExecutionDay: false, minimumBalanceCents: 0,
      excludedIdentities: ['bot', 'company', 'archived', 'merged', 'inactive', 'official_group_admin'],
      repeatedWithinWeek: false, catchUp: 'same_weekday_only', maxAttempts: MAX_ATTEMPTS,
      timerRunning: timer !== null, lastRun };
  }

  function configure(input) {
    if (typeof input.enabled !== 'boolean') throw new TypeError('enabled must be boolean');
    const prior = config();
    const hour = input.hour === undefined ? prior.hour : input.hour;
    const minute = input.minute === undefined ? prior.minute : input.minute;
    validateTime(hour, minute);
    const stamp = clock();
    const weekday = input.weekday === undefined ? prior.weekday : input.weekday;
    if (!Number.isInteger(weekday) || weekday < 0 || weekday > 6) throw new TypeError('Invalid schedule weekday');
    const unchanged = prior.enabled && input.enabled && prior.weekday === weekday && prior.hour === hour && prior.minute === minute;
    const next = { enabled: input.enabled, weekday, hour, minute, timezone: TIMEZONE,
      firstRunAt: input.enabled ? (unchanged ? prior.firstRunAt : nextWeeklyOccurrence(stamp, weekday, hour, minute)) : prior.firstRunAt,
      updatedAt: stamp };
    setSetting(SETTING_KEY, JSON.stringify(next));
    return status(stamp);
  }

  function tick(stamp = clock()) {
    if (running) return { status: 'already_running' };
    const slot = dueSlot(config(), stamp);
    if (!slot) return { status: 'not_due' };
    const existing = db.prepare('SELECT status,attempt_count,last_attempt_at FROM captain_weekly_schedule_runs WHERE schedule_key=?').get(slot.key);
    if (existing?.status === 'completed') return { status: 'already_completed', scheduleKey: slot.key };
    if (existing && existing.attempt_count >= MAX_ATTEMPTS) return { status: 'attempt_limit', scheduleKey: slot.key };
    if (existing && Date.parse(stamp) - Date.parse(existing.last_attempt_at) < RETRY_DELAY_MS) return { status: 'retry_wait', scheduleKey: slot.key };
    const attempt = (existing?.attempt_count || 0) + 1;
    running = true;
    try {
      const result = db.transaction(() => {
        const committed = db.prepare('SELECT status FROM captain_weekly_schedule_runs WHERE schedule_key=?').get(slot.key);
        if (committed?.status === 'completed') return { status: 'already_completed', scheduleKey: slot.key };
        db.prepare(`INSERT INTO captain_weekly_schedule_runs(schedule_key,scheduled_at,status,attempt_count,last_attempt_at)
          VALUES(?,?,'running',?,?) ON CONFLICT(schedule_key) DO UPDATE SET status='running',
          attempt_count=excluded.attempt_count,last_attempt_at=excluded.last_attempt_at,error=NULL`).run(slot.key, slot.scheduledAt, attempt, stamp);
        const applied = execute(stamp, { scheduled: true, scheduleKey: slot.key });
        if (applied.status !== 'completed' || (applied.skipped || []).some((row) => row.state === 'error')) {
          throw new Error('Weekly charge batch failed; wallet changes rolled back');
        }
        const appliedRows = applied.applied || [];
        const appliedCount = appliedRows.length;
        const totalCents = appliedRows.reduce((sum, row) => sum + Number(row.amountCents || 0), 0);
        const silentCount = appliedRows.filter((row) => row.tier === 'silent' || Number(row.amountCents) === 50).length;
        const activeCount = appliedCount - silentCount;
        if (Number(applied.totalCents) !== totalCents) throw new Error('Weekly charge total mismatch');
        if (totalCents !== activeCount * 100 + silentCount * 50) throw new Error('Weekly charge tier total mismatch');
        db.prepare(`UPDATE captain_weekly_schedule_runs SET status='completed',completed_at=?,
          applied_count=?,total_cents=?,skipped_count=?,active_count=?,silent_count=?,error=NULL WHERE schedule_key=?`)
          .run(stamp, appliedCount, totalCents, (applied.skipped || []).length, activeCount, silentCount, slot.key);
        audit('captain.subscription.scheduled_run', 'system', 'captains', {
          scheduleKey: slot.key, scheduledAt: slot.scheduledAt, executedAt: stamp,
          timezone: TIMEZONE, appliedCount, activeCount, silentCount, totalCents,
          skippedCount: (applied.skipped || []).length,
        });
        return { status: 'completed', scheduleKey: slot.key, appliedCount, activeCount, silentCount, totalCents };
      })();
      logger.info?.(`[SubscriptionSchedule] ${slot.key} ${result.status} count=${result.appliedCount || 0}`);
      return result;
    } catch (error) {
      db.prepare(`INSERT INTO captain_weekly_schedule_runs(schedule_key,scheduled_at,status,attempt_count,last_attempt_at,error)
        VALUES(?,?,'failed',?,?,?) ON CONFLICT(schedule_key) DO UPDATE SET status='failed',
        attempt_count=excluded.attempt_count,last_attempt_at=excluded.last_attempt_at,error=excluded.error`)
        .run(slot.key, slot.scheduledAt, attempt, stamp, String(error.message).slice(0, 300));
      logger.error?.(`[SubscriptionSchedule] ${slot.key} attempt=${attempt} failed: ${error.message}`);
      return { status: 'failed', scheduleKey: slot.key, attemptCount: attempt };
    } finally {
      running = false;
    }
  }

  function start() {
    if (timer !== null) return;
    const safelyTick = () => {
      if (preparing) return;
      const stamp = clock();
      const slot = dueSlot(config(), stamp);
      const record = slot ? db.prepare('SELECT status,attempt_count,last_attempt_at FROM captain_weekly_schedule_runs WHERE schedule_key=?').get(slot.key) : null;
      const needsRefresh = slot && record?.status !== 'completed' &&
        (!record || (record.attempt_count < MAX_ATTEMPTS && Date.parse(stamp) - Date.parse(record.last_attempt_at) >= RETRY_DELAY_MS));
      if (prepareExecution && needsRefresh) {
        preparing = true;
        Promise.resolve().then(() => prepareExecution()).then((result) => {
          if (result?.status !== 'completed') throw new Error('Official group membership refresh unavailable; no wallets charged');
          if (timer !== null) tick(clock());
        }).catch((error) => logger.error?.(`[SubscriptionSchedule] preflight failed: ${error.message}`))
          .finally(() => { preparing = false; });
        return;
      }
      try { tick(stamp); } catch (error) { logger.error?.(`[SubscriptionSchedule] check failed: ${error.message}`); }
    };
    safelyTick();
    timer = setIntervalFn(safelyTick, POLL_MS);
    timer.unref?.();
  }

  function stop() {
    if (timer !== null) clearIntervalFn(timer);
    timer = null;
  }

  return { status, configure, tick, start, stop, config };
}

module.exports = { TIMEZONE, SETTING_KEY, localParts, localDateTimeIso, businessWeekPeriod,
  nextWeeklyOccurrence, nextFridayOccurrence, dueSlot, createWeeklySubscriptionScheduler };
