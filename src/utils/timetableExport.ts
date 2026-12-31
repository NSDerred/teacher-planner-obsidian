import type { SchoolDay, TeacherPlannerSettings } from "../types";
import { getPeriodsForDay, timeMins } from "./scheduleUtils";

const days: SchoolDay[] = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"];

export function exportTemplates(s: TeacherPlannerSettings) {
  if (s.timetableTemplates?.length) return s.timetableTemplates;
  return [{
    name: "", startDate: s.academicYear.startDate, endDate: s.academicYear.endDate,
    slots: s.timetable ?? [],
  }];
}

export function timetableRows(s: TeacherPlannerSettings): string[][] {
  const templates = [...exportTemplates(s)].sort((a, b) => a.startDate.localeCompare(b.startDate));
  const header = ["Day", "Period Name", "Start", "End", "Class Code", "Year Group", "Subject", "Classroom", "Week Type", "Notes"];
  if (templates.length > 1) header.push("Template", "From", "To");
  const rows = [header];

  for (const template of templates) {
    const slots = template.slots.map(slot => ({
      slot,
      period: getPeriodsForDay(s.academicYear, slot.day).find(p => p.id === slot.periodId),
    }));
    slots.sort((a, b) => days.indexOf(a.slot.day) - days.indexOf(b.slot.day)
      || timeMins(a.period?.start ?? a.slot.start) - timeMins(b.period?.start ?? b.slot.start));
    for (const { slot, period } of slots) {
      const cls = s.classes.find(c => c.id === slot.classId);
      const act = s.activities?.find(a => a.id === slot.classId);
      const subj = cls && s.subjects.find(sub => sub.id === cls.subjectId);
      const row = [
        slot.day[0].toUpperCase() + slot.day.slice(1), period?.name ?? "",
        period?.start ?? slot.start ?? "", period?.end ?? slot.end ?? "",
        cls?.code ?? act?.label ?? "", cls?.year ?? "", subj?.name ?? "",
        slot.classroom ?? cls?.classroom ?? act?.classroom ?? "",
        slot.weekType ?? "both", slot.notes ?? "",
      ];
      if (templates.length > 1) row.push(template.name, template.startDate, template.endDate);
      rows.push(row);
    }
  }
  return rows;
}
