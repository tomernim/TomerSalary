/**
 * Pure Stage 2 data model, migration, diffing, conflict resolution,
 * backup v4, and aggregate sync-state helpers for TomerSalary.
 *
 * No DOM or Firebase SDK dependencies — safe to run directly under Node.
 */
import {
  DEFAULT_SETTINGS,
  ENTRY_TYPE_IDS,
  SETTINGS_MONEY_FIELDS,
  clampSettingsPatch,
  normalizeSettings,
  sanitizeCustomTemplates,
  sanitizePayslipAudit,
  sanitizeShiftForStorage,
} from './israeliLaborLaw.js';
import { isValidYMDString } from './israeliHolidays.js';
import { fromAgorot, toAgorot } from './money.js';

export const SCHEMA_VERSION = 3;
export const LEGACY_EPOCH_ISO = '1970-01-01T00:00:00.000Z';

/**
 * Schema v3 Money Fields Inventory (stored as exact integer agorot, 1 NIS = 100 agorot)
 * --------------------------------------------------------------------------------------
 * Settings (/users/{uid}/meta/settings):
 *   - hourlyRate        -> hourlyRateAgorot       (e.g. 39.11 -> 3911)
 *   - monthlySalary     -> monthlySalaryAgorot    (e.g. 8190  -> 819000)
 *   - travelDaily       -> travelDailyAgorot      (e.g. 22.6  -> 2260)
 *   - travelMonthlyCap  -> travelMonthlyCapAgorot (0 = no cap)
 *   - globalOvertimePay -> globalOvertimePayAgorot
 * Shift (/users/{uid}/shifts/{shiftId}):
 *   - customHourlyRate  -> customHourlyRateAgorot (nullable int > 0)
 * Template (/users/{uid}/templates/{templateId}):
 *   - customHourlyRate  -> customHourlyRateAgorot (nullable int > 0)
 *
 * Companion shekel fields remain synchronized via `fromAgorot(...)` for UI & v2 rule compatibility.
 */
export const SCHEMA_V3_MONEY_FIELDS = Object.freeze({
  settings: Object.freeze(SETTINGS_MONEY_FIELDS.map(([sh, ag]) => Object.freeze({ shekel: sh, agorot: ag }))),
  shift: Object.freeze([Object.freeze({ shekel: 'customHourlyRate', agorot: 'customHourlyRateAgorot' })]),
  template: Object.freeze([Object.freeze({ shekel: 'customHourlyRate', agorot: 'customHourlyRateAgorot' })]),
});

const HHMM_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;
const NON_WORK_ENTRY_TYPES = new Set(ENTRY_TYPE_IDS.filter((id) => id !== 'work'));
const META_KEYS = new Set(['schemaVersion', 'rev', 'updatedAt', 'deviceId', 'deletedAt', 'conflictOf']);

/**
 * Normalize a timestamp value (ISO string, Date, Firestore Timestamp-like, or epoch ms)
 * into an ISO-8601 UTC string. Returns `fallback` when the value is unusable.
 */
export function normalizeIsoTimestamp(val, fallback = null) {
  if (val === null || val === undefined || val === '') return fallback;
  if (typeof val === 'string') {
    const ms = Date.parse(val);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
    return fallback;
  }
  if (val instanceof Date) {
    const ms = val.getTime();
    return Number.isFinite(ms) ? val.toISOString() : fallback;
  }
  if (typeof val === 'number') {
    return Number.isFinite(val) ? new Date(val).toISOString() : fallback;
  }
  if (typeof val === 'object') {
    if (typeof val.toDate === 'function') {
      try {
        const d = val.toDate();
        if (d instanceof Date && Number.isFinite(d.getTime())) {
          return d.toISOString();
        }
      } catch {
        return fallback;
      }
    }
    if (Number.isFinite(val.seconds)) {
      const nanos = Number.isFinite(val.nanoseconds) ? val.nanoseconds : 0;
      const ms = val.seconds * 1000 + Math.floor(nanos / 1e6);
      if (Number.isFinite(ms)) return new Date(ms).toISOString();
    }
  }
  return fallback;
}

