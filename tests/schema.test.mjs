import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  DEFAULT_SETTINGS,
  calculatePayroll,
  buildBackupPayload,
  parseBackupPayload,
} from '../src/lib/israeliLaborLaw.js';
import {
  SCHEMA_VERSION,
  LEGACY_EPOCH_ISO,
  normalizeIsoTimestamp,
  stampRecord,
  migrateShift,
  migrateTemplate,
  migrateSettings,
  splitTrash,
  getActiveRecords,
  diffRecords,
  mergeRemoteRecord,
  mergeRemoteSettings,
  buildBackupV4,
  migrateBackup,
  computeAggregateSyncState,
} from '../src/lib/schema.js';

const NOW_ISO = '2026-12-30T12:00:00.000Z';
const EARLIER_ISO = '2026-12-30T10:00:00.000Z';
const LATER_ISO = '2026-12-30T14:00:00.000Z';

test('S1. SCHEMA_VERSION & stampRecord rev/timestamp/deviceId/deletedAt rules', () => {
  assert.equal(SCHEMA_VERSION, 3);

  // Fresh record: rev starts at 1, deletedAt defaults to null
  const stamped1 = stampRecord({ id: 'sh-1', date: '2026-12-27' }, { deviceId: 'dev-a', now: NOW_ISO });
  assert.equal(stamped1.schemaVersion, 3);
  assert.equal(stamped1.rev, 1);
  assert.equal(stamped1.updatedAt, NOW_ISO);
  assert.equal(stamped1.deviceId, 'dev-a');
  assert.equal(stamped1.deletedAt, null);

  // Increment rev on subsequent stamp
  const stamped2 = stampRecord(stamped1, { deviceId: 'dev-b', now: LATER_ISO });
  assert.equal(stamped2.rev, 2);
  assert.equal(stamped2.updatedAt, LATER_ISO);
  assert.equal(stamped2.deviceId, 'dev-b');

  // Preserve rev when incrementRev: false
  const preserved = stampRecord(stamped2, { deviceId: 'dev-c', now: LATER_ISO, incrementRev: false });
  assert.equal(preserved.rev, 2);
  assert.equal(preserved.deviceId, 'dev-c');

  // Explicit deletedAt sets tombstone; explicit null clears it
  const deleted = stampRecord(stamped2, { deviceId: 'dev-a', now: LATER_ISO, deletedAt: LATER_ISO });
  assert.equal(deleted.deletedAt, LATER_ISO);
  const restored = stampRecord(deleted, { deviceId: 'dev-a', now: LATER_ISO, deletedAt: null });
  assert.equal(restored.deletedAt, null);

  // Preserves existing deletedAt when option omitted
  const keptDeleted = stampRecord(deleted, { deviceId: 'dev-a', now: LATER_ISO });
  assert.equal(keptDeleted.deletedAt, LATER_ISO);

  // Firestore Timestamp-like normalization
  const tsLike = { toDate: () => new Date(NOW_ISO) };
  assert.equal(normalizeIsoTimestamp(tsLike), NOW_ISO);
  assert.equal(normalizeIsoTimestamp({ seconds: 1700000000, nanoseconds: 0 }), new Date(1700000000 * 1000).toISOString());
  assert.equal(normalizeIsoTimestamp('not-a-date', null), null);
});

