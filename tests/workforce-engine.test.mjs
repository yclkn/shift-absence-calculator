import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

import defaultEngine, {
  toPence,
  fromPence,
  formatGBP,
  parseShiftCSV,
  parseAbsenceCSV,
  generateRandomSyntheticData,
  computeBradford,
  computeRestGaps,
  computeLabourCosts,
  analyseWorkforce,
  toReportCSV,
  toReportJSON,
} from '../workforce-engine.js';

const require = createRequire(import.meta.url);

test('Module exports work across ESM named, ESM default, CJS require, and global', () => {
  const cjsEngine = require('../workforce-engine.js');
  assert.equal(typeof toPence, 'function');
  assert.equal(typeof defaultEngine.analyseWorkforce, 'function');
  assert.equal(typeof cjsEngine.computeBradford, 'function');
  assert.equal(typeof globalThis.ShiftAbsenceEngine.computeLabourCosts, 'function');
});

test('Exact integer-pence helpers avoid floating-point drift', () => {
  assert.equal(toPence(0.1) + toPence(0.2), 30);
  assert.equal(toPence(19.99), 1999);
  assert.equal(toPence(1.005), 101);
  assert.equal(toPence(-1.005), -101);
  assert.equal(toPence('£14.50'), 1450);
  assert.equal(toPence('1,234.56'), 123456);
  assert.equal(toPence(0), 0);

  assert.equal(fromPence(1999), 19.99);
  assert.equal(fromPence(-5), -0.05);
  assert.equal(fromPence(0), 0);

  assert.equal(formatGBP(0), '£0.00');
  assert.equal(formatGBP(123456), '£1,234.56');
  assert.equal(formatGBP(-45050), '-£450.50');
  assert.equal(formatGBP(45050, { showSign: true }), '+£450.50');
  assert.equal(formatGBP(0, { showSign: true }), '£0.00');
});

test('Bradford Factor calculates S * S * D accurately and sorts descending', () => {
  const absences = [
    // STAFF-01: S=3, D=6 -> 3 * 3 * 6 = 54 (Monitor)
    { staff_id: 'STAFF-01', start_date: '2026-01-05', end_date: '2026-01-06', working_days_lost: 2, absence_type: 'Short-term illness' },
    { staff_id: 'STAFF-01', start_date: '2026-02-02', end_date: '2026-02-03', working_days_lost: 2, absence_type: 'Seasonal virus' },
    { staff_id: 'STAFF-01', start_date: '2026-03-09', end_date: '2026-03-10', working_days_lost: 2, absence_type: 'Short-term illness' },
    // STAFF-02: S=1, D=6 -> 1 * 1 * 6 = 6 (Low)
    { staff_id: 'STAFF-02', start_date: '2026-01-12', end_date: '2026-01-19', working_days_lost: 6, absence_type: 'Musculoskeletal' },
    // STAFF-03: S=5, D=10 -> 5 * 5 * 10 = 250 (Informal review)
    { staff_id: 'STAFF-03', start_date: '2026-01-02', end_date: '2026-01-03', working_days_lost: 2, absence_type: 'Short-term illness' },
    { staff_id: 'STAFF-03', start_date: '2026-01-20', end_date: '2026-01-21', working_days_lost: 2, absence_type: 'Short-term illness' },
    { staff_id: 'STAFF-03', start_date: '2026-02-10', end_date: '2026-02-11', working_days_lost: 2, absence_type: 'Seasonal virus' },
    { staff_id: 'STAFF-03', start_date: '2026-02-24', end_date: '2026-02-25', working_days_lost: 2, absence_type: 'Short-term illness' },
    { staff_id: 'STAFF-03', start_date: '2026-03-16', end_date: '2026-03-17', working_days_lost: 2, absence_type: 'Short-term illness' },
  ];

  const scores = computeBradford(absences);
  assert.equal(scores.length, 3);

  assert.equal(scores[0].staff_id, 'STAFF-03');
  assert.equal(scores[0].spells, 5);
  assert.equal(scores[0].daysLost, 10);
  assert.equal(scores[0].score, 250);
  assert.equal(scores[0].band, 'Informal review');

  assert.equal(scores[1].staff_id, 'STAFF-01');
  assert.equal(scores[1].spells, 3);
  assert.equal(scores[1].daysLost, 6);
  assert.equal(scores[1].score, 54);
  assert.equal(scores[1].band, 'Monitor');

  assert.equal(scores[2].staff_id, 'STAFF-02');
  assert.equal(scores[2].spells, 1);
  assert.equal(scores[2].daysLost, 6);
  assert.equal(scores[2].score, 6);
  assert.equal(scores[2].band, 'Low');
});