function normalizeDeviceId(deviceId, fallback = 'local') {
  if (typeof deviceId === 'string' && deviceId.trim()) {
    return deviceId.trim().slice(0, 64);
  }
  return fallback;
}

function normalizeRev(rev, fallback = 0) {
  return Number.isInteger(rev) && rev >= 0 ? rev : fallback;
}

function canonicalizeValue(val) {
  if (val === null || val === undefined) return null;
  if (Array.isArray(val)) return val.map(canonicalizeValue);
  if (typeof val === 'object') {
    const out = {};
    for (const key of Object.keys(val).sort()) {
      if (val[key] === undefined) continue;
      out[key] = canonicalizeValue(val[key]);
    }
    return out;
  }
  return val;
}

function stripMetaForCompare(record) {
  if (!record || typeof record !== 'object') return {};
  const out = {};
  for (const key of Object.keys(record).sort()) {
    if (META_KEYS.has(key) || record[key] === undefined) continue;
    out[key] = canonicalizeValue(record[key]);
  }
  return out;
}

function contentEqual(a, b) {
  return JSON.stringify(stripMetaForCompare(a)) === JSON.stringify(stripMetaForCompare(b));
}

function deletedStateEqual(a, b) {
  return Boolean(a?.deletedAt) === Boolean(b?.deletedAt);
}

function toRecordMap(input) {
  const map = new Map();
  if (!input) return map;
  if (input instanceof Map) {
    for (const [id, rec] of input.entries()) {
      if (rec && typeof rec === 'object' && id) {
        map.set(String(id), { ...rec, id: String(rec.id || id) });
      }
    }
    return map;
  }
  if (Array.isArray(input)) {
    for (const rec of input) {
      if (rec && typeof rec === 'object' && rec.id) {
        map.set(String(rec.id), rec);
      }
    }
    return map;
  }
  return map;
}

function buildDeterministicLegacyId(prefix, parts) {
  const raw = parts.map((p) => String(p ?? '').replace(/[^a-zA-Z0-9_-]/g, '')).join('-');
  return `${prefix}-${raw}`.slice(0, 64);
}

/**
 * Stamp a record with Stage 2 synchronization metadata.
 *
 * `rev` rules:
 * - When `incrementRev` is `true` (default): if `record.rev` is a non-negative integer,
 *   the returned `rev` is `record.rev + 1`; otherwise `rev` starts at `1`.
 * - When `incrementRev` is `false`: preserves a valid non-negative integer `record.rev`,
 *   or defaults to `1` if missing/invalid.
 *
 * `deletedAt`:
 * - If explicitly passed in options (including `null`), uses that normalized value.
 * - Otherwise preserves an existing normalized `record.deletedAt`, defaulting to `null`.
 */
export function stampRecord(record, options = {}) {
  const safeOptions = options && typeof options === 'object' ? options : {};
  const {
    deviceId = 'local',
    now,
    incrementRev = true,
    deletedAt,
    maxConflictOfLen = 128,
  } = safeOptions;
  const base = record && typeof record === 'object' && !Array.isArray(record) ? { ...record } : {};
  const prevRev = normalizeRev(base.rev, -1);
  const nextRev = incrementRev
    ? (prevRev >= 0 ? prevRev + 1 : 1)
    : (prevRev >= 0 ? prevRev : 1);

  const isoNow = normalizeIsoTimestamp(now, null) || new Date().toISOString();
  const resolvedDeletedAt = Object.prototype.hasOwnProperty.call(safeOptions, 'deletedAt')
    ? (deletedAt === null ? null : normalizeIsoTimestamp(deletedAt, null))
    : normalizeIsoTimestamp(base.deletedAt, null);

  const stamped = {
    ...base,
    schemaVersion: SCHEMA_VERSION,
    rev: nextRev,
    updatedAt: isoNow,
    deviceId: normalizeDeviceId(deviceId, 'local'),
    deletedAt: resolvedDeletedAt,
  };

  if (typeof base.conflictOf === 'string' && base.conflictOf.trim()) {
    stamped.conflictOf = base.conflictOf.trim().slice(0, maxConflictOfLen);
  } else {
    delete stamped.conflictOf;
  }

  return stamped;
}