test('S2. Legacy shift/template/settings migration and strict idempotence', () => {
  const legacyShift = {
    id: 'old-sh-1',
    date: '2026-12-27',
    startTime: '07:00',
    endTime: '16:00',
    note: '  בוקר  ',
  };
  const mShift1 = migrateShift(legacyShift, DEFAULT_SETTINGS);
  assert.ok(mShift1);
  assert.equal(mShift1.schemaVersion, 3);
  assert.equal(mShift1.rev, 0);
  assert.equal(mShift1.updatedAt, LEGACY_EPOCH_ISO);
  assert.equal(mShift1.deviceId, 'legacy');
  assert.equal(mShift1.deletedAt, null);
  assert.equal(mShift1.note, 'בוקר');
  assert.equal(mShift1.dayType, 'regular');
  assert.equal(mShift1.entryType, 'work');
  assert.equal(mShift1.customHourlyRateAgorot, null);
  // Idempotence
  assert.deepEqual(migrateShift(mShift1, DEFAULT_SETTINGS), mShift1);

  // Legacy leave shift without startTime/endTime still migrates cleanly
  const legacyLeave = { id: 'lv-1', date: '2026-12-28', entryType: 'vacation', paidHours: 9 };
  const mLeave = migrateShift(legacyLeave, DEFAULT_SETTINGS);
  assert.ok(mLeave);
  assert.equal(mLeave.entryType, 'vacation');
  assert.equal(mLeave.paidHours, 9);
  assert.deepEqual(migrateShift(mLeave, DEFAULT_SETTINGS), mLeave);

  // Legacy template
  const legacyTpl = { name: 'משמרת ערב', startTime: '15:00', endTime: '23:00' };
  const mTpl1 = migrateTemplate(legacyTpl);
  assert.ok(mTpl1);
  assert.equal(mTpl1.schemaVersion, 3);
  assert.equal(mTpl1.rev, 0);
  assert.equal(mTpl1.deletedAt, null);
  assert.equal(mTpl1.deviceId, 'legacy');
  assert.equal(mTpl1.customHourlyRateAgorot, null);
  assert.deepEqual(migrateTemplate(mTpl1), mTpl1);

  // Legacy settings with nested customTemplates and junk keys
  const legacySettings = {
    hourlyRate: 48.5,
    customTemplates: [{ name: 'ישן', startTime: '07:00', endTime: '15:00' }],
    unknownLegacyField: 'drop-me',
  };
  const mSet1 = migrateSettings(legacySettings);
  assert.ok(mSet1);
  assert.equal(mSet1.schemaVersion, 3);
  assert.equal(mSet1.rev, 0);
  assert.equal(mSet1.hourlyRate, 48.5);
  assert.equal(mSet1.hourlyRateAgorot, 4850);
  assert.equal('customTemplates' in mSet1, false);
  assert.equal('unknownLegacyField' in mSet1, false);
  assert.deepEqual(migrateSettings(mSet1), mSet1);
});

test('S3. Junk inputs never throw across all schema helpers', () => {
  const junkValues = [null, undefined, 0, 42, 'str', true, [], {}, { date: 'bad-date' }, { date: '2026-12-27' }];
  for (const j of junkValues) {
    assert.doesNotThrow(() => migrateShift(j));
    assert.doesNotThrow(() => migrateTemplate(j));
    assert.doesNotThrow(() => migrateSettings(j));
    assert.doesNotThrow(() => migrateBackup(j));
  }
  assert.equal(migrateShift(null), null);
  assert.equal(migrateShift({}), null);
  assert.equal(migrateShift({ date: '2026-12-27' }), null); // missing start/end for work shift
  assert.equal(migrateShift({ date: 'not-a-date', startTime: '07:00', endTime: '15:00' }), null);
  assert.equal(migrateTemplate({}), null);
  assert.equal(migrateTemplate({ name: '   ' }), null);
  assert.equal(migrateSettings(null), null);
  assert.equal(migrateSettings([]), null);
  assert.deepEqual(splitTrash(null), { active: [], trash: [] });
  assert.deepEqual(getActiveRecords('junk'), []);
  assert.deepEqual(diffRecords(null, null), { upserts: [], tombstones: [] });
});

