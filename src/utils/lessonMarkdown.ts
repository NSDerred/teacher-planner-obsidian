import type { TeacherPlannerSettings } from "../types";
import { collectEvents, type IcalOptions } from "./icalUtils";
import { timeMins } from "./scheduleUtils";

type LessonTableOptions = Pick<IcalOptions, "fromDate" | "toDate" | "days" | "includeLessonNotes"> & { classId?: string };

function cell(value: string): string {
  return value.replace(/[\r\n]+/g, " ").replace(/[\\|`*_\[\]<>~!&#^$]/g, "\\$&");
}

export function lessonMarkdown(s: TeacherPlannerSettings, opts: LessonTableOptions): string | null {
  const classes = new Map(s.classes.filter(c => !c.archived && (!opts.classId || c.id === opts.classId))
    .map(c => [c.id, c.code]));
  const events = collectEvents(s, {
    ...opts, includeLessons: true, includeDateEvents: false,
    includeOverrides: false, includeNonLessons: false,
  });
  const rows: string[][] = [];
  for (const event of events) {
    if (!event.lesson || !event.dateIso || !event.startHHMM || !event.endHHMM) continue;
    const code = classes.get(event.lesson.classId);
    if (code === undefined) continue;
    const row = [event.dateIso, event.startHHMM, event.endHHMM, code];
    if (opts.includeLessonNotes) row.push(event.lesson.note ?? "");
    rows.push(row);
  }
  if (!rows.length) return null;

  rows.sort((a, b) => a[0].localeCompare(b[0]) || timeMins(a[1]) - timeMins(b[1]));
  const header = ["Date", "Start", "End", "Class"];
  if (opts.includeLessonNotes) header.push("Notes");
  return [header, header.map(() => "---"), ...rows]
    .map(row => `| ${row.map(cell).join(" | ")} |`).join("\n") + "\n";
}