/**
 * Migrate any legacy or current shift record into the canonical Stage 2 shape.
 * Pure, idempotent, never throws on junk; returns `null` for unusable records.
 */
export function migrateShift(raw, fallbackSettings = DEFAULT_SETTINGS) {
  try {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const dateStr = String(raw.date || '').trim();
    if (!isValidYMDString(dateStr)) return null;

    const entryType = ENTRY_TYPE_IDS.includes(raw.entryType) ? raw.entryType : 'work';
    const isLeave = NON_WORK_ENTRY_TYPES.has(entryType);
    if (!isLeave) {
      const startOk = HHMM_RE.test(String(raw.startTime || '').trim());
      const endOk = HHMM_RE.test(String(raw.endTime || '').trim());
      if (!startOk || !endOk) return null;
    }

    const hasAg =
      raw.customHourlyRateAgorot !== null &&
      raw.customHourlyRateAgorot !== undefined &&
      raw.customHourlyRateAgorot !== '';
    const hasSh =
      raw.customHourlyRate !== null &&
      raw.customHourlyRate !== undefined &&
      raw.customHourlyRate !== '';
    const sanitized = sanitizeShiftForStorage(
      {
        ...raw,
        id:
          typeof raw.id === 'string' && raw.id.trim()
            ? raw.id.trim()
            : buildDeterministicLegacyId('sh-leg', [dateStr, entryType, raw.startTime, raw.endTime]),
        date: dateStr,
        entryType,
        ...(hasAg && Number.isInteger(Number(raw.customHourlyRateAgorot))
          ? { customHourlyRateAgorot: Number(raw.customHourlyRateAgorot) }
          : {}),
        ...(!hasAg && hasSh && Number.isFinite(Number(raw.customHourlyRate))
          ? { customHourlyRateAgorot: toAgorot(raw.customHourlyRate) }
          : {}),
      },
      fallbackSettings,
    );
    if (!sanitized) return null;

    if (sanitized.customHourlyRateAgorot !== null) {
      sanitized.customHourlyRate = fromAgorot(sanitized.customHourlyRateAgorot);
    }

    const migrated = {
      ...sanitized,
      schemaVersion: SCHEMA_VERSION,
      rev: normalizeRev(raw.rev, 0),
      updatedAt: normalizeIsoTimestamp(raw.updatedAt, LEGACY_EPOCH_ISO),
      deviceId: normalizeDeviceId(raw.deviceId, 'legacy'),
      deletedAt: raw.deletedAt ? normalizeIsoTimestamp(raw.deletedAt, null) : null,
    };

    if (typeof raw.conflictOf === 'string' && raw.conflictOf.trim()) {
      migrated.conflictOf = raw.conflictOf.trim().slice(0, 128);
    }

    return migrated;
  } catch {
    return null;
  }
}

/**
 * Migrate any legacy or current custom template record into the canonical Stage 2 shape.
 * Pure, idempotent, never throws on junk; returns `null` for unusable records.
 */