test('S4. Backup v3 -> migrate -> v4 export -> import round-trip preserves trash and payslipAudit', () => {
  const v3Backup = buildBackupPayload({
    settings: { ...DEFAULT_SETTINGS, hourlyRate: 52 },
    shifts: [
      { id: 'sh-a', date: '2026-12-27', startTime: '07:00', endTime: '16:00', note: 'בוקר' },
    ],
    customTemplates: [
      { id: 'tpl-a', name: 'בוקר 9ש׳', startTime: '07:00', endTime: '16:00', breakMinutes: 0, breakPaid: true },
    ],
    payslipAudit: {
      '2026-12': { totalHours: '180', netSalary: '8400' },
    },
    exportedAt: EARLIER_ISO,
  });
  assert.equal(v3Backup.version, 3);

  // Migrate legacy v3
  const migratedV3 = migrateBackup(v3Backup, DEFAULT_SETTINGS);
  assert.ok(migratedV3);
  assert.equal(migratedV3.version, 3);
  assert.equal(migratedV3.schemaVersion, 3);
  assert.equal(migratedV3.shifts.length, 1);
  assert.equal(migratedV3.templates.length, 1);
  assert.equal(migratedV3.trashCount, 0);
  assert.deepEqual(migratedV3.payslipAudit, { '2026-12': { totalHours: '180', netSalary: '8400' } });

  // Export v4 including deleted shift & deleted template in trash
  const trashedShift = stampRecord(
    migrateShift({ id: 'sh-del', date: '2026-12-28', startTime: '15:00', endTime: '23:00', note: 'נמחקה' }),
    { deviceId: 'dev-a', now: NOW_ISO, deletedAt: NOW_ISO },
  );
  const trashedTpl = stampRecord(
    migrateTemplate({ id: 'tpl-del', name: 'ישנה', startTime: '08:00', endTime: '16:00' }),
    { deviceId: 'dev-a', now: NOW_ISO, deletedAt: NOW_ISO },
  );

  const v4 = buildBackupV4({
    settings: migratedV3.settings,
    shifts: migratedV3.shifts,
    templates: migratedV3.templates,
    trash: { shifts: [trashedShift], templates: [trashedTpl] },
    payslipAudit: migratedV3.payslipAudit,
    exportedAt: NOW_ISO,
  });
  assert.equal(v4.version, 4);
  assert.equal(v4.schemaVersion, 3);
  assert.equal(v4.shifts.length, 1);
  assert.equal(v4.templates.length, 1);
  assert.equal(v4.trash.shifts.length, 1);
  assert.equal(v4.trash.templates.length, 1);
  assert.deepEqual(v4.payslipAudit, { '2026-12': { totalHours: '180', netSalary: '8400' } });

  // Import v4 back via migrateBackup
  const roundTripped = migrateBackup(JSON.parse(JSON.stringify(v4)), DEFAULT_SETTINGS);
  assert.equal(roundTripped.version, 4);
  assert.equal(roundTripped.shifts.length, 1);
  assert.equal(roundTripped.shifts[0].id, 'sh-a');
  assert.equal(roundTripped.templates.length, 1);
  assert.equal(roundTripped.templates[0].id, 'tpl-a');
  assert.equal(roundTripped.trash.shifts.length, 1);
  assert.equal(roundTripped.trash.shifts[0].id, 'sh-del');
  assert.equal(roundTripped.trash.shifts[0].deletedAt, NOW_ISO);
  assert.equal(roundTripped.trash.templates.length, 1);
  assert.equal(roundTripped.trash.templates[0].id, 'tpl-del');
  assert.equal(roundTripped.trashCount, 2);
  assert.deepEqual(roundTripped.payslipAudit, { '2026-12': { totalHours: '180', netSalary: '8400' } });

  // parseBackupPayload in israeliLaborLaw.js also accepts v4
  const parsedV4 = parseBackupPayload(v4, DEFAULT_SETTINGS);
  assert.equal(parsedV4.version, 4);
  assert.equal(parsedV4.templates.length, 1);
  assert.equal(parsedV4.trash.shifts.length, 1);
  assert.equal(parsedV4.trash.templates.length, 1);
});

