/**
 * Shift Cost & Absence Calculator - Pure Calculation & Parsing Engine
 *
 * Offline-first, zero-dependency, UMD/Node/ESM compatible module.
 * All monetary arithmetic uses exact integer pence internally.
 */
(function (root) {
  'use strict';

  var DEFAULT_BRADFORD_THRESHOLDS = Object.freeze({
    monitor: 51,
    informal: 125,
    formal: 400,
  });

  var DEFAULT_MIN_REST_HOURS = 11;
  var HOURS_SCALE = 10000;
  var DAYS_SCALE = 100;
  var MS_PER_MINUTE = 60000;
  var MS_PER_DAY = 86400000;

  /* ------------------------------------------------------------------------
   * Exact Integer-Pence & Decimal Rational Helpers
   * ------------------------------------------------------------------------ */

  /**
   * Expand numeric or decimal string input into exact { sign, intPart, fracPart }.
   * Returns null if malformed.
   */
  function parseDecimalComponents(raw) {
    if (raw === null || raw === undefined) return null;
    var str;
    if (typeof raw === 'number') {
      if (!Number.isFinite(raw)) return null;
      str = String(raw);
    } else if (typeof raw === 'string') {
      str = raw.trim().replace(/^([+-])?\s*£/, '$1').replace(/,/g, '');
      if (str === '') return null;
    } else {
      return null;
    }

    var sign = 1;
    if (str[0] === '-') {
      sign = -1;
      str = str.slice(1);
    } else if (str[0] === '+') {
      str = str.slice(1);
    }

    // Handle scientific notation (e.g. 1e-7 or 2.5e3) cleanly without float drift
    var sciMatch = /^(\d+)(?:\.(\d+))?[eE]([+-]?\d+)$/.exec(str);
    if (sciMatch) {
      var digits = sciMatch[1] + (sciMatch[2] || '');
      var fracLen = (sciMatch[2] || '').length;
      var exp = parseInt(sciMatch[3], 10) - fracLen;
      if (exp >= 0) {
        return {
          sign: sign,
          intPart: digits + '0'.repeat(exp),
          fracPart: '',
        };
      }
      var pos = digits.length + exp;
      if (pos > 0) {
        return {
          sign: sign,
          intPart: digits.slice(0, pos),
          fracPart: digits.slice(pos),
        };
      }
      return {
        sign: sign,
        intPart: '0',
        fracPart: '0'.repeat(-pos) + digits,
      };
    }

    var match = /^(?:(\d+)(?:\.(\d*))?|\.(\d+))$/.exec(str);
    if (!match) return null;

    return {
      sign: sign,
      intPart: match[1] || '0',
      fracPart: match[2] !== undefined ? match[2] : (match[3] || ''),
    };
  }

  /**
   * Convert a decimal number or string into an exact BigInt rational { num, den }.
   */
  function toBigIntRational(raw) {
    var parts = parseDecimalComponents(raw);
    if (!parts) {
      throw new RangeError('Invalid numeric value: ' + String(raw));
    }
    var trimmedFrac = parts.fracPart.replace(/0+$/, '');
    var combined = parts.intPart + trimmedFrac;
    var num = BigInt(combined) * BigInt(parts.sign);
    var den = BigInt('1' + '0'.repeat(trimmedFrac.length));
    return { num: num, den: den };
  }

  /**
   * Round a BigInt fraction (num / den, den > 0) half-away-from-zero to nearest BigInt.
   */
  function roundHalfAwayBigInt(num, den) {
    if (den <= 0n) {
      throw new RangeError('Denominator must be positive');
    }
    var sign = num < 0n ? -1n : 1n;
    var absNum = num < 0n ? -num : num;
    var rounded = (absNum * 2n + den) / (den * 2n);
    return sign * rounded;
  }

  /**
   * Convert a GBP pounds value (number or string) to exact integer pence.
   * Uses decimal digit parsing with half-away-from-zero rounding (no float drift).
   */
  function toPence(pounds) {
    if (pounds === 0 || pounds === '0') return 0;
    var parts = parseDecimalComponents(pounds);
    if (!parts) {
      throw new RangeError('Invalid GBP amount for toPence: ' + String(pounds));
    }
    var wholePence = BigInt(parts.intPart) * 100n;
    var fracPadded = parts.fracPart.padEnd(3, '0');
    var subPence = BigInt(fracPadded.slice(0, 2));
    var carry = Number(fracPadded[2]) >= 5 ? 1n : 0n;
    var total = (wholePence + subPence + carry) * BigInt(parts.sign);
    var result = Number(total);
    return Object.is(result, -0) ? 0 : result;
  }

  /**
   * Convert integer pence back to a GBP number (e.g. 1250 -> 12.5).
   */
  function fromPence(pence) {
    if (typeof pence !== 'number' || !Number.isFinite(pence)) {
      throw new RangeError('Invalid pence value for fromPence: ' + String(pence));
    }
    var intPence = Math.round(pence);
    var sign = intPence < 0 ? '-' : '';
    var abs = Math.abs(intPence);
    var whole = Math.floor(abs / 100);
    var rem = String(abs % 100).padStart(2, '0');
    var num = Number(sign + whole + '.' + rem);
    return Object.is(num, -0) ? 0 : num;
  }

  /**
   * Format integer pence as a British Pounds string (e.g. 123456 -> "£1,234.56").
   * Uses pure integer division/modulo (zero float arithmetic).
   */
  function formatGBP(pence, options) {
    if (typeof pence !== 'number' || !Number.isFinite(pence)) {
      throw new RangeError('Invalid pence value for formatGBP: ' + String(pence));
    }
    var opts = options || {};
    var intPence = Math.round(pence);
    var negative = intPence < 0;
    var abs = Math.abs(intPence);
    var whole = Math.floor(abs / 100);
    var rem = String(abs % 100).padStart(2, '0');
    var wholeFormatted = String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    var prefix = negative ? '-£' : (opts.showSign && abs > 0 ? '+£' : '£');
    return prefix + wholeFormatted + '.' + rem;
  }

  /**
   * Multiply exact integer hourly rate in pence by hours and optional multiplier,
   * returning exact integer pence (half-away-from-zero rounding).
   */
  function multiplyPence(ratePence, hours, multiplier) {
    var safeRate = BigInt(Math.round(ratePence));
    if (safeRate === 0n) return 0;
    var h = toBigIntRational(hours);
    if (h.num === 0n) return 0;
    var m = multiplier === undefined ? { num: 1n, den: 1n } : toBigIntRational(multiplier);
    if (m.num === 0n) return 0;

    var num = safeRate * h.num * m.num;
    var den = h.den * m.den;
    var res = Number(roundHalfAwayBigInt(num, den));
    return Object.is(res, -0) ? 0 : res;
  }

  /**
   * Convert a decimal number to exact scaled integer units (for drift-free sums).
   */
  function toScaledInt(value, scale) {
    var r = toBigIntRational(value);
    var scaled = roundHalfAwayBigInt(r.num * BigInt(scale), r.den);
    return Number(scaled);
  }

  function fromScaledInt(scaledInt, scale) {
    var val = scaledInt / scale;
    return Object.is(val, -0) ? 0 : Number(val.toFixed(Math.round(Math.log10(scale))));
  }

  /* ------------------------------------------------------------------------
   * Date, Time & CSV Parsing Helpers
   * ------------------------------------------------------------------------ */

  /**
   * Parse YYYY-MM-DD or DD/MM/YYYY into normalised ISO YYYY-MM-DD and calendar parts.
   * Rejects impossible calendar dates such as 2026-02-30.
   */
  function parseCalendarDate(raw) {
    if (typeof raw !== 'string') return null;
    var trimmed = raw.trim();
    var year, month, day;

    var isoMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    var ukMatch = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(trimmed);

    if (isoMatch) {
      year = parseInt(isoMatch[1], 10);
      month = parseInt(isoMatch[2], 10);
      day = parseInt(isoMatch[3], 10);
    } else if (ukMatch) {
      day = parseInt(ukMatch[1], 10);
      month = parseInt(ukMatch[2], 10);
      year = parseInt(ukMatch[3], 10);
    } else {
      return null;
    }

    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    var utcMs = Date.UTC(year, month - 1, day);
    var check = new Date(utcMs);
    if (
      check.getUTCFullYear() !== year ||
      check.getUTCMonth() !== month - 1 ||
      check.getUTCDate() !== day
    ) {
      return null;
    }

    var iso =
      String(year).padStart(4, '0') +
      '-' +
      String(month).padStart(2, '0') +
      '-' +
      String(day).padStart(2, '0');

    return { year: year, month: month, day: day, iso: iso, utcMs: utcMs };
  }

  /**
   * Parse HH:MM or H:MM or HH:MM:SS into normalised HH:MM and minutes from midnight.
   */
  function parseClockTime(raw) {
    if (typeof raw !== 'string') return null;
    var trimmed = raw.trim();
    var match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(trimmed);
    if (!match) return null;

    var hours = parseInt(match[1], 10);
    var minutes = parseInt(match[2], 10);
    var seconds = match[3] !== undefined ? parseInt(match[3], 10) : 0;

    if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59 || seconds < 0 || seconds > 59) {
      return null;
    }

    var formatted =
      String(hours).padStart(2, '0') + ':' + String(minutes).padStart(2, '0');

    return {
      hours: hours,
      minutes: minutes,
      seconds: seconds,
      totalMinutes: hours * 60 + minutes,
      formatted: formatted,
    };
  }

  function formatUtcDateTime(utcMs) {
    var d = new Date(utcMs);
    return (
      String(d.getUTCFullYear()).padStart(4, '0') +
      '-' +
      String(d.getUTCMonth() + 1).padStart(2, '0') +
      '-' +
      String(d.getUTCDate()).padStart(2, '0') +
      ' ' +
      String(d.getUTCHours()).padStart(2, '0') +
      ':' +
      String(d.getUTCMinutes()).padStart(2, '0')
    );
  }

  function formatUtcDate(utcMs) {
    var d = new Date(utcMs);
    return (
      String(d.getUTCFullYear()).padStart(4, '0') +
      '-' +
      String(d.getUTCMonth() + 1).padStart(2, '0') +
      '-' +
      String(d.getUTCDate()).padStart(2, '0')
    );
  }

  /**
   * RFC-4180 compliant CSV parser preserving original 1-based line numbers.
   * Skips completely blank lines and strips UTF-8 BOM if present.
   */
  function parseRawCSV(text) {
    if (typeof text !== 'string') {
      return { records: [], errors: [{ row: 1, field: 'csv', message: 'CSV input must be a string.' }] };
    }

    var clean = text.replace(/^\uFEFF/, '');
    if (clean.trim() === '') {
      return { records: [], errors: [] };
    }

    var records = [];
    var errors = [];
    var row = [];
    var field = '';
    var inQuotes = false;
    var fieldStarted = false;
    var rowStartLine = 1;
    var currentLine = 1;

    for (var i = 0; i < clean.length; i++) {
      var ch = clean[i];
      var next = clean[i + 1];

      if (inQuotes) {
        if (ch === '"') {
          if (next === '"') {
            field += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          if (ch === '\r' && next === '\n') {
            field += '\n';
            i++;
            currentLine++;
          } else if (ch === '\n' || ch === '\r') {
            field += '\n';
            currentLine++;
          } else {
            field += ch;
          }
        }
      } else {
        if (!fieldStarted && ch === '"') {
          inQuotes = true;
          fieldStarted = true;
        } else if (ch === ',') {
          row.push(field.trim());
          field = '';
          fieldStarted = false;
        } else if (ch === '\r' && next === '\n') {
          row.push(field.trim());
          if (row.some(function (cell) { return cell !== ''; })) {
            records.push({ line: rowStartLine, cells: row });
          }
          row = [];
          field = '';
          fieldStarted = false;
          i++;
          currentLine++;
          rowStartLine = currentLine;
        } else if (ch === '\n' || ch === '\r') {
          row.push(field.trim());
          if (row.some(function (cell) { return cell !== ''; })) {
            records.push({ line: rowStartLine, cells: row });
          }
          row = [];
          field = '';
          fieldStarted = false;
          currentLine++;
          rowStartLine = currentLine;
        } else {
          if (ch !== ' ' && ch !== '\t') {
            fieldStarted = true;
          }
          field += ch;
        }
      }
    }

    if (inQuotes) {
      errors.push({
        row: rowStartLine,
        field: 'csv',
        message: 'Unclosed quotation mark in CSV row.',
      });
    }

    row.push(field.trim());
    if (row.some(function (cell) { return cell !== ''; })) {
      records.push({ line: rowStartLine, cells: row });
    }

    return { records: records, errors: errors };
  }

  function normaliseHeaderName(header) {
    return String(header || '')
      .trim()
      .toLowerCase()
      .replace(/[£$]/g, '')
      .replace(/\(gbp\)/g, 'gbp')
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  }

  function buildHeaderIndex(headerCells, aliasMap) {
    var index = {};
    for (var i = 0; i < headerCells.length; i++) {
      var norm = normaliseHeaderName(headerCells[i]);
      if (aliasMap[norm] && index[aliasMap[norm]] === undefined) {
        index[aliasMap[norm]] = i;
      }
    }
    return index;
  }

  function parseNonNegativeNumber(raw) {
    var parts = parseDecimalComponents(raw);
    if (!parts || parts.sign < 0) return null;
    var val = Number(parts.intPart + (parts.fracPart ? '.' + parts.fracPart : ''));
    return Number.isFinite(val) && val >= 0 ? val : null;
  }

  var SHIFT_HEADER_ALIASES = {
    staff_id: 'staff_id',
    staff: 'staff_id',
    employee_id: 'staff_id',
    worker_id: 'staff_id',
    id: 'staff_id',
    date: 'date',
    shift_date: 'date',
    start_time: 'start_time',
    start: 'start_time',
    shift_start: 'start_time',
    end_time: 'end_time',
    end: 'end_time',
    shift_end: 'end_time',
    scheduled_hours: 'scheduled_hours',
    sched_hours: 'scheduled_hours',
    planned_hours: 'scheduled_hours',
    rostered_hours: 'scheduled_hours',
    actual_hours: 'actual_hours',
    worked_hours: 'actual_hours',
    hourly_rate_gbp: 'hourly_rate_gbp',
    hourly_rate: 'hourly_rate_gbp',
    rate_gbp: 'hourly_rate_gbp',
    rate: 'hourly_rate_gbp',
    pay_rate: 'hourly_rate_gbp',
    overtime_multiplier: 'overtime_multiplier',
    ot_multiplier: 'overtime_multiplier',
    overtime_mult: 'overtime_multiplier',
    overtime_rate_multiplier: 'overtime_multiplier',
    agency_cover_hours: 'agency_cover_hours',
    agency_hours: 'agency_cover_hours',
    cover_hours: 'agency_cover_hours',
    agency_rate_gbp: 'agency_rate_gbp',
    agency_rate: 'agency_rate_gbp',
    cover_rate_gbp: 'agency_rate_gbp',
  };

  var ABSENCE_HEADER_ALIASES = {
    staff_id: 'staff_id',
    staff: 'staff_id',
    employee_id: 'staff_id',
    worker_id: 'staff_id',
    id: 'staff_id',
    start_date: 'start_date',
    from_date: 'start_date',
    absence_start: 'start_date',
    end_date: 'end_date',
    to_date: 'end_date',
    absence_end: 'end_date',
    working_days_lost: 'working_days_lost',
    days_lost: 'working_days_lost',
    working_days: 'working_days_lost',
    days: 'working_days_lost',
    absence_type: 'absence_type',
    type: 'absence_type',
    reason: 'absence_type',
    category: 'absence_type',
  };

  /**
   * Parse Shift CSV text into validated shift objects and structured errors.
   */
  function parseShiftCSV(text) {
    var parsed = parseRawCSV(text);
    var errors = parsed.errors.slice();
    var rows = [];

    if (parsed.records.length === 0) {
      return { rows: rows, errors: errors };
    }

    var headerRecord = parsed.records[0];
    var idx = buildHeaderIndex(headerRecord.cells, SHIFT_HEADER_ALIASES);
    var requiredCols = [
      'staff_id',
      'date',
      'start_time',
      'end_time',
      'scheduled_hours',
      'actual_hours',
      'hourly_rate_gbp',
    ];

    var missingCols = requiredCols.filter(function (col) {
      return idx[col] === undefined;
    });

    if (missingCols.length > 0) {
      errors.push({
        row: headerRecord.line,
        field: 'header',
        message: 'Missing required shift CSV column(s): ' + missingCols.join(', ') + '.',
      });
      return { rows: rows, errors: errors };
    }

    for (var i = 1; i < parsed.records.length; i++) {
      var rec = parsed.records[i];
      var cells = rec.cells;
      var line = rec.line;
      var rowErrors = [];

      var getVal = function (col) {
        return idx[col] !== undefined && idx[col] < cells.length ? cells[idx[col]] : '';
      };

      var staffId = getVal('staff_id');
      if (!staffId) {
        rowErrors.push({ row: line, field: 'staff_id', message: 'staff_id is required.' });
      }

      var dateRaw = getVal('date');
      var dateParsed = parseCalendarDate(dateRaw);
      if (!dateParsed) {
        rowErrors.push({
          row: line,
          field: 'date',
          message: 'Invalid date "' + dateRaw + '". Use YYYY-MM-DD or DD/MM/YYYY.',
        });
      }

      var startRaw = getVal('start_time');
      var startParsed = parseClockTime(startRaw);
      if (!startParsed) {
        rowErrors.push({
          row: line,
          field: 'start_time',
          message: 'Invalid start_time "' + startRaw + '". Use 24-hour HH:MM.',
        });
      }

      var endRaw = getVal('end_time');
      var endParsed = parseClockTime(endRaw);
      if (!endParsed) {
        rowErrors.push({
          row: line,
          field: 'end_time',
          message: 'Invalid end_time "' + endRaw + '". Use 24-hour HH:MM.',
        });
      }

      var schedRaw = getVal('scheduled_hours');
      var schedHours = parseNonNegativeNumber(schedRaw);
      if (schedHours === null) {
        rowErrors.push({
          row: line,
          field: 'scheduled_hours',
          message: 'Invalid scheduled_hours "' + schedRaw + '". Must be 0 or greater.',
        });
      }

      var actualRaw = getVal('actual_hours');
      var actualHours = parseNonNegativeNumber(actualRaw);
      if (actualHours === null) {
        rowErrors.push({
          row: line,
          field: 'actual_hours',
          message: 'Invalid actual_hours "' + actualRaw + '". Must be 0 or greater.',
        });
      }

      var rateRaw = getVal('hourly_rate_gbp');
      var ratePence = null;
      var rateParts = parseDecimalComponents(rateRaw);
      if (!rateParts || rateParts.sign < 0) {
        rowErrors.push({
          row: line,
          field: 'hourly_rate_gbp',
          message: 'Invalid hourly_rate_gbp "' + rateRaw + '". Must be a non-negative GBP amount.',
        });
      } else {
        ratePence = toPence(rateRaw);
      }

      var otRaw = getVal('overtime_multiplier');
      var otMult = 1.5;
      if (otRaw !== '') {
        otMult = parseNonNegativeNumber(otRaw);
        if (otMult === null) {
          rowErrors.push({
            row: line,
            field: 'overtime_multiplier',
            message: 'Invalid overtime_multiplier "' + otRaw + '". Must be 0 or greater.',
          });
        }
      }

      var agencyHoursRaw = getVal('agency_cover_hours');
      var agencyHours = 0;
      if (agencyHoursRaw !== '') {
        agencyHours = parseNonNegativeNumber(agencyHoursRaw);
        if (agencyHours === null) {
          rowErrors.push({
            row: line,
            field: 'agency_cover_hours',
            message: 'Invalid agency_cover_hours "' + agencyHoursRaw + '". Must be 0 or greater.',
          });
        }
      }

      var agencyRateRaw = getVal('agency_rate_gbp');
      var agencyRatePence = 0;
      if (agencyRateRaw !== '') {
        var agencyRateParts = parseDecimalComponents(agencyRateRaw);
        if (!agencyRateParts || agencyRateParts.sign < 0) {
          rowErrors.push({
            row: line,
            field: 'agency_rate_gbp',
            message: 'Invalid agency_rate_gbp "' + agencyRateRaw + '". Must be a non-negative GBP amount.',
          });
        } else {
          agencyRatePence = toPence(agencyRateRaw);
        }
      }

      if (rowErrors.length > 0) {
        for (var e = 0; e < rowErrors.length; e++) {
          errors.push(rowErrors[e]);
        }
        continue;
      }

      var isOvernight = endParsed.totalMinutes < startParsed.totalMinutes;

      rows.push({
        staff_id: staffId,
        date: dateParsed.iso,
        start_time: startParsed.formatted,
        end_time: endParsed.formatted,
        is_overnight: isOvernight,
        scheduled_hours: schedHours,
        actual_hours: actualHours,
        hourly_rate_gbp: fromPence(ratePence),
        hourly_rate_pence: ratePence,
        overtime_multiplier: otMult,
        agency_cover_hours: agencyHours,
        agency_rate_gbp: fromPence(agencyRatePence),
        agency_rate_pence: agencyRatePence,
      });
    }

    return { rows: rows, errors: errors };
  }

  /**
   * Parse Absence CSV text into validated absence spell objects and structured errors.
   */
  function parseAbsenceCSV(text) {
    var parsed = parseRawCSV(text);
    var errors = parsed.errors.slice();
    var rows = [];

    if (parsed.records.length === 0) {
      return { rows: rows, errors: errors };
    }

    var headerRecord = parsed.records[0];
    var idx = buildHeaderIndex(headerRecord.cells, ABSENCE_HEADER_ALIASES);
    var requiredCols = ['staff_id', 'start_date', 'end_date', 'working_days_lost'];

    var missingCols = requiredCols.filter(function (col) {
      return idx[col] === undefined;
    });

    if (missingCols.length > 0) {
      errors.push({
        row: headerRecord.line,
        field: 'header',
        message: 'Missing required absence CSV column(s): ' + missingCols.join(', ') + '.',
      });
      return { rows: rows, errors: errors };
    }

    for (var i = 1; i < parsed.records.length; i++) {
      var rec = parsed.records[i];
      var cells = rec.cells;
      var line = rec.line;
      var rowErrors = [];

      var getVal = function (col) {
        return idx[col] !== undefined && idx[col] < cells.length ? cells[idx[col]] : '';
      };

      var staffId = getVal('staff_id');
      if (!staffId) {
        rowErrors.push({ row: line, field: 'staff_id', message: 'staff_id is required.' });
      }

      var startRaw = getVal('start_date');
      var startParsed = parseCalendarDate(startRaw);
      if (!startParsed) {
        rowErrors.push({
          row: line,
          field: 'start_date',
          message: 'Invalid start_date "' + startRaw + '". Use YYYY-MM-DD or DD/MM/YYYY.',
        });
      }

      var endRaw = getVal('end_date');
      var endParsed = parseCalendarDate(endRaw);
      if (!endParsed) {
        rowErrors.push({
          row: line,
          field: 'end_date',
          message: 'Invalid end_date "' + endRaw + '". Use YYYY-MM-DD or DD/MM/YYYY.',
        });
      }

      if (startParsed && endParsed && endParsed.utcMs < startParsed.utcMs) {
        rowErrors.push({
          row: line,
          field: 'end_date',
          message: 'end_date (' + endParsed.iso + ') cannot be earlier than start_date (' + startParsed.iso + ').',
        });
      }

      var daysRaw = getVal('working_days_lost');
      var daysLost = parseNonNegativeNumber(daysRaw);
      if (daysLost === null || daysLost <= 0) {
        rowErrors.push({
          row: line,
          field: 'working_days_lost',
          message: 'Invalid working_days_lost "' + daysRaw + '". Must be greater than 0.',
        });
      }

      var absenceType = getVal('absence_type') || 'Unspecified';

      if (rowErrors.length > 0) {
        for (var e = 0; e < rowErrors.length; e++) {
          errors.push(rowErrors[e]);
        }
        continue;
      }

      rows.push({
        staff_id: staffId,
        start_date: startParsed.iso,
        end_date: endParsed.iso,
        working_days_lost: daysLost,
        absence_type: absenceType,
      });
    }

    return { rows: rows, errors: errors };
  }

  /* ------------------------------------------------------------------------
   * Core Operational Analytics Computations
   * ------------------------------------------------------------------------ */

  function normaliseBradfordThresholds(thresholds) {
    var input = thresholds || {};
    var monitor = Number(input.monitor);
    var informal = Number(input.informal);
    var formal = Number(input.formal);

    return {
      monitor: Number.isFinite(monitor) && monitor > 0 ? monitor : DEFAULT_BRADFORD_THRESHOLDS.monitor,
      informal: Number.isFinite(informal) && informal > 0 ? informal : DEFAULT_BRADFORD_THRESHOLDS.informal,
      formal: Number.isFinite(formal) && formal > 0 ? formal : DEFAULT_BRADFORD_THRESHOLDS.formal,
    };
  }

  function classifyBradfordBand(score, t) {
    if (score >= t.formal) return { band: 'Formal review', bandKey: 'formal' };
    if (score >= t.informal) return { band: 'Informal review', bandKey: 'informal' };
    if (score >= t.monitor) return { band: 'Monitor', bandKey: 'monitor' };
    return { band: 'Low', bandKey: 'low' };
  }

  /**
   * Compute Bradford Factor (S * S * D) per staff_id across distinct absence spells.
   * Returns entries sorted descending by score.
   */
  function computeBradford(absences, thresholds) {
    if (!Array.isArray(absences) || absences.length === 0) {
      return [];
    }

    var t = normaliseBradfordThresholds(thresholds);
    var byStaff = Object.create(null);

    for (var i = 0; i < absences.length; i++) {
      var item = absences[i];
      if (!item || !item.staff_id) continue;
      var staffId = String(item.staff_id).trim();
      var days = Number(item.working_days_lost);
      if (!staffId || !Number.isFinite(days) || days <= 0) continue;

      if (!byStaff[staffId]) {
        byStaff[staffId] = {
          staff_id: staffId,
          spells: 0,
          daysScaled: 0,
          typeSet: Object.create(null),
        };
      }

      byStaff[staffId].spells += 1;
      byStaff[staffId].daysScaled += toScaledInt(days, DAYS_SCALE);
      if (item.absence_type) {
        byStaff[staffId].typeSet[String(item.absence_type).trim()] = true;
      }
    }

    var results = [];
    var keys = Object.keys(byStaff);
    for (var k = 0; k < keys.length; k++) {
      var entry = byStaff[keys[k]];
      var daysLost = fromScaledInt(entry.daysScaled, DAYS_SCALE);
      // Exact score using scaled integer days to prevent floating-point drift
      var scoreScaled = entry.spells * entry.spells * entry.daysScaled;
      var score = fromScaledInt(scoreScaled, DAYS_SCALE);
      var classification = classifyBradfordBand(score, t);

      results.push({
        staff_id: entry.staff_id,
        spells: entry.spells,
        daysLost: daysLost,
        score: score,
        band: classification.band,
        bandKey: classification.bandKey,
        absenceTypes: Object.keys(entry.typeSet).sort(),
      });
    }

    results.sort(function (a, b) {
      if (b.score !== a.score) return b.score - a.score;
      if (b.daysLost !== a.daysLost) return b.daysLost - a.daysLost;
      if (b.spells !== a.spells) return b.spells - a.spells;
      return a.staff_id.localeCompare(b.staff_id);
    });

    return results;
  }

  /**
   * Compute turnaround gaps between consecutive shifts per staff_id.
   * Handles overnight shifts where end_time <= start_time by adding 1 calendar day.
   * Flags every turnaround strictly below minRestHours (default 11h UK standard).
   */
  function computeRestGaps(shifts, minRestHours) {
    if (!Array.isArray(shifts) || shifts.length === 0) {
      return [];
    }

    var thresholdHours =
      minRestHours !== undefined && Number.isFinite(Number(minRestHours)) && Number(minRestHours) >= 0
        ? Number(minRestHours)
        : DEFAULT_MIN_REST_HOURS;
    var thresholdMinutes = Math.round(thresholdHours * 60);

    var grouped = Object.create(null);

    for (var i = 0; i < shifts.length; i++) {
      var s = shifts[i];
      if (!s || !s.staff_id || !s.date || !s.start_time || !s.end_time) continue;

      // Skip unworked shifts when actual_hours is explicitly recorded as 0
      if (s.actual_hours !== undefined && s.actual_hours !== null && Number(s.actual_hours) <= 0) {
        continue;
      }

      var d = parseCalendarDate(String(s.date));
      var st = parseClockTime(String(s.start_time));
      var et = parseClockTime(String(s.end_time));
      if (!d || !st || !et) continue;

      var startMs = Date.UTC(d.year, d.month - 1, d.day, st.hours, st.minutes, st.seconds);
      var endMs = Date.UTC(d.year, d.month - 1, d.day, et.hours, et.minutes, et.seconds);
      if (endMs <= startMs) {
        endMs += MS_PER_DAY;
      }

      var staffId = String(s.staff_id).trim();
      if (!grouped[staffId]) {
        grouped[staffId] = [];
      }
      grouped[staffId].push({
        staff_id: staffId,
        date: d.iso,
        startMs: startMs,
        endMs: endMs,
      });
    }

    var flags = [];
    var staffIds = Object.keys(grouped);

    for (var k = 0; k < staffIds.length; k++) {
      var list = grouped[staffIds[k]];
      list.sort(function (a, b) {
        if (a.startMs !== b.startMs) return a.startMs - b.startMs;
        return a.endMs - b.endMs;
      });

      for (var j = 1; j < list.length; j++) {
        var prev = list[j - 1];
        var next = list[j];
        var gapMinutes = Math.round((next.startMs - prev.endMs) / MS_PER_MINUTE);

        if (gapMinutes < thresholdMinutes) {
          var gapHours = Math.round((gapMinutes / 60) * 100) / 100;
          var shortfallMinutes = thresholdMinutes - gapMinutes;
          var shortfallHours = Math.round((shortfallMinutes / 60) * 100) / 100;

          flags.push({
            staff_id: prev.staff_id,
            previousShiftDate: prev.date,
            previousShiftEnd: formatUtcDateTime(prev.endMs),
            nextShiftDate: next.date,
            nextShiftStart: formatUtcDateTime(next.startMs),
            gapHours: gapHours,
            gapMinutes: gapMinutes,
            shortfallHours: shortfallHours,
            minRestHours: thresholdHours,
            isOverlap: gapMinutes < 0,
          });
        }
      }
    }

    flags.sort(function (a, b) {
      if (a.gapMinutes !== b.gapMinutes) return a.gapMinutes - b.gapMinutes;
      if (a.staff_id !== b.staff_id) return a.staff_id.localeCompare(b.staff_id);
      return a.nextShiftStart.localeCompare(b.nextShiftStart);
    });

    return flags;
  }

  /**
   * Compute exact integer-pence labour cost totals and hours across shifts.
   * Hours above scheduled_hours are paid at hourly_rate * overtime_multiplier.
   */
  function computeLabourCosts(shifts) {
    var scheduledCostPence = 0;
    var regularActualCostPence = 0;
    var overtimeCostPence = 0;
    var agencyCostPence = 0;

    var scheduledHoursScaled = 0;
    var actualHoursScaled = 0;
    var regularActualHoursScaled = 0;
    var overtimeHoursScaled = 0;
    var agencyHoursScaled = 0;

    if (Array.isArray(shifts)) {
      for (var i = 0; i < shifts.length; i++) {
        var s = shifts[i];
        if (!s) continue;

        var schedH = toScaledInt(s.scheduled_hours || 0, HOURS_SCALE);
        var actualH = toScaledInt(s.actual_hours || 0, HOURS_SCALE);
        var agencyH = toScaledInt(s.agency_cover_hours || 0, HOURS_SCALE);

        var regularH = Math.min(actualH, schedH);
        var overtimeH = Math.max(0, actualH - schedH);

        var hourlyRatePence = Number.isInteger(s.hourly_rate_pence)
          ? s.hourly_rate_pence
          : toPence(s.hourly_rate_gbp !== undefined ? s.hourly_rate_gbp : 0);

        var agencyRatePence = Number.isInteger(s.agency_rate_pence)
          ? s.agency_rate_pence
          : toPence(s.agency_rate_gbp !== undefined ? s.agency_rate_gbp : 0);

        var otMult =
          s.overtime_multiplier !== undefined && s.overtime_multiplier !== null && s.overtime_multiplier !== ''
            ? s.overtime_multiplier
            : 1.5;

        var schedHoursVal = fromScaledInt(schedH, HOURS_SCALE);
        var regularHoursVal = fromScaledInt(regularH, HOURS_SCALE);
        var overtimeHoursVal = fromScaledInt(overtimeH, HOURS_SCALE);
        var agencyHoursVal = fromScaledInt(agencyH, HOURS_SCALE);

        scheduledCostPence += multiplyPence(hourlyRatePence, schedHoursVal, 1);
        regularActualCostPence += multiplyPence(hourlyRatePence, regularHoursVal, 1);
        overtimeCostPence += multiplyPence(hourlyRatePence, overtimeHoursVal, otMult);
        agencyCostPence += multiplyPence(agencyRatePence, agencyHoursVal, 1);

        scheduledHoursScaled += schedH;
        actualHoursScaled += actualH;
        regularActualHoursScaled += regularH;
        overtimeHoursScaled += overtimeH;
        agencyHoursScaled += agencyH;
      }
    }

    var totalActualCostPence = regularActualCostPence + overtimeCostPence + agencyCostPence;
    var variancePence = totalActualCostPence - scheduledCostPence;
    var variancePct = scheduledCostPence > 0 ? (variancePence / scheduledCostPence) * 100 : 0;

    return {
      scheduledCostPence: scheduledCostPence,
      regularActualCostPence: regularActualCostPence,
      overtimeCostPence: overtimeCostPence,
      agencyCostPence: agencyCostPence,
      totalActualCostPence: totalActualCostPence,
      variancePence: variancePence,
      variancePct: variancePct,
      scheduledHours: fromScaledInt(scheduledHoursScaled, HOURS_SCALE),
      actualHours: fromScaledInt(actualHoursScaled, HOURS_SCALE),
      regularActualHours: fromScaledInt(regularActualHoursScaled, HOURS_SCALE),
      overtimeHours: fromScaledInt(overtimeHoursScaled, HOURS_SCALE),
      agencyHours: fromScaledInt(agencyHoursScaled, HOURS_SCALE),
    };
  }

  /**
   * Combined workforce operational analysis.
   */
  function analyseWorkforce(params) {
    var input = params || {};
    var shifts = Array.isArray(input.shifts) ? input.shifts : [];
    var absences = Array.isArray(input.absences) ? input.absences : [];

    var minRestHours =
      input.minRestHours !== undefined && Number.isFinite(Number(input.minRestHours)) && Number(input.minRestHours) >= 0
        ? Number(input.minRestHours)
        : DEFAULT_MIN_REST_HOURS;

    var thresholds = normaliseBradfordThresholds(input.bradfordThresholds);

    var staffSet = Object.create(null);
    var shiftDateSet = Object.create(null);

    for (var i = 0; i < shifts.length; i++) {
      if (shifts[i] && shifts[i].staff_id) {
        staffSet[String(shifts[i].staff_id).trim()] = true;
      }
      if (shifts[i] && shifts[i].date) {
        shiftDateSet[String(shifts[i].date).trim()] = true;
      }
    }
    for (var j = 0; j < absences.length; j++) {
      if (absences[j] && absences[j].staff_id) {
        staffSet[String(absences[j].staff_id).trim()] = true;
      }
    }

    var detectedHeadcount = Object.keys(staffSet).length;
    var explicitHeadcount = Number(input.headcount);
    var effectiveHeadcount =
      Number.isFinite(explicitHeadcount) && explicitHeadcount > 0 ? explicitHeadcount : detectedHeadcount;

    var detectedDates = Object.keys(shiftDateSet).length;
    var explicitPeriodDays = Number(input.periodWorkingDays);
    var effectivePeriodWorkingDays =
      Number.isFinite(explicitPeriodDays) && explicitPeriodDays > 0 ? explicitPeriodDays : detectedDates;

    var bradfordRecords = computeBradford(absences, thresholds);
    var countsByBand = { low: 0, monitor: 0, informal: 0, formal: 0 };
    var totalDaysScaled = 0;
    var totalSpells = 0;

    for (var b = 0; b < bradfordRecords.length; b++) {
      countsByBand[bradfordRecords[b].bandKey] += 1;
      totalDaysScaled += toScaledInt(bradfordRecords[b].daysLost, DAYS_SCALE);
      totalSpells += bradfordRecords[b].spells;
    }

    var totalDaysLost = fromScaledInt(totalDaysScaled, DAYS_SCALE);
    var denominator = effectiveHeadcount * effectivePeriodWorkingDays;
    var absenceRatePct = denominator > 0 ? (totalDaysLost / denominator) * 100 : 0;

    var restFlags = computeRestGaps(shifts, minRestHours);
    var labourCosts = computeLabourCosts(shifts);

    var bradfordSummary = {
      records: bradfordRecords,
      thresholds: thresholds,
      totalSpells: totalSpells,
      totalDaysLost: totalDaysLost,
      staffWithAbsence: bradfordRecords.length,
      countsByBand: countsByBand,
      highestScore: bradfordRecords.length > 0 ? bradfordRecords[0].score : 0,
      note: 'Illustrative configurable thresholds for operational guidance only.',
    };

    var result = {
      meta: {
        effectiveHeadcount: effectiveHeadcount,
        detectedHeadcount: detectedHeadcount,
        periodWorkingDays: effectivePeriodWorkingDays,
        minRestHours: minRestHours,
        totalShiftRows: shifts.length,
        totalAbsenceSpells: absences.length,
        isSynthetic: Boolean(input.isSynthetic),
      },
      absenceRatePct: absenceRatePct,
      totalDaysLost: totalDaysLost,
      bradfordSummary: bradfordSummary,
      restFlags: restFlags,
      labourCosts: labourCosts,
    };

    Object.defineProperties(result, {
      toReportCSV: {
        value: function () {
          return toReportCSV(result);
        },
        enumerable: false,
      },
      toReportJSON: {
        value: function () {
          return toReportJSON(result);
        },
        enumerable: false,
      },
    });

    return result;
  }

  /* ------------------------------------------------------------------------
   * Synthetic Random Data Generator (Anonymous, In-Browser Demo Only)
   * ------------------------------------------------------------------------ */

  function randomInt(min, max) {
    return Math.floor(Math.random() * (max - min + 1)) + min;
  }

  function pickRandom(list) {
    return list[randomInt(0, list.length - 1)];
  }

  function formatDecimalGBP(pence) {
    var intPence = Math.round(pence);
    var sign = intPence < 0 ? '-' : '';
    var abs = Math.abs(intPence);
    return sign + Math.floor(abs / 100) + '.' + String(abs % 100).padStart(2, '0');
  }

  function shiftsToCSV(shifts) {
    var header =
      'staff_id,date,start_time,end_time,scheduled_hours,actual_hours,hourly_rate_gbp,overtime_multiplier,agency_cover_hours,agency_rate_gbp';
    var lines = [header];
    for (var i = 0; i < shifts.length; i++) {
      var s = shifts[i];
      var ratePence = Number.isInteger(s.hourly_rate_pence) ? s.hourly_rate_pence : toPence(s.hourly_rate_gbp);
      var agencyPence = Number.isInteger(s.agency_rate_pence) ? s.agency_rate_pence : toPence(s.agency_rate_gbp || 0);
      lines.push(
        [
          csvCell(s.staff_id),
          csvCell(s.date),
          csvCell(s.start_time),
          csvCell(s.end_time),
          s.scheduled_hours,
          s.actual_hours,
          formatDecimalGBP(ratePence),
          s.overtime_multiplier,
          s.agency_cover_hours,
          formatDecimalGBP(agencyPence),
        ].join(',')
      );
    }
    return lines.join('\n');
  }

  function absencesToCSV(absences) {
    var header = 'staff_id,start_date,end_date,working_days_lost,absence_type';
    var lines = [header];
    for (var i = 0; i < absences.length; i++) {
      var a = absences[i];
      lines.push(
        [
          csvCell(a.staff_id),
          csvCell(a.start_date),
          csvCell(a.end_date),
          a.working_days_lost,
          csvCell(a.absence_type),
        ].join(',')
      );
    }
    return lines.join('\n');
  }

  /**
   * Generate completely random synthetic shift and absence data using generic STAFF-XX IDs.
   * Explicitly returns { shifts, absences, isSynthetic: true } for demonstration only.
   */
  function generateRandomSyntheticData(staffCount, days) {
    var count = Number.isInteger(staffCount) && staffCount > 0 ? staffCount : 10;
    var spanDays = Number.isInteger(days) && days > 0 ? days : 14;
    var padWidth = count >= 100 ? 3 : 2;

    var staffIds = [];
    var staffRates = Object.create(null);
    for (var s = 1; s <= count; s++) {
      var id = 'STAFF-' + String(s).padStart(padWidth, '0');
      staffIds.push(id);
      // Random base hourly rate in 25p increments between £12.25 and £17.50
      staffRates[id] = randomInt(49, 70) * 25;
    }

    var now = new Date();
    var endUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - MS_PER_DAY;
    var startUtc = endUtc - (spanDays - 1) * MS_PER_DAY;

    var shiftTemplates = [
      { start: '06:00', end: '14:00', hours: 8, isOvernight: false },
      { start: '08:30', end: '16:30', hours: 8, isOvernight: false },
      { start: '10:00', end: '18:30', hours: 8.5, isOvernight: false },
      { start: '14:00', end: '22:00', hours: 8, isOvernight: false },
      { start: '22:00', end: '06:00', hours: 8, isOvernight: true },
    ];

    var overtimeChoices = [0.5, 1, 1.5, 2];
    var multiplierChoices = [1.25, 1.5];
    var shifts = [];

    // Pick up to 2 distinct random staff IDs for realistic short turnarounds in demo runs
    var shortTurnStaff = Object.create(null);
    if (count >= 2 && spanDays >= 3) {
      var firstIdx = randomInt(0, count - 1);
      var secondIdx = (firstIdx + randomInt(1, count - 1)) % count;
      shortTurnStaff[staffIds[firstIdx]] = randomInt(1, spanDays - 2);
      shortTurnStaff[staffIds[secondIdx]] = randomInt(1, spanDays - 2);
    }

    for (var i = 0; i < staffIds.length; i++) {
      var staffId = staffIds[i];
      var ratePence = staffRates[staffId];
      var forcedGapDay = shortTurnStaff[staffId];

      for (var d = 0; d < spanDays; d++) {
        var dateStr = formatUtcDate(startUtc + d * MS_PER_DAY);

        // Enforce a realistic random short turnaround on the chosen demo pair
        if (forcedGapDay !== undefined && d === forcedGapDay) {
          var lateOrNight = Math.random() < 0.5 ? shiftTemplates[3] : shiftTemplates[4];
          shifts.push({
            staff_id: staffId,
            date: dateStr,
            start_time: lateOrNight.start,
            end_time: lateOrNight.end,
            is_overnight: lateOrNight.isOvernight,
            scheduled_hours: lateOrNight.hours,
            actual_hours: lateOrNight.hours,
            hourly_rate_gbp: fromPence(ratePence),
            hourly_rate_pence: ratePence,
            overtime_multiplier: 1.5,
            agency_cover_hours: 0,
            agency_rate_gbp: 0,
            agency_rate_pence: 0,
          });
          continue;
        }

        if (forcedGapDay !== undefined && d === forcedGapDay + 1) {
          // Pair with a quick turnaround shift (either 06:00 after 22:00 or 15:00 after 06:00)
          var prevShift = shifts[shifts.length - 1];
          var quickNext =
            prevShift && prevShift.is_overnight
              ? { start: '15:00', end: '23:00', hours: 8, isOvernight: false }
              : { start: '06:00', end: '14:00', hours: 8, isOvernight: false };
          shifts.push({
            staff_id: staffId,
            date: dateStr,
            start_time: quickNext.start,
            end_time: quickNext.end,
            is_overnight: quickNext.isOvernight,
            scheduled_hours: quickNext.hours,
            actual_hours: quickNext.hours,
            hourly_rate_gbp: fromPence(ratePence),
            hourly_rate_pence: ratePence,
            overtime_multiplier: 1.5,
            agency_cover_hours: 0,
            agency_rate_gbp: 0,
            agency_rate_pence: 0,
          });
          continue;
        }

        // Roughly 65% probability of a scheduled shift on any given calendar day (~4-5 per week)
        if (Math.random() > 0.65) continue;

        var tmpl = shiftTemplates[randomInt(0, 3)];
        var schedHours = tmpl.hours;
        var actualHours = schedHours;
        var otMult = pickRandom(multiplierChoices);
        var agencyHours = 0;
        var agencyRatePence = 0;

        var roll = Math.random();
        if (roll < 0.2) {
          // Overtime worked
          actualHours = schedHours + pickRandom(overtimeChoices);
        } else if (roll < 0.3) {
          // Partial shift covered by agency staff
          var shortfall = pickRandom([2, 4, schedHours]);
          actualHours = Math.max(0, schedHours - shortfall);
          agencyHours = shortfall;
          agencyRatePence = randomInt(76, 98) * 25; // £19.00 to £24.50
        }

        shifts.push({
          staff_id: staffId,
          date: dateStr,
          start_time: tmpl.start,
          end_time: tmpl.end,
          is_overnight: tmpl.isOvernight,
          scheduled_hours: schedHours,
          actual_hours: actualHours,
          hourly_rate_gbp: fromPence(ratePence),
          hourly_rate_pence: ratePence,
          overtime_multiplier: otMult,
          agency_cover_hours: agencyHours,
          agency_rate_gbp: fromPence(agencyRatePence),
          agency_rate_pence: agencyRatePence,
        });
      }
    }

    // Generate random synthetic absence spells across a rolling 12-month window
    var absenceTypes = [
      'Short-term illness',
      'Seasonal virus',
      'Musculoskeletal',
      'Medical appointment',
      'Domestic emergency',
    ];

    var absences = [];
    // Shuffle copy of staff IDs so Bradford bands vary randomly every run
    var shuffled = staffIds.slice();
    for (var m = shuffled.length - 1; m > 0; m--) {
      var swapIdx = randomInt(0, m);
      var tmp = shuffled[m];
      shuffled[m] = shuffled[swapIdx];
      shuffled[swapIdx] = tmp;
    }

    var activeAbsenceStaff = Math.max(1, Math.min(shuffled.length, Math.ceil(count * 0.65)));
    for (var a = 0; a < activeAbsenceStaff; a++) {
      var absentStaff = shuffled[a];
      // Give varied spell counts so multiple Bradford bands are represented randomly
      var spellCount;
      if (a === 0) {
        spellCount = randomInt(4, 6);
      } else if (a === 1) {
        spellCount = randomInt(3, 5);
      } else if (a === 2) {
        spellCount = randomInt(2, 4);
      } else {
        spellCount = randomInt(1, 3);
      }

      var cursorDayOffset = randomInt(10, 35);
      for (var sp = 0; sp < spellCount; sp++) {
        var daysLost = sp === 0 && a === 0 ? randomInt(2, 4) : randomInt(1, 3);
        var spellStartMs = endUtc - (cursorDayOffset + daysLost) * MS_PER_DAY;
        var spellEndMs = spellStartMs + (daysLost - 1) * MS_PER_DAY;
        cursorDayOffset += daysLost + randomInt(14, 42);

        absences.push({
          staff_id: absentStaff,
          start_date: formatUtcDate(spellStartMs),
          end_date: formatUtcDate(spellEndMs),
          working_days_lost: daysLost,
          absence_type: pickRandom(absenceTypes),
        });
      }
    }

    absences.sort(function (x, y) {
      return x.start_date.localeCompare(y.start_date);
    });

    // Standard UK rolling 52-week working days (matches rolling 12-month Bradford absence window)
    var periodWorkingDays = 252;

    return {
      shifts: shifts,
      absences: absences,
      shiftCSV: shiftsToCSV(shifts),
      absenceCSV: absencesToCSV(absences),
      headcount: count,
      periodWorkingDays: periodWorkingDays,
      isSynthetic: true,
      disclaimer:
        'Random synthetic shift and absence data generated in your browser for demonstration only (not real workplace records).',
    };
  }

  /* ------------------------------------------------------------------------
   * Exporters: Summary CSV & JSON Report
   * ------------------------------------------------------------------------ */

  function csvCell(value, neutraliseFormula) {
    var str = value === null || value === undefined ? '' : String(value);
    if (neutraliseFormula && /^[=+\-@\t\r]/.test(str)) {
      str = "'" + str;
    }
    if (/[",\r\n]/.test(str)) {
      return '"' + str.replace(/"/g, '""') + '"';
    }
    return str;
  }

  /**
   * Export structured summary CSV report from an analyseWorkforce() result.
   */
  function toReportCSV(analysis) {
    if (!analysis) return '';
    var lc = analysis.labourCosts || {};
    var bs = analysis.bradfordSummary || { records: [], thresholds: DEFAULT_BRADFORD_THRESHOLDS };
    var rf = Array.isArray(analysis.restFlags) ? analysis.restFlags : [];
    var meta = analysis.meta || {};

    var lines = [];
    lines.push('Section,Metric,Value');
    if (meta.isSynthetic) {
      lines.push('Notice,Data Source,"Random synthetic demonstration data (not real workplace records)"');
    }
    lines.push('Summary,Effective Headcount,' + (meta.effectiveHeadcount || 0));
    lines.push('Summary,Period Working Days,' + (meta.periodWorkingDays || 0));
    lines.push('Summary,Absence Rate (%),' + Number(analysis.absenceRatePct || 0).toFixed(2));
    lines.push('Summary,Total Working Days Lost,' + Number(analysis.totalDaysLost || 0));
    lines.push('Summary,Rest-Gap Flags (< ' + (meta.minRestHours || DEFAULT_MIN_REST_HOURS) + 'h),' + rf.length);
    lines.push('Labour Costs,Scheduled Hours,' + Number(lc.scheduledHours || 0));
    lines.push('Labour Costs,Actual Hours,' + Number(lc.actualHours || 0));
    lines.push('Labour Costs,Overtime Hours,' + Number(lc.overtimeHours || 0));
    lines.push('Labour Costs,Agency Cover Hours,' + Number(lc.agencyHours || 0));
    lines.push('Labour Costs,Scheduled Cost (GBP),' + csvCell(formatGBP(lc.scheduledCostPence || 0)));
    lines.push('Labour Costs,Regular Actual Cost (GBP),' + csvCell(formatGBP(lc.regularActualCostPence || 0)));
    lines.push('Labour Costs,Overtime Cost (GBP),' + csvCell(formatGBP(lc.overtimeCostPence || 0)));
    lines.push('Labour Costs,Agency Cover Cost (GBP),' + csvCell(formatGBP(lc.agencyCostPence || 0)));
    lines.push('Labour Costs,Total Actual Cost (GBP),' + csvCell(formatGBP(lc.totalActualCostPence || 0)));
    lines.push('Labour Costs,Cost Variance vs Scheduled (GBP),' + csvCell(formatGBP(lc.variancePence || 0, { showSign: true })));

    lines.push('');
    lines.push('Bradford Factor Breakdown');
    lines.push('staff_id,spells,working_days_lost,bradford_score,band,absence_types');
    for (var i = 0; i < bs.records.length; i++) {
      var r = bs.records[i];
      lines.push(
        [
          csvCell(r.staff_id, true),
          r.spells,
          r.daysLost,
          r.score,
          csvCell(r.band, true),
          csvCell((r.absenceTypes || []).join('; '), true),
        ].join(',')
      );
    }

    lines.push('');
    lines.push('Daily Rest-Gap Flags');
    lines.push('staff_id,previous_shift_end,next_shift_start,rest_gap_hours,shortfall_hours');
    for (var j = 0; j < rf.length; j++) {
      var f = rf[j];
      lines.push(
        [
          csvCell(f.staff_id, true),
          csvCell(f.previousShiftEnd),
          csvCell(f.nextShiftStart),
          f.gapHours,
          f.shortfallHours,
        ].join(',')
      );
    }

    return lines.join('\n');
  }

  /**
   * Export pretty-printed JSON report from an analyseWorkforce() result.
   */
  function toReportJSON(analysis) {
    if (!analysis) return '{}';
    var lc = analysis.labourCosts || {};
    var payload = {
      generatedLocallyAt: new Date().toISOString(),
      isSynthetic: Boolean(analysis.meta && analysis.meta.isSynthetic),
      meta: analysis.meta,
      absenceRatePct: Number(Number(analysis.absenceRatePct || 0).toFixed(2)),
      totalDaysLost: analysis.totalDaysLost,
      labourCosts: {
        scheduledCostPence: lc.scheduledCostPence || 0,
        scheduledCostGBP: formatGBP(lc.scheduledCostPence || 0),
        regularActualCostPence: lc.regularActualCostPence || 0,
        regularActualCostGBP: formatGBP(lc.regularActualCostPence || 0),
        overtimeCostPence: lc.overtimeCostPence || 0,
        overtimeCostGBP: formatGBP(lc.overtimeCostPence || 0),
        agencyCostPence: lc.agencyCostPence || 0,
        agencyCostGBP: formatGBP(lc.agencyCostPence || 0),
        totalActualCostPence: lc.totalActualCostPence || 0,
        totalActualCostGBP: formatGBP(lc.totalActualCostPence || 0),
        variancePence: lc.variancePence || 0,
        varianceGBP: formatGBP(lc.variancePence || 0, { showSign: true }),
        scheduledHours: lc.scheduledHours || 0,
        actualHours: lc.actualHours || 0,
        overtimeHours: lc.overtimeHours || 0,
        agencyHours: lc.agencyHours || 0,
      },
      bradfordSummary: analysis.bradfordSummary,
      restFlags: analysis.restFlags,
    };
    return JSON.stringify(payload, null, 2);
  }

  var api = {
    DEFAULT_BRADFORD_THRESHOLDS: DEFAULT_BRADFORD_THRESHOLDS,
    DEFAULT_MIN_REST_HOURS: DEFAULT_MIN_REST_HOURS,
    toPence: toPence,
    fromPence: fromPence,
    formatGBP: formatGBP,
    parseShiftCSV: parseShiftCSV,
    parseAbsenceCSV: parseAbsenceCSV,
    generateRandomSyntheticData: generateRandomSyntheticData,
    computeBradford: computeBradford,
    computeRestGaps: computeRestGaps,
    computeLabourCosts: computeLabourCosts,
    analyseWorkforce: analyseWorkforce,
    toReportCSV: toReportCSV,
    toReportJSON: toReportJSON,
    shiftsToCSV: shiftsToCSV,
    absencesToCSV: absencesToCSV,
  };

  if (typeof module === 'object' && module && module.exports) {
    module.exports = {
      DEFAULT_BRADFORD_THRESHOLDS: DEFAULT_BRADFORD_THRESHOLDS,
      DEFAULT_MIN_REST_HOURS: DEFAULT_MIN_REST_HOURS,
      toPence: toPence,
      fromPence: fromPence,
      formatGBP: formatGBP,
      parseShiftCSV: parseShiftCSV,
      parseAbsenceCSV: parseAbsenceCSV,
      generateRandomSyntheticData: generateRandomSyntheticData,
      computeBradford: computeBradford,
      computeRestGaps: computeRestGaps,
      computeLabourCosts: computeLabourCosts,
      analyseWorkforce: analyseWorkforce,
      toReportCSV: toReportCSV,
      toReportJSON: toReportJSON,
      shiftsToCSV: shiftsToCSV,
      absencesToCSV: absencesToCSV,
    };
  }

  if (typeof window !== 'undefined') {
    window.ShiftAbsenceEngine = api;
  } else if (typeof root !== 'undefined' && root) {
    root.ShiftAbsenceEngine = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this);