export function migrateTemplate(raw) {
  try {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const name = String(raw.name || '').trim();
    if (!name) return null;

    const fallbackId = buildDeterministicLegacyId('tpl-leg', [
      name.slice(0, 12),
      raw.startTime || '0700',
      raw.endTime || '1600',
    ]);
    const [sanitized] = sanitizeCustomTemplates([
      {
        ...raw,
        id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : fallbackId,
        name,
      },
    ]);
    if (!sanitized) return null;

    if (sanitized.customHourlyRateAgorot !== null) {
      sanitized.customHourlyRate = fromAgorot(sanitized.customHourlyRateAgorot);
    }

    const migrated = {
      ...sanitized,
      schemaVersion: SCHEMA_VERSION,
      rev: normalizeRev(raw.rev, 0),
      updatedAt: normalizeIsoTimestamp(raw.updatedAt, LEGACY_EPOCH_ISO),
      deviceId: normalizeDeviceId(raw.deviceId, 'legacy'),
      deletedAt: raw.deletedAt ? normalizeIsoTimestamp(raw.deletedAt, null) : null,
    };

    if (typeof raw.conflictOf === 'string' && raw.conflictOf.trim()) {
      migrated.conflictOf = raw.conflictOf.trim().slice(0, 64);
    }

    return migrated;
  } catch {
    return null;
  }
}

/**
 * Migrate any legacy or current settings object into the canonical Stage 2 shape.
 * Drops legacy nested `customTemplates` and unknown keys via `clampSettingsPatch`.
 * Pure, idempotent, never throws on junk; returns `null` for non-object inputs.
 */
export function migrateSettings(raw) {
  try {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const clamped = clampSettingsPatch(raw);
    const inputForNormalize = Number(raw.schemaVersion) >= 3
      ? { ...clamped, schemaVersion: raw.schemaVersion }
      : clamped;
    const normalized = normalizeSettings(inputForNormalize);
    return {
      ...normalized,
      schemaVersion: SCHEMA_VERSION,
      rev: normalizeRev(raw.rev, 0),
      updatedAt: normalizeIsoTimestamp(raw.updatedAt, LEGACY_EPOCH_ISO),
      deviceId: normalizeDeviceId(raw.deviceId, 'legacy'),
    };
  } catch {
    return null;
  }
}

/**
 * Partition records into `{ active, trash }` based on `deletedAt`.
 * Safe on non-array/junk inputs.
 */
export function splitTrash(records) {
  if (!Array.isArray(records)) return { active: [], trash: [] };
  const active = [];
  const trash = [];
  for (const rec of records) {
    if (!rec || typeof rec !== 'object') continue;
    if (rec.deletedAt) trash.push(rec);
    else active.push(rec);
  }
  return { active, trash };
}

/**
 * Return only active (non-deleted) records.
 */
export function getActiveRecords(records) {
  return splitTrash(records).active;
}

/**
 * Compute per-record upserts and tombstones between `prevSynced` and `next`.
 * Content comparison ignores `schemaVersion`, `rev`, `updatedAt`, `deviceId`, `deletedAt`, `conflictOf`.
 *
 * - Disappeared active records become tombstones (`deletedAt`, `rev + 1`).
 * - Reappearing tombstoned records become active upserts (`deletedAt: null`, `rev + 1`, `conflictOf` cleared).
 * - Unchanged records are omitted.
 */
export function diffRecords(prevSynced, next, options = {}) {
  const { deviceId = 'local', now } = options && typeof options === 'object' ? options : {};
  const isoNow = normalizeIsoTimestamp(now, null) || new Date().toISOString();
  const prevMap = toRecordMap(prevSynced);
  const nextMap = toRecordMap(next);

  const upserts = [];
  const tombstones = [];

  for (const [id, nextRec] of nextMap.entries()) {
    const prevRec = prevMap.get(id) || null;
    const nextIsDeleted = Boolean(nextRec.deletedAt);

    if (nextIsDeleted) {
      const nextDeletedAt = normalizeIsoTimestamp(nextRec.deletedAt, isoNow);
      if (!prevRec) {
        const stamped = stampRecord(
          { ...nextRec, id },
          { deviceId, now: isoNow, incrementRev: false, deletedAt: nextDeletedAt },
        );
        tombstones.push(stamped);
      } else if (!prevRec.deletedAt || !contentEqual(prevRec, nextRec)) {
        const stamped = stampRecord(
          { ...nextRec, id, rev: prevRec.rev },
          { deviceId, now: isoNow, incrementRev: true, deletedAt: nextDeletedAt },
        );
        tombstones.push(stamped);
      }
      continue;
    }

    if (!prevRec) {
      const cleaned = { ...nextRec, id };
      delete cleaned.conflictOf;
      upserts.push(
        stampRecord(cleaned, { deviceId, now: isoNow, incrementRev: true, deletedAt: null }),
      );
      continue;
    }

    const wasDeleted = Boolean(prevRec.deletedAt);
    const changed = !contentEqual(prevRec, nextRec);

    if (wasDeleted || changed) {
      const cleaned = { ...nextRec, id, rev: prevRec.rev };
      if (wasDeleted) delete cleaned.conflictOf;
      upserts.push(
        stampRecord(cleaned, { deviceId, now: isoNow, incrementRev: true, deletedAt: null }),
      );
    }
  }

  for (const [id, prevRec] of prevMap.entries()) {
    if (nextMap.has(id)) continue;
    if (prevRec.deletedAt) continue;
    tombstones.push(
      stampRecord(
        { ...prevRec, id },
        { deviceId, now: isoNow, incrementRev: true, deletedAt: isoNow },
      ),
    );
  }

  return { upserts, tombstones };
}