test('S5. diffRecords: upsert, unchanged no-op, edit, tombstone, already-tombstoned, restore', () => {
  const prevSynced = [
    { id: 'keep', date: '2026-12-27', startTime: '07:00', endTime: '16:00', note: 'אותו דבר', rev: 3, updatedAt: EARLIER_ISO, deviceId: 'dev-a', deletedAt: null },
    { id: 'edit', date: '2026-12-28', startTime: '07:00', endTime: '16:00', note: 'ישן', rev: 2, updatedAt: EARLIER_ISO, deviceId: 'dev-a', deletedAt: null },
    { id: 'gone', date: '2026-12-29', startTime: '07:00', endTime: '16:00', note: 'יימחק', rev: 5, updatedAt: EARLIER_ISO, deviceId: 'dev-a', deletedAt: null },
    { id: 'already-del', date: '2026-12-20', startTime: '07:00', endTime: '16:00', note: 'מחוקה', rev: 4, updatedAt: EARLIER_ISO, deviceId: 'dev-a', deletedAt: EARLIER_ISO },
    { id: 'revive', date: '2026-12-21', startTime: '07:00', endTime: '16:00', note: 'תשוחזר', rev: 6, updatedAt: EARLIER_ISO, deviceId: 'dev-a', deletedAt: EARLIER_ISO },
  ];

  const next = [
    // Different rev/updatedAt/deviceId, same content -> ignored!
    { id: 'keep', date: '2026-12-27', startTime: '07:00', endTime: '16:00', note: 'אותו דבר', rev: 99, updatedAt: LATER_ISO, deviceId: 'dev-b', deletedAt: null },
    // Content changed -> upsert with rev+1
    { id: 'edit', date: '2026-12-28', startTime: '07:00', endTime: '16:00', note: 'חדש', rev: 2, updatedAt: EARLIER_ISO, deviceId: 'dev-a', deletedAt: null },
    // Reappeared active -> restore with deletedAt: null and rev+1
    { id: 'revive', date: '2026-12-21', startTime: '07:00', endTime: '16:00', note: 'תשוחזר', rev: 6, updatedAt: EARLIER_ISO, deviceId: 'dev-a', deletedAt: null },
    // Brand new active record -> upsert with rev: 1
    { id: 'new', date: '2026-12-30', startTime: '08:00', endTime: '16:00', note: 'חדשה' },
  ];

  const { upserts, tombstones } = diffRecords(prevSynced, next, { deviceId: 'dev-z', now: NOW_ISO });

  assert.deepEqual(upserts.map((r) => r.id).sort(), ['edit', 'new', 'revive']);
  const editOut = upserts.find((r) => r.id === 'edit');
  assert.equal(editOut.rev, 3);
  assert.equal(editOut.deletedAt, null);
  assert.equal(editOut.deviceId, 'dev-z');

  const reviveOut = upserts.find((r) => r.id === 'revive');
  assert.equal(reviveOut.rev, 7);
  assert.equal(reviveOut.deletedAt, null);

  const newOut = upserts.find((r) => r.id === 'new');
  assert.equal(newOut.rev, 1);
  assert.equal(newOut.deletedAt, null);

  assert.equal(tombstones.length, 1);
  assert.equal(tombstones[0].id, 'gone');
  assert.equal(tombstones[0].rev, 6);
  assert.equal(tombstones[0].deletedAt, NOW_ISO);
});

test('S6. mergeRemoteRecord: stale ignored, clean takes remote, both changed conflict + trash copy', () => {
  const baseline = {
    id: 'sh-1',
    date: '2026-12-27',
    startTime: '07:00',
    endTime: '16:00',
    note: 'בסיס',
    rev: 2,
    updatedAt: EARLIER_ISO,
    deviceId: 'dev-a',
    deletedAt: null,
  };

  // Case 1: Stale remote ignored
  const localDirty = { ...baseline, note: 'עריכה מקומית', rev: 3, updatedAt: NOW_ISO, deviceId: 'dev-a' };
  const staleRemote = { ...baseline, note: 'ישן', rev: 1, updatedAt: '2026-12-30T08:00:00.000Z', deviceId: 'dev-b' };
  const rStale = mergeRemoteRecord(localDirty, staleRemote, baseline, { deviceId: 'dev-a', now: NOW_ISO });
  assert.equal(rStale.conflict, false);
  assert.equal(rStale.conflictCopy, null);
  assert.equal(rStale.winner.note, 'עריכה מקומית');

  // Case 2: Local clean -> take remote (including remote tombstone)
  const remoteEdit = { ...baseline, note: 'עריכה מרוחקת', rev: 3, updatedAt: NOW_ISO, deviceId: 'dev-b' };
  const rClean = mergeRemoteRecord({ ...baseline }, remoteEdit, baseline, { deviceId: 'dev-a', now: NOW_ISO });
  assert.equal(rClean.conflict, false);
  assert.equal(rClean.winner.note, 'עריכה מרוחקת');

  const remoteTombstone = { ...baseline, deletedAt: NOW_ISO, rev: 3, updatedAt: NOW_ISO, deviceId: 'dev-b' };
  const rTomb = mergeRemoteRecord({ ...baseline }, remoteTombstone, baseline, { deviceId: 'dev-a', now: NOW_ISO });
  assert.equal(rTomb.conflict, false);
  assert.equal(rTomb.winner.deletedAt, NOW_ISO);

  // Case 3a: Both changed -> remote newer wins, local preserved in conflictCopy
  const remoteNewer = { ...baseline, note: 'מרוחק חדש יותר', rev: 3, updatedAt: LATER_ISO, deviceId: 'dev-b' };
  const rConflict1 = mergeRemoteRecord(localDirty, remoteNewer, baseline, { deviceId: 'dev-a', now: LATER_ISO });
  assert.equal(rConflict1.conflict, true);
  assert.equal(rConflict1.winner.note, 'מרוחק חדש יותר');
  assert.ok(rConflict1.conflictCopy);
  assert.equal(rConflict1.conflictCopy.note, 'עריכה מקומית');
  assert.equal(rConflict1.conflictCopy.conflictOf, 'sh-1');
  assert.ok(rConflict1.conflictCopy.deletedAt);

  // Case 3b: Both changed -> local newer wins, remote preserved in conflictCopy
  const localNewer = { ...baseline, note: 'מקומי חדש יותר', rev: 3, updatedAt: LATER_ISO, deviceId: 'dev-a' };
  const remoteOlder = { ...baseline, note: 'מרוחק ישן יותר', rev: 3, updatedAt: NOW_ISO, deviceId: 'dev-b' };
  const rConflict2 = mergeRemoteRecord(localNewer, remoteOlder, baseline, { deviceId: 'dev-a', now: LATER_ISO });
  assert.equal(rConflict2.conflict, true);
  assert.equal(rConflict2.winner.note, 'מקומי חדש יותר');
  assert.equal(rConflict2.conflictCopy.note, 'מרוחק ישן יותר');
  assert.equal(rConflict2.conflictCopy.conflictOf, 'sh-1');
});