test('Bradford Factor respects configurable custom thresholds', () => {
  const absences = [
    { staff_id: 'STAFF-04', start_date: '2026-01-05', end_date: '2026-01-06', working_days_lost: 2, absence_type: 'Short-term illness' },
    { staff_id: 'STAFF-04', start_date: '2026-02-05', end_date: '2026-02-06', working_days_lost: 2, absence_type: 'Short-term illness' },
    { staff_id: 'STAFF-04', start_date: '2026-03-05', end_date: '2026-03-06', working_days_lost: 2, absence_type: 'Short-term illness' },
  ];
  // Score = 3 * 3 * 6 = 54
  const strictBands = computeBradford(absences, { monitor: 15, informal: 40, formal: 50 });
  assert.equal(strictBands[0].score, 54);
  assert.equal(strictBands[0].band, 'Formal review');

  const relaxedBands = computeBradford(absences, { monitor: 100, informal: 200, formal: 500 });
  assert.equal(relaxedBands[0].band, 'Low');
});

test('Absence rate percentage computes (12 / (20 * 22)) * 100 with safe zero handling', () => {
  const absences = [
    { staff_id: 'STAFF-01', start_date: '2026-03-02', end_date: '2026-03-06', working_days_lost: 5, absence_type: 'Short-term illness' },
    { staff_id: 'STAFF-02', start_date: '2026-03-09', end_date: '2026-03-11', working_days_lost: 3, absence_type: 'Seasonal virus' },
    { staff_id: 'STAFF-03', start_date: '2026-03-16', end_date: '2026-03-19', working_days_lost: 4, absence_type: 'Musculoskeletal' },
  ];

  const report = analyseWorkforce({
    shifts: [],
    absences,
    headcount: 20,
    periodWorkingDays: 22,
  });

  const expected = (12 / (20 * 22)) * 100;
  assert.equal(report.totalDaysLost, 12);
  assert.ok(Math.abs(report.absenceRatePct - expected) < 1e-12);
  assert.equal(report.absenceRatePct.toFixed(2), '2.73');

  // Zero denominator returns 0 rather than NaN or Infinity
  const zeroPeriod = analyseWorkforce({ shifts: [], absences, headcount: 20, periodWorkingDays: 0 });
  assert.equal(zeroPeriod.absenceRatePct, 0);
});