function makeConflictCopyId(origId, isoNow, maxIdLen) {
  const ts36 = Math.max(0, Date.parse(isoNow) || Date.now()).toString(36);
  const rand = Math.random().toString(36).slice(2, 5);
  const suffix = `-${ts36}-${rand}`;
  const prefix = 'conf-';
  const room = Math.max(4, maxIdLen - prefix.length - suffix.length);
  return `${prefix}${String(origId || 'rec').slice(0, room)}${suffix}`.slice(0, maxIdLen);
}

/**
 * Per-record 3-way merge for remote snapshots against local state and last-synced baseline.
 *
 * Returns `{ winner, conflict, conflictCopy, reason }`:
 * - Stale remote ignored (`conflict: false`, `winner: local`).
 * - Local clean (or absent, or same-device echo) takes remote (`conflict: false`, `winner: remote`).
 * - Both changed: newer `updatedAt` wins (tie: higher `rev`, then remote wins);
 *   `conflict: true`, and loser is returned as a trash-marked `conflictCopy` with `conflictOf`.
 */
export function mergeRemoteRecord(local, remote, baseline, options = {}) {
  const {
    deviceId = 'local',
    now,
    maxIdLen = 128,
  } = options && typeof options === 'object' ? options : {};
  const isoNow = normalizeIsoTimestamp(now, null) || new Date().toISOString();

  if (!remote || typeof remote !== 'object') {
    return { winner: local || null, conflict: false, conflictCopy: null, reason: 'no_remote' };
  }
  if (!local || typeof local !== 'object') {
    return { winner: remote, conflict: false, conflictCopy: null, reason: 'no_local' };
  }

  const localRev = normalizeRev(local.rev, 0);
  const remoteRev = normalizeRev(remote.rev, 0);
  const baseRev = baseline ? normalizeRev(baseline.rev, 0) : null;

  const sameContent = contentEqual(local, remote) && deletedStateEqual(local, remote);
  if (sameContent) {
    const winner = remoteRev >= localRev ? remote : local;
    return { winner, conflict: false, conflictCopy: null, reason: 'identical' };
  }

  // Same-device echo with equal or newer revision
  if (local.deviceId && remote.deviceId && local.deviceId === remote.deviceId && remoteRev >= localRev) {
    return { winner: remote, conflict: false, conflictCopy: null, reason: 'self_echo' };
  }

  // Stale remote relative to baseline or local (when no baseline exists)
  if (baseline) {
    if (remoteRev < baseRev) {
      return { winner: local, conflict: false, conflictCopy: null, reason: 'stale_remote' };
    }
    const remoteMatchesBaseline =
      contentEqual(remote, baseline) && deletedStateEqual(remote, baseline);
    if (remoteMatchesBaseline && remoteRev <= baseRev) {
      return { winner: local, conflict: false, conflictCopy: null, reason: 'stale_remote' };
    }

    const localMatchesBaseline =
      contentEqual(local, baseline) && deletedStateEqual(local, baseline);
    if (localMatchesBaseline && localRev <= baseRev) {
      return { winner: remote, conflict: false, conflictCopy: null, reason: 'local_clean' };
    }
  } else {
    if (remoteRev < localRev) {
      return { winner: local, conflict: false, conflictCopy: null, reason: 'stale_remote' };
    }
  }

  // Both sides diverged -> newer updatedAt wins; tie-breaker: higher rev, then remote
  const localTs = Date.parse(normalizeIsoTimestamp(local.updatedAt, LEGACY_EPOCH_ISO)) || 0;
  const remoteTs = Date.parse(normalizeIsoTimestamp(remote.updatedAt, LEGACY_EPOCH_ISO)) || 0;

  let winner;
  let loser;
  if (localTs > remoteTs) {
    winner = local;
    loser = remote;
  } else if (remoteTs > localTs) {
    winner = remote;
    loser = local;
  } else if (localRev > remoteRev) {
    winner = local;
    loser = remote;
  } else {
    winner = remote;
    loser = local;
  }

  const conflictCopy = stampRecord(
    {
      ...loser,
      id: makeConflictCopyId(loser.id, isoNow, maxIdLen),
      conflictOf: String(loser.id || '').slice(0, maxIdLen),
    },
    {
      deviceId,
      now: isoNow,
      incrementRev: false,
      deletedAt: isoNow,
      maxConflictOfLen: maxIdLen,
    },
  );
  conflictCopy.rev = 1;

  return {
    winner,
    conflict: true,
    conflictCopy,
    reason: 'conflict',
  };
}