test('S7. mergeRemoteSettings protects dirty keys and ignores stale remote', () => {
  const base = { hourlyRate: 45, travelDaily: 22.6, rev: 2, deviceId: 'dev-a' };
  const local = { hourlyRate: 50, travelDaily: 22.6, rev: 2, deviceId: 'dev-a' };
  const remote = { hourlyRate: 47, travelDaily: 25.0, rev: 3, deviceId: 'dev-b' };

  const merged = mergeRemoteSettings(local, remote, base, { dirtyKeys: ['hourlyRate'], deviceId: 'dev-a' });
  assert.equal(merged.conflict, true);
  assert.equal(merged.settings.hourlyRate, 50);
  assert.equal(merged.settings.travelDaily, 25.0);
  assert.equal(merged.settings.rev, 3);

  const stale = mergeRemoteSettings(local, { ...base, rev: 1, travelDaily: 10 }, base, { dirtyKeys: [], deviceId: 'dev-a' });
  assert.equal(stale.settings.hourlyRate, 50);
  assert.equal(stale.reason, 'stale_remote');
});

test('S8. splitTrash & salary math completely unaffected by trashed shifts', () => {
  const activeShift = { id: 'act-1', date: '2026-12-27', startTime: '07:00', endTime: '16:00', deletedAt: null };
  const trashedShift = { id: 'tr-1', date: '2026-12-28', startTime: '07:00', endTime: '19:00', deletedAt: NOW_ISO };
  const mixed = [activeShift, trashedShift];

  const { active, trash } = splitTrash(mixed);
  assert.equal(active.length, 1);
  assert.equal(trash.length, 1);
  assert.equal(active[0].id, 'act-1');
  assert.equal(trash[0].id, 'tr-1');

  const payActiveOnly = calculatePayroll([activeShift], DEFAULT_SETTINGS);
  const payFiltered = calculatePayroll(getActiveRecords(mixed), DEFAULT_SETTINGS);
  assert.equal(payFiltered.totals.grandTotalPay, payActiveOnly.totals.grandTotalPay);
  assert.equal(payFiltered.totals.totalNetMinutes, payActiveOnly.totals.totalNetMinutes);
  assert.equal(payFiltered.shifts.length, 1);
});

