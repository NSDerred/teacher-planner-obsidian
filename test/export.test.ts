import { test } from "node:test";
import assert from "node:assert/strict";
import type { TeacherPlannerSettings } from "../src/types";
import { generateIcal, type IcalOptions } from "../src/utils/icalUtils";
import { lessonMarkdown } from "../src/utils/lessonMarkdown";
import { timetableRows } from "../src/utils/timetableExport";

const range = { fromDate: "2027-01-04", toDate: "2027-01-15" };
const calendar: IcalOptions = {
  ...range, includeLessons: true, includeDateEvents: false, includeOverrides: false,
  includeNonLessons: false, calendarName: "Test",
};

function planner(): TeacherPlannerSettings {
  const period = { id: "p", type: "lesson", name: "First", start: "09:00", end: "09:55" };
  return {
    academicYear: {
      startDate: range.fromDate, endDate: range.toDate, periods: [period],
      abWeekEnabled: true, abWeekStartsOn: "A",
    },
    timetable: [],
    timetableTemplates: [{
      id: "t", name: "Winter", startDate: range.fromDate, endDate: range.toDate,
      slots: [
        { id: "tu", day: "tuesday", periodId: "p", classId: "b", weekType: "A" },
        { id: "mo", day: "monday", periodId: "p", classId: "a", notes: "Routine" },
      ],
    }],
    subjects: [{ id: "s", name: "Art" }],
    classes: [{ id: "a", code: "7A", year: "7", subjectId: "s" }, { id: "b", code: "8B" }],
    lessonNotes: [{ slotId: "mo", date: range.fromDate, text: "Ink | wash\nworkshop" }],
    lessonPlanLinks: [{ slotId: "mo", date: range.fromDate, path: "Private/Plan.md" }],
  } as unknown as TeacherPlannerSettings;
}

test("recurring CSV and Excel rows use templates, retain legacy slots and leave source order intact", () => {
  const s = planner();
  const rows = timetableRows(s);
  assert.equal(rows.length, 3);
  assert.deepEqual(rows[1], ["Monday", "First", "09:00", "09:55", "7A", "7", "Art", "", "both", "Routine"]);
  assert.equal(rows[2][8], "A");
  assert.equal(s.timetableTemplates[0].slots[0].id, "tu");
  s.timetable = s.timetableTemplates[0].slots;
  s.timetableTemplates = [];
  assert.deepEqual(timetableRows(s), rows);
  assert.match(generateIcal(s, calendar), /SUMMARY:7A/);
});

test("separate template ranges identify recurring rows and a mid-week change takes effect that day", () => {
  const s = planner();
  const t = s.timetableTemplates[0];
  const [tu, mo] = t.slots;
  t.slots = [mo];
  t.endDate = range.fromDate;
  s.timetableTemplates.unshift({ ...t, id: "next", name: "Next", startDate: "2027-01-05", endDate: range.toDate, slots: [tu] });
  assert.deepEqual(timetableRows(s).slice(1).map(r => r.slice(-3)), [
    ["Winter", range.fromDate, range.fromDate], ["Next", "2027-01-05", range.toDate],
  ]);
  assert.match(generateIcal(s, calendar), /DTSTART:20270105T090000/);
});

test("calendar notes are opt-in, scoped by slot and date, with no linked file paths", () => {
  const s = planner();
  const original = generateIcal(s, calendar);
  assert.doesNotMatch(original, /Ink|Private/);
  assert.equal(original.match(/Routine/g)?.length, 2);
  const withNotes = generateIcal(s, { ...calendar, includeLessonNotes: true });
  assert.ok(withNotes.includes("Ink | wash\\nworkshop"));
  assert.equal(withNotes.match(/Routine/g)?.length, 1);
  assert.doesNotMatch(withNotes, /Private|20270112T/);
});

test("a forced A week keeps Monday; exclusions, holidays and INSET still suppress lessons", () => {
  const s = planner();
  s.weekOverrides = [{ type: "custom", abWeekOverride: "A", startDate: "2027-01-11" }];
  const forced = generateIcal(s, calendar);
  assert.match(forced, /DTSTART:20270111T/);
  assert.match(forced, /DTSTART:20270112T/);
  s.slotExclusions = [{ slotId: "mo", date: range.fromDate }];
  s.weekOverrides.push({ type: "holiday", startDate: "2027-01-05" }, { type: "inset", startDate: "2027-01-12" });
  const result = generateIcal(s, calendar);
  assert.equal(result.match(/BEGIN:VEVENT/g)?.length, 1);
  assert.match(result, /DTSTART:20270111T/);
});

test("the Markdown table selects a date range and class, with notes off by default", () => {
  const s = planner();
  const week = { ...range, toDate: "2027-01-08" };
  const table = lessonMarkdown(s, week)!;
  assert.equal(table.trim().split("\n").length, 4);
  assert.match(table, /2027-01-04 .*7A/);
  assert.match(table, /2027-01-05 .*8B/);
  assert.doesNotMatch(table, /Notes|Routine|Ink|Private|2027-01-11/);
  const one = lessonMarkdown(s, { ...range, classId: "a", includeLessonNotes: true })!;
  assert.ok(one.includes("Ink \\| wash workshop"));
  assert.match(one, /2027-01-11 .*Routine/);
  assert.doesNotMatch(one, /8B|Private/);
  assert.equal(lessonMarkdown(s, { ...range, classId: "b", days: ["monday"] }), null);
  s.classes[1].archived = true;
  assert.doesNotMatch(lessonMarkdown(s, range)!, /8B/);
});

test("Markdown shares the daily schedule, exclusions and A/B weeks with calendar export", () => {
  const s = planner();
  s.academicYear.daySchedules = [
    { id: "normal", name: "Normal", periods: s.academicYear.periods },
    { id: "early", name: "Early", periods: [{ ...s.academicYear.periods[0], start: "08:30" }] },
  ];
  s.academicYear.dayScheduleMap = { tuesday: "early" };
  s.slotExclusions = [{ slotId: "mo", date: range.fromDate }];
  s.weekOverrides = [{ type: "inset", startDate: "2027-01-11" }];
  const result = lessonMarkdown(s, { ...range, includeLessonNotes: true })!;
  assert.equal(result.trim().split("\n").length, 3);
  assert.match(result, /2027-01-05 .*08:30 .*8B/);
  assert.doesNotMatch(result, /Ink|Routine/);
  assert.equal(timetableRows(s)[2][2], "08:30");
});