/**
 * Document-level merge for settings.
 * Preserves local dirty keys when remote snapshot arrives while edits are pending,
 * and ignores stale remote snapshots with an older `rev`.
 */
export function mergeRemoteSettings(local, remote, baseline, options = {}) {
  const { dirtyKeys = [], deviceId = 'local' } = options && typeof options === 'object' ? options : {};
  const dirtySet = new Set(Array.isArray(dirtyKeys) ? dirtyKeys : []);

  if (!remote || typeof remote !== 'object') {
    return { settings: local || null, conflict: false, reason: 'no_remote' };
  }
  if (!local || typeof local !== 'object') {
    return { settings: remote, conflict: false, reason: 'no_local' };
  }

  const localRev = normalizeRev(local.rev, 0);
  const remoteRev = normalizeRev(remote.rev, 0);
  const baseRev = baseline ? normalizeRev(baseline.rev, 0) : null;

  if (baseline && remoteRev < baseRev) {
    return { settings: local, conflict: false, reason: 'stale_remote' };
  }

  if (dirtySet.size === 0) {
    if (!baseline && remoteRev < localRev) {
      return { settings: local, conflict: false, reason: 'stale_remote' };
    }
    return { settings: remote, conflict: false, reason: 'local_clean' };
  }

  if (remoteRev < localRev) {
    return { settings: local, conflict: false, reason: 'stale_remote' };
  }

  const merged = { ...remote };
  let conflict = false;
  const fromOtherDevice = remote.deviceId && remote.deviceId !== deviceId && remote.deviceId !== local.deviceId;

  for (const key of dirtySet) {
    if (META_KEYS.has(key)) continue;
    const baseVal = baseline ? baseline[key] : undefined;
    if (
      fromOtherDevice &&
      baseline &&
      JSON.stringify(remote[key]) !== JSON.stringify(baseVal) &&
      JSON.stringify(remote[key]) !== JSON.stringify(local[key])
    ) {
      conflict = true;
    }
    if (Object.prototype.hasOwnProperty.call(local, key)) {
      merged[key] = local[key];
    }
  }

  // Keep highest rev so subsequent saves stay monotonic
  merged.rev = Math.max(localRev, remoteRev);
  return {
    settings: merged,
    conflict,
    reason: conflict ? 'conflict' : 'merged_dirty',
  };
}