test('S9. computeAggregateSyncState produces honest aggregate Hebrew states', () => {
  assert.equal(computeAggregateSyncState({ isOffline: true }).status, 'offline');
  assert.equal(computeAggregateSyncState({ isOffline: true, pendingShifts: true }).text, 'לא מקוון · ממתין לסנכרון');
  assert.equal(computeAggregateSyncState({ cloudError: 'boom' }).status, 'error');
  assert.equal(
    computeAggregateSyncState({ loadedSettings: true, loadedShifts: true, loadedTemplates: false }).status,
    'loading',
  );
  assert.equal(
    computeAggregateSyncState({ loadedSettings: true, loadedShifts: true, loadedTemplates: true, pendingTemplates: true }).status,
    'pending',
  );
  assert.equal(
    computeAggregateSyncState({ loadedSettings: true, loadedShifts: true, loadedTemplates: true, cacheShifts: true }).status,
    'cached',
  );
  const synced = computeAggregateSyncState({
    loadedSettings: true,
    loadedShifts: true,
    loadedTemplates: true,
    lastSyncedAt: NOW_ISO,
  });
  assert.equal(synced.status, 'synced');
  assert.equal(synced.dotClass, 'online');
  assert.ok(synced.text.startsWith('מסונכרן ('));
});

test('S10. firestore.rules supports Stage 2 metadata and keeps changed-keys-only settings validation', () => {
  const rulesText = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  for (const field of ['schemaVersion', 'rev', 'deviceId', 'deletedAt', 'conflictOf']) {
    assert.ok(rulesText.includes(`'${field}'`), `Missing Stage 2 field '${field}' in firestore.rules`);
  }
  assert.ok(rulesText.includes('isValidUpdatedAt'), 'Missing dual Timestamp/ISO updatedAt helper');
  assert.ok(rulesText.includes('isValidDeletedAt'), 'Missing deletedAt helper');
  assert.ok(rulesText.includes('affected.hasOnly('), 'Settings validation must remain changed-keys-only');
  assert.ok(rulesText.includes('request.resource.data.diff(resource.data).affectedKeys()'));
  assert.ok(rulesText.includes('allow delete: if isOwner(userId);'));
  assert.ok(rulesText.includes('match /{document=**} {\n      allow read, write: if false;'));
});

test('S11. Schema v2 -> v3 migration preserves exact agorot (user-typed rates), idempotent & junk-safe', () => {
  const v2Settings = {
    schemaVersion: 2,
    rev: 4,
    updatedAt: EARLIER_ISO,
    deviceId: 'dev-old',
    hourlyRate: 39.11,
    monthlySalary: 8190.55,
    travelDaily: 22.6,
    travelMonthlyCap: 500.25,
    globalOvertimePay: 1200.05,
  };
  const mSet = migrateSettings(v2Settings);
  assert.equal(mSet.schemaVersion, 3);
  assert.equal(mSet.rev, 4);
  assert.equal(mSet.hourlyRateAgorot, 3911);
  assert.equal(mSet.hourlyRate, 39.11);
  assert.equal(mSet.monthlySalaryAgorot, 819055);
  assert.equal(mSet.monthlySalary, 8190.55);
  assert.equal(mSet.travelDailyAgorot, 2260);
  assert.equal(mSet.travelDaily, 22.6);
  assert.equal(mSet.travelMonthlyCapAgorot, 50025);
  assert.equal(mSet.travelMonthlyCap, 500.25);
  assert.equal(mSet.globalOvertimePayAgorot, 120005);
  assert.equal(mSet.globalOvertimePay, 1200.05);
  assert.deepEqual(migrateSettings(mSet), mSet);

  // Pure v3 input (only *Agorot keys) preserves exact agorot and derives shekel fields
  const v3OnlySettings = {
    schemaVersion: 3,
    hourlyRateAgorot: 4235,
    travelDailyAgorot: 1995,
  };
  const mV3Only = migrateSettings(v3OnlySettings);
  assert.equal(mV3Only.hourlyRateAgorot, 4235);
  assert.equal(mV3Only.hourlyRate, 42.35);
  assert.equal(mV3Only.travelDailyAgorot, 1995);
  assert.equal(mV3Only.travelDaily, 19.95);

  // Junk money values never crash and fall back safely
  const junkSet = migrateSettings({
    hourlyRate: NaN,
    monthlySalary: Infinity,
    travelDaily: -5,
    travelMonthlyCap: 'abc',
    globalOvertimePay: {},
  });
  assert.equal(Number.isInteger(junkSet.hourlyRateAgorot), true);
  assert.equal(junkSet.travelDailyAgorot, 0);
  assert.equal(Number.isInteger(junkSet.travelMonthlyCapAgorot), true);
  assert.equal(Number.isInteger(junkSet.globalOvertimePayAgorot), true);

  // Shift & template customHourlyRate preservation
  const v2Shift = {
    schemaVersion: 2,
    id: 'sh-v2',
    date: '2026-04-10',
    startTime: '07:00',
    endTime: '16:00',
    customHourlyRate: 39.11,
  };
  const mShift = migrateShift(v2Shift, DEFAULT_SETTINGS);
  assert.equal(mShift.schemaVersion, 3);
  assert.equal(mShift.customHourlyRateAgorot, 3911);
  assert.equal(mShift.customHourlyRate, 39.11);
  assert.deepEqual(migrateShift(mShift, DEFAULT_SETTINGS), mShift);

  const v3ShiftOnly = {
    schemaVersion: 3,
    id: 'sh-v3',
    date: '2026-04-11',
    startTime: '07:00',
    endTime: '16:00',
    customHourlyRateAgorot: 5175,
  };
  const mV3Shift = migrateShift(v3ShiftOnly, DEFAULT_SETTINGS);
  assert.equal(mV3Shift.customHourlyRateAgorot, 5175);
  assert.equal(mV3Shift.customHourlyRate, 51.75);

  const v2Tpl = {
    schemaVersion: 2,
    id: 'tpl-v2',
    name: 'מיוחדת',
    startTime: '08:00',
    endTime: '17:00',
    customHourlyRate: 56.64,
  };
  const mTpl = migrateTemplate(v2Tpl);
  assert.equal(mTpl.schemaVersion, 3);
  assert.equal(mTpl.customHourlyRateAgorot, 5664);
  assert.equal(mTpl.customHourlyRate, 56.64);
  assert.deepEqual(migrateTemplate(mTpl), mTpl);
});