test('Labour costs compute exact integer-pence totals, overtime, agency cover, and variance', () => {
  const shifts = [
    // Row 1: 8h scheduled, 10h actual (2h OT @ 1.5x) at £13.45/h, no agency
    // Scheduled: 8 * 1345 = 10760p
    // Regular: 8 * 1345 = 10760p
    // OT: 2 * 1345 * 1.5 = 4035p
    {
      staff_id: 'STAFF-01',
      date: '2026-03-02',
      start_time: '06:00',
      end_time: '16:00',
      scheduled_hours: 8,
      actual_hours: 10,
      hourly_rate_gbp: 13.45,
      overtime_multiplier: 1.5,
      agency_cover_hours: 0,
      agency_rate_gbp: 0,
    },
    // Row 2: 7.5h scheduled, 3.5h actual, 4h agency cover at £19.99/h, base rate £12.60/h
    // Scheduled: 7.5 * 1260 = 9450p
    // Regular: 3.5 * 1260 = 4410p
    // OT: 0p
    // Agency: 4 * 1999 = 7996p
    {
      staff_id: 'STAFF-02',
      date: '2026-03-02',
      start_time: '09:00',
      end_time: '16:30',
      scheduled_hours: 7.5,
      actual_hours: 3.5,
      hourly_rate_gbp: 12.6,
      overtime_multiplier: 1.5,
      agency_cover_hours: 4,
      agency_rate_gbp: 19.99,
    },
    // Row 3: Float-drift stress test: 0.1h + 0.2h = 0.3h OT at £19.99/h @ 1.5x
    // Scheduled: 0.1 * 1999 = 199.9 -> 200p
    // Regular: 0.1 * 1999 = 200p
    // OT: 0.2 * 1999 * 1.5 = 599.7 -> 600p
    {
      staff_id: 'STAFF-03',
      date: '2026-03-03',
      start_time: '08:00',
      end_time: '08:18',
      scheduled_hours: 0.1,
      actual_hours: 0.3,
      hourly_rate_gbp: 19.99,
      overtime_multiplier: 1.5,
      agency_cover_hours: 0,
      agency_rate_gbp: 0,
    },
  ];

  const costs = computeLabourCosts(shifts);

  assert.equal(costs.scheduledCostPence, 10760 + 9450 + 200);
  assert.equal(costs.regularActualCostPence, 10760 + 4410 + 200);
  assert.equal(costs.overtimeCostPence, 4035 + 0 + 600);
  assert.equal(costs.agencyCostPence, 7996);
  assert.equal(
    costs.totalActualCostPence,
    costs.regularActualCostPence + costs.overtimeCostPence + costs.agencyCostPence
  );
  assert.equal(costs.variancePence, costs.totalActualCostPence - costs.scheduledCostPence);
  assert.equal(costs.variancePence, 7591);
  assert.equal(formatGBP(costs.variancePence, { showSign: true }), '+£75.91');

  assert.equal(costs.scheduledHours, 15.6);
  assert.equal(costs.actualHours, 13.8);
  assert.equal(costs.overtimeHours, 2.2);
  assert.equal(costs.agencyHours, 4);
});

test('11-hour daily rest boundary flags 10.5h, clears 11.0h, and handles overnight shifts', () => {
  const shifts = [
    // STAFF-01: 10.5h gap (2026-03-02 19:30 -> 2026-03-03 06:00) -> FLAGGED
    { staff_id: 'STAFF-01', date: '2026-03-02', start_time: '11:30', end_time: '19:30', actual_hours: 8 },
    { staff_id: 'STAFF-01', date: '2026-03-03', start_time: '06:00', end_time: '14:00', actual_hours: 8 },

    // STAFF-02: exact 11.0h gap (2026-03-02 19:00 -> 2026-03-03 06:00) -> CLEAR
    { staff_id: 'STAFF-02', date: '2026-03-02', start_time: '11:00', end_time: '19:00', actual_hours: 8 },
    { staff_id: 'STAFF-02', date: '2026-03-03', start_time: '06:00', end_time: '14:00', actual_hours: 8 },

    // STAFF-03: overnight 22:00-06:00 followed by 15:00 start same morning -> 9.0h FLAGGED
    { staff_id: 'STAFF-03', date: '2026-03-02', start_time: '22:00', end_time: '06:00', actual_hours: 8 },
    { staff_id: 'STAFF-03', date: '2026-03-03', start_time: '15:00', end_time: '23:00', actual_hours: 8 },

    // STAFF-04: unworked shift (actual_hours = 0) should not produce a false breach
    { staff_id: 'STAFF-04', date: '2026-03-02', start_time: '14:00', end_time: '22:00', actual_hours: 0 },
    { staff_id: 'STAFF-04', date: '2026-03-03', start_time: '06:00', end_time: '14:00', actual_hours: 8 },
  ];

  const flags = computeRestGaps(shifts, 11);
  assert.equal(flags.length, 2);

  // Sorted ascending by gap duration (most severe first)
  assert.equal(flags[0].staff_id, 'STAFF-03');
  assert.equal(flags[0].previousShiftEnd, '2026-03-03 06:00');
  assert.equal(flags[0].nextShiftStart, '2026-03-03 15:00');
  assert.equal(flags[0].gapHours, 9);
  assert.equal(flags[0].shortfallHours, 2);

  assert.equal(flags[1].staff_id, 'STAFF-01');
  assert.equal(flags[1].gapHours, 10.5);
  assert.equal(flags[1].shortfallHours, 0.5);
});