/**
 * Build a version 4 full JSON backup payload including active records, trash, and payslipAudit.
 */
export function buildBackupV4({
  settings,
  shifts = [],
  templates,
  customTemplates,
  trash = {},
  payslipAudit,
  exportedAt,
} = {}) {
  const safeTemplatesInput = Array.isArray(templates)
    ? templates
    : Array.isArray(customTemplates)
      ? customTemplates
      : [];

  const migratedSettings = migrateSettings(settings || DEFAULT_SETTINGS) || migrateSettings(DEFAULT_SETTINGS);
  const shiftParts = splitTrash(
    (Array.isArray(shifts) ? shifts : []).map((s) => migrateShift(s, migratedSettings)).filter(Boolean),
  );
  const tplParts = splitTrash(
    safeTemplatesInput.map((t) => migrateTemplate(t)).filter(Boolean),
  );

  const explicitTrashShifts = (Array.isArray(trash?.shifts) ? trash.shifts : [])
    .map((s) => migrateShift(s, migratedSettings))
    .filter(Boolean)
    .map((s) => (s.deletedAt ? s : { ...s, deletedAt: exportedAt || new Date().toISOString() }));
  const explicitTrashTemplates = (Array.isArray(trash?.templates) ? trash.templates : [])
    .map((t) => migrateTemplate(t))
    .filter(Boolean)
    .map((t) => (t.deletedAt ? t : { ...t, deletedAt: exportedAt || new Date().toISOString() }));

  const trashShiftMap = new Map();
  for (const s of [...shiftParts.trash, ...explicitTrashShifts]) {
    trashShiftMap.set(s.id, s);
  }
  const trashTplMap = new Map();
  for (const t of [...tplParts.trash, ...explicitTrashTemplates]) {
    trashTplMap.set(t.id, t);
  }

  const activeTemplates = tplParts.active;
  const isoExported = normalizeIsoTimestamp(exportedAt, null) || new Date().toISOString();

  return {
    app: 'TomerSalary',
    version: 4,
    schemaVersion: SCHEMA_VERSION,
    exportedAt: isoExported,
    settings: migratedSettings,
    shifts: shiftParts.active,
    templates: activeTemplates,
    customTemplates: activeTemplates,
    trash: {
      shifts: [...trashShiftMap.values()],
      templates: [...trashTplMap.values()],
    },
    payslipAudit: sanitizePayslipAudit(payslipAudit),
  };
}

/**
 * Parse and migrate any backup payload (v1, v2, v3, or v4) into canonical Stage 2 shape.
 * Pure, never throws on junk; returns `null` when structure is invalid.
 */