test('S12. Old v1/v2 backup exports import cleanly into schema v3 integer agorot', () => {
  const v1Backup = {
    version: 1,
    settings: { hourlyRate: 39.11, travelDaily: 22.6 },
    shifts: [{ id: 'o1', date: '2026-03-01', startTime: '08:00', endTime: '16:00', customHourlyRate: 44.55 }],
  };
  const imp1 = migrateBackup(v1Backup, DEFAULT_SETTINGS);
  assert.equal(imp1.schemaVersion, 3);
  assert.equal(imp1.settings.hourlyRateAgorot, 3911);
  assert.equal(imp1.settings.travelDailyAgorot, 2260);
  assert.equal(imp1.shifts[0].customHourlyRateAgorot, 4455);

  const v2Backup = {
    version: 2,
    settings: { hourlyRate: 50.05 },
    shifts: [{ id: 'o2', date: '2026-03-02', startTime: '08:00', endTime: '16:00', customHourlyRate: null }],
    customTemplates: [{ id: 't2', name: 'ערב', startTime: '16:00', endTime: '23:00', customHourlyRate: 49.99 }],
  };
  const imp2 = migrateBackup(v2Backup, DEFAULT_SETTINGS);
  assert.equal(imp2.schemaVersion, 3);
  assert.equal(imp2.settings.hourlyRateAgorot, 5005);
  assert.equal(imp2.shifts[0].customHourlyRateAgorot, null);
  assert.equal(imp2.templates[0].customHourlyRateAgorot, 4999);
});

test('S13. firestore.rules accepts both v2 shekel and v3 integer agorot fields', () => {
  const rulesText = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
  for (const field of [
    'hourlyRate',
    'hourlyRateAgorot',
    'monthlySalary',
    'monthlySalaryAgorot',
    'travelDaily',
    'travelDailyAgorot',
    'travelMonthlyCap',
    'travelMonthlyCapAgorot',
    'globalOvertimePay',
    'globalOvertimePayAgorot',
    'customHourlyRate',
    'customHourlyRateAgorot',
  ]) {
    assert.ok(rulesText.includes(`'${field}'`), `Missing field '${field}' in firestore.rules`);
  }
  assert.ok(rulesText.includes('isNonNegInt'), 'Missing integer validator isNonNegInt');
  assert.ok(rulesText.includes('isNullableAgorot'), 'Missing nullable integer validator isNullableAgorot');
});