test('CSV parsers handle flexible headers, BOM, CRLF, UK dates, overnight shifts, and structured errors', () => {
  const shiftCSV =
    '\uFEFFStaff ID,Shift Date,Start,End,Scheduled Hours,Actual Hours,Hourly Rate (£),OT Mult,Agency Hours,Agency Rate\r\n' +
    '\r\n' +
    'STAFF-01,02/03/2026,22:00,06:00,8,8.5,£14.25,1.5,0,0\r\n' +
    'STAFF-02,2026-02-30,08:00,16:00,8,8,13.00,1.5,0,0\r\n' +
    'STAFF-03,2026-03-02,25:00,14:00,-2,8,abc,1.5,0,0\r\n';

  const parsedShifts = parseShiftCSV(shiftCSV);
  assert.equal(parsedShifts.rows.length, 1);
  assert.equal(parsedShifts.rows[0].staff_id, 'STAFF-01');
  assert.equal(parsedShifts.rows[0].date, '2026-03-02');
  assert.equal(parsedShifts.rows[0].is_overnight, true);
  assert.equal(parsedShifts.rows[0].hourly_rate_pence, 1425);

  // Row 4 invalid calendar date, row 5 invalid start_time + negative scheduled_hours + bad rate
  assert.ok(parsedShifts.errors.length >= 4);
  assert.ok(parsedShifts.errors.some((e) => e.field === 'date'));
  assert.ok(parsedShifts.errors.some((e) => e.field === 'start_time'));
  assert.ok(parsedShifts.errors.some((e) => e.field === 'scheduled_hours'));
  assert.ok(parsedShifts.errors.some((e) => e.field === 'hourly_rate_gbp'));

  const absenceCSV =
    'Employee ID,From Date,To Date,Days Lost,Reason\n' +
    'STAFF-01,05/03/2026,06/03/2026,2,"Short-term illness, self-certified"\n' +
    'STAFF-02,2026-03-10,2026-03-08,2,Seasonal virus\n';

  const parsedAbsences = parseAbsenceCSV(absenceCSV);
  assert.equal(parsedAbsences.rows.length, 1);
  assert.equal(parsedAbsences.rows[0].absence_type, 'Short-term illness, self-certified');
  assert.equal(parsedAbsences.errors.length, 1);
  assert.equal(parsedAbsences.errors[0].field, 'end_date');

  // Missing required header error
  const badHeader = parseShiftCSV('staff_id,date\nSTAFF-01,2026-03-02');
  assert.equal(badHeader.rows.length, 0);
  assert.equal(badHeader.errors[0].field, 'header');
});

test('Empty inputs return safe zero results without throwing', () => {
  assert.deepEqual(parseShiftCSV(''), { rows: [], errors: [] });
  assert.deepEqual(parseAbsenceCSV('   \n  '), { rows: [], errors: [] });
  assert.deepEqual(computeBradford([]), []);
  assert.deepEqual(computeRestGaps([]), []);

  const emptyReport = analyseWorkforce({});
  assert.equal(emptyReport.absenceRatePct, 0);
  assert.equal(emptyReport.totalDaysLost, 0);
  assert.equal(emptyReport.restFlags.length, 0);
  assert.equal(emptyReport.bradfordSummary.records.length, 0);
  assert.equal(emptyReport.labourCosts.scheduledCostPence, 0);
  assert.equal(emptyReport.labourCosts.totalActualCostPence, 0);
  assert.equal(emptyReport.labourCosts.variancePence, 0);
});