export function migrateBackup(parsed, fallbackSettings = DEFAULT_SETTINGS) {
  try {
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Array.isArray(parsed.shifts)) {
      return null;
    }

    const version = Number(parsed.version || 1);
    const hasSettings =
      parsed.settings && typeof parsed.settings === 'object' && !Array.isArray(parsed.settings);
    const settingsPatch = hasSettings ? clampSettingsPatch(parsed.settings) : null;
    const settings = hasSettings ? migrateSettings(parsed.settings) : null;
    const shiftFallback = settings || fallbackSettings || DEFAULT_SETTINGS;

    const rawShiftParts = splitTrash(
      parsed.shifts.map((sh) => migrateShift(sh, shiftFallback)).filter(Boolean),
    );
    const rawTemplatesList = Array.isArray(parsed.templates)
      ? parsed.templates
      : Array.isArray(parsed.customTemplates)
        ? parsed.customTemplates
        : Array.isArray(parsed.settings?.customTemplates)
          ? parsed.settings.customTemplates
          : [];
    const rawTplParts = splitTrash(rawTemplatesList.map((tpl) => migrateTemplate(tpl)).filter(Boolean));

    const fallbackDeletedIso = normalizeIsoTimestamp(parsed.exportedAt, null) || LEGACY_EPOCH_ISO;
    const extraTrashShifts = (Array.isArray(parsed.trash?.shifts) ? parsed.trash.shifts : [])
      .map((sh) => migrateShift(sh, shiftFallback))
      .filter(Boolean)
      .map((sh) => (sh.deletedAt ? sh : { ...sh, deletedAt: fallbackDeletedIso }));
    const extraTrashTemplates = (Array.isArray(parsed.trash?.templates) ? parsed.trash.templates : [])
      .map((tpl) => migrateTemplate(tpl))
      .filter(Boolean)
      .map((tpl) => (tpl.deletedAt ? tpl : { ...tpl, deletedAt: fallbackDeletedIso }));

    const trashShiftMap = new Map();
    for (const s of [...rawShiftParts.trash, ...extraTrashShifts]) {
      trashShiftMap.set(s.id, s);
    }
    const trashTplMap = new Map();
    for (const t of [...rawTplParts.trash, ...extraTrashTemplates]) {
      trashTplMap.set(t.id, t);
    }

    const payslipAudit = sanitizePayslipAudit(parsed.payslipAudit);

    return {
      version,
      schemaVersion: SCHEMA_VERSION,
      settings,
      settingsPatch,
      shifts: rawShiftParts.active,
      templates: rawTplParts.active,
      customTemplates: rawTplParts.active,
      trash: {
        shifts: [...trashShiftMap.values()],
        templates: [...trashTplMap.values()],
      },
      payslipAudit,
      auditMonthCount: Object.keys(payslipAudit).length,
      trashCount: trashShiftMap.size + trashTplMap.size,
    };
  } catch {
    return null;
  }
}

function formatSyncTimeHM(isoOrMs) {
  const iso = normalizeIsoTimestamp(isoOrMs, null);
  if (!iso) return '';
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * Compute one honest aggregate sync status across settings, shifts, and templates.
 */
export function computeAggregateSyncState({
  isOffline = false,
  cloudError = '',
  pendingSettings = false,
  pendingShifts = false,
  pendingTemplates = false,
  hasLocalPendingPatch = false,
  loadedSettings = false,
  loadedShifts = false,
  loadedTemplates = false,
  cacheSettings = false,
  cacheShifts = false,
  cacheTemplates = false,
  lastSyncedAt = null,
} = {}) {
  const hasPendingWrites = Boolean(
    pendingSettings || pendingShifts || pendingTemplates || hasLocalPendingPatch,
  );
  const fromCache = Boolean(cacheSettings || cacheShifts || cacheTemplates);
  const allLoaded = Boolean(loadedSettings && loadedShifts && loadedTemplates);

  if (isOffline) {
    return {
      status: 'offline',
      text: hasPendingWrites ? 'לא מקוון · ממתין לסנכרון' : 'לא מקוון (שמור מקומית)',
      dotClass: 'local',
      hasPendingWrites,
      fromCache,
      allLoaded,
    };
  }
  if (cloudError) {
    return {
      status: 'error',
      text: 'שגיאת סנכרון',
      dotClass: 'error',
      hasPendingWrites,
      fromCache,
      allLoaded,
    };
  }
  if (hasPendingWrites) {
    return {
      status: 'pending',
      text: 'ממתין לסנכרון...',
      dotClass: 'pending',
      hasPendingWrites,
      fromCache,
      allLoaded,
    };
  }
  if (!allLoaded) {
    return {
      status: 'loading',
      text: 'מסנכרן...',
      dotClass: 'pending',
      hasPendingWrites,
      fromCache,
      allLoaded,
    };
  }
  if (fromCache) {
    return {
      status: 'cached',
      text: 'מטמון מקומי (ממתין לסנכרון)',
      dotClass: 'cached',
      hasPendingWrites,
      fromCache,
      allLoaded,
    };
  }
  const hm = formatSyncTimeHM(lastSyncedAt);
  return {
    status: 'synced',
    text: hm ? `מסונכרן (${hm})` : 'מסונכרן לענן',
    dotClass: 'online',
    hasPendingWrites,
    fromCache,
    allLoaded,
  };
}