test('generateRandomSyntheticData marks isSynthetic=true, uses only STAFF-XX IDs, and round-trips CSV cleanly', () => {
  const synth = generateRandomSyntheticData(10, 14);
  assert.equal(synth.isSynthetic, true);
  assert.ok(synth.shifts.length > 0);
  assert.ok(synth.absences.length > 0);

  const idPattern = /^STAFF-\d{2}$/;
  for (const s of synth.shifts) {
    assert.match(s.staff_id, idPattern);
    assert.ok(Number.isInteger(s.hourly_rate_pence));
    assert.ok(Number.isInteger(s.agency_rate_pence));
  }
  for (const a of synth.absences) {
    assert.match(a.staff_id, idPattern);
  }

  const parsedShifts = parseShiftCSV(synth.shiftCSV);
  const parsedAbsences = parseAbsenceCSV(synth.absenceCSV);
  assert.equal(parsedShifts.errors.length, 0);
  assert.equal(parsedAbsences.errors.length, 0);
  assert.equal(parsedShifts.rows.length, synth.shifts.length);
  assert.equal(parsedAbsences.rows.length, synth.absences.length);
});

test('CSV and JSON exporters serialize analysis reports and neutralise spreadsheet formulas', () => {
  const analysis = analyseWorkforce({
    shifts: [
      {
        staff_id: '=CMD|calc',
        date: '2026-03-02',
        start_time: '14:00',
        end_time: '22:00',
        scheduled_hours: 8,
        actual_hours: 9,
        hourly_rate_gbp: 15,
        overtime_multiplier: 1.5,
        agency_cover_hours: 0,
        agency_rate_gbp: 0,
      },
      {
        staff_id: '=CMD|calc',
        date: '2026-03-03',
        start_time: '06:00',
        end_time: '14:00',
        scheduled_hours: 8,
        actual_hours: 8,
        hourly_rate_gbp: 15,
        overtime_multiplier: 1.5,
        agency_cover_hours: 0,
        agency_rate_gbp: 0,
      },
    ],
    absences: [
      { staff_id: '=CMD|calc', start_date: '2026-03-04', end_date: '2026-03-05', working_days_lost: 2, absence_type: 'Short-term illness' },
    ],
    headcount: 10,
    periodWorkingDays: 20,
    isSynthetic: true,
  });

  const csv = toReportCSV(analysis);
  assert.equal(csv, analysis.toReportCSV());
  assert.ok(csv.includes('Random synthetic demonstration data'));
  assert.ok(csv.includes("'=CMD|calc"));
  assert.ok(csv.includes('£262.50'));

  const jsonStr = toReportJSON(analysis);
  const methodJsonStr = analysis.toReportJSON();
  const parsed = JSON.parse(jsonStr);
  const methodParsed = JSON.parse(methodJsonStr);
  assert.match(parsed.generatedLocallyAt, /^\d{4}-\d{2}-\d{2}T/);
  assert.match(methodParsed.generatedLocallyAt, /^\d{4}-\d{2}-\d{2}T/);
  delete parsed.generatedLocallyAt;
  delete methodParsed.generatedLocallyAt;
  assert.deepEqual(parsed, methodParsed);
  assert.equal(parsed.isSynthetic, true);
  assert.equal(parsed.labourCosts.totalActualCostPence, 26250);
  assert.equal(parsed.labourCosts.totalActualCostGBP, '£262.50');
  assert.equal(parsed.restFlags.length, 1);
  assert.equal(parsed.restFlags[0].gapHours, 8);
});
