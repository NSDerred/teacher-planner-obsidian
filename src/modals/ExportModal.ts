import { App, Modal, Notice, Platform } from "obsidian";
import type TeacherPlannerPlugin from "../main";
import { buildXlsx, type SheetRows } from "../utils/xlsxWriter";
import {
  ExportDestination,
  renderDestinationPicker,
  writeSystemFile,
  joinSystemPath,
} from "../utils/exportDestination";
import { lessonMarkdown } from "../utils/lessonMarkdown";
import { timetableRows } from "../utils/timetableExport";
import { generateIcal } from "../utils/icalUtils";
import { isValidIsoDate, localIso } from "../utils/weekUtils";
import type { SchoolDay } from "../types";

type ExportDataset = "timetable" | "events" | "both";
type ExportFormat  = "csv" | "xlsx" | "ical" | "markdown";

export class ExportModal extends Modal {
  private plugin: TeacherPlannerPlugin;
  private dataset: ExportDataset = "both";
  private format:  ExportFormat  = "xlsx";
  private destination: ExportDestination = { mode: "vault", vaultPath: "", systemPath: null };
  // iCal options (only used when format === "ical")
  private icalLessons    = true;
  private icalDateEvents = true;
  private icalOverrides  = true;
  private icalNonLessons = true;
  private classId = "";
  private includeLessonNotes = false;
  private fromDate = "";
  private toDate   = "";
  private days: SchoolDay[] | null = null;

  constructor(app: App, plugin: TeacherPlannerPlugin) {
    super(app);
    this.plugin = plugin;
  }

  onOpen() {
    const { contentEl } = this;
    contentEl.empty();
    contentEl.addClass("tp-export-modal");

    this.setTitle("Export planner data");

    const form = contentEl.createDiv("tp-modal-form");

    // Spreadsheet datasets
    const datasetSection = form.createDiv();
    datasetSection.createEl("p", { text: "What to export", cls: "tp-modal-label" });
    const datasetGroup = datasetSection.createDiv("tp-export-option-group");
    for (const [val, label] of [
      ["timetable", "Timetable (recurring slots)"],
      ["events",    "Date Events (one-offs)"],
      ["both",      "Both"],
    ] as [ExportDataset, string][]) {
      const lbl = datasetGroup.createEl("label", { cls: "tp-export-option" });
      const inp = lbl.createEl("input", { type: "radio" });
      inp.name = "tp-dataset";
      inp.value = val;
      inp.checked = this.dataset === val;
      inp.addEventListener("change", () => { if (inp.checked) this.dataset = val; });
      lbl.createSpan({ text: label });
    }

    // Format choice
    form.createEl("p", { text: "Format", cls: "tp-modal-label" });
    const formatGroup = form.createDiv("tp-export-option-group");
    for (const [val, label] of [
      ["xlsx", "Excel (.xlsx)"],
      ["csv",  "CSV (.csv)"],
      ["ical", "Calendar (.ics)"],
      ["markdown", "Lesson table (.md)"],
    ] as [ExportFormat, string][]) {
      const lbl = formatGroup.createEl("label", { cls: "tp-export-option" });
      const inp = lbl.createEl("input", { type: "radio" });
      inp.name = "tp-format";
      inp.value = val;
      inp.checked = this.format === val;
      inp.addEventListener("change", () => {
        if (inp.checked) {
          this.format = val;
          this.includeLessonNotes = notes.checked = false;
          updateSections();
        }
      });
      lbl.createSpan({ text: label });
    }

    // Calendar and lesson table filters
    const ay = this.plugin.settings.academicYear;
    const todayIso = localIso(new Date());
    if (!this.fromDate) {
      this.fromDate = (todayIso >= ay.startDate && todayIso <= ay.endDate) ? todayIso : ay.startDate;
    }
    if (!this.toDate) this.toDate = ay.endDate;

    const datedSection = form.createDiv("tp-export-ical-options");
    const icalSection = datedSection.createDiv();
    icalSection.createEl("p", { text: "Include in calendar", cls: "tp-modal-label" });
    const toggleGroup = icalSection.createDiv("tp-export-option-group");
    const toggles: [string, () => boolean, (v: boolean) => void][] = [
      ["Lessons & activities",        () => this.icalLessons,    v => { this.icalLessons = v; }],
      ["Date events (cover, trips…)", () => this.icalDateEvents, v => { this.icalDateEvents = v; }],
      ["Holidays & INSET (all-day)",  () => this.icalOverrides,  v => { this.icalOverrides = v; }],
      ["Breaks & registration",       () => this.icalNonLessons, v => { this.icalNonLessons = v; }],
    ];
    for (const [label, get, set] of toggles) {
      const lbl = toggleGroup.createEl("label", { cls: "tp-export-option" });
      const inp = lbl.createEl("input", { type: "checkbox" });
      inp.checked = get();
      inp.addEventListener("change", () => set(inp.checked));
      lbl.createSpan({ text: label });
    }

    const classLabel = datedSection.createEl("label", { cls: "tp-export-option" });
    classLabel.createSpan({ text: "Class" });
    const select = classLabel.createEl("select");
    select.createEl("option", { text: "All active classes", value: "" });
    for (const cls of this.plugin.settings.classes.filter(c => !c.archived)) {
      select.createEl("option", { text: cls.code, value: cls.id });
    }
    select.value = this.classId;
    select.addEventListener("change", () => { this.classId = select.value; });

    const noteLabel = datedSection.createEl("label", { cls: "tp-export-option" });
    const notes = noteLabel.createEl("input", { type: "checkbox" });
    notes.checked = this.includeLessonNotes;
    notes.addEventListener("change", () => { this.includeLessonNotes = notes.checked; });
    const noteText = noteLabel.createSpan();

    datedSection.createEl("p", { text: "Days to include", cls: "tp-modal-label" });
    if (!this.days) {
      this.days = [...(this.plugin.settings.schoolDays ?? ["monday", "tuesday", "wednesday", "thursday", "friday"])];
    }
    const dayRow = datedSection.createDiv("tp-export-ical-days");
    const allDays: [SchoolDay, string][] = [
      ["monday", "Mon"], ["tuesday", "Tue"], ["wednesday", "Wed"], ["thursday", "Thu"],
      ["friday", "Fri"], ["saturday", "Sat"], ["sunday", "Sun"],
    ];
    for (const [day, label] of allDays) {
      const lbl = dayRow.createEl("label", { cls: "tp-export-ical-day" });
      const inp = lbl.createEl("input", { type: "checkbox" });
      inp.checked = this.days.includes(day);
      inp.addEventListener("change", () => {
        if (!this.days) return;
        if (inp.checked) { if (!this.days.includes(day)) this.days.push(day); }
        else this.days = this.days.filter(d => d !== day);
      });
      lbl.createSpan({ text: label });
    }

    datedSection.createEl("p", { text: "Date range", cls: "tp-modal-label" });
    const rangeRow = datedSection.createDiv("tp-export-ical-range");
    const fromInput = rangeRow.createEl("input", { type: "date" });
    fromInput.setAttribute("aria-label", "From date");
    fromInput.value = this.fromDate;
    fromInput.addEventListener("change", () => { this.fromDate = fromInput.value; });
    rangeRow.createSpan({ text: " – ", cls: "tp-override-sep" });
    const toInput = rangeRow.createEl("input", { type: "date" });
    toInput.setAttribute("aria-label", "To date");
    toInput.value = this.toDate;
    toInput.addEventListener("change", () => { this.toDate = toInput.value; });

    const updateSections = () => {
      const isIcal = this.format === "ical";
      const isTable = this.format === "markdown";
      datasetSection.toggleClass("tp-hidden", isIcal || isTable);
      datedSection.toggleClass("tp-hidden", !isIcal && !isTable);
      classLabel.toggleClass("tp-hidden", !isTable);
      noteText.textContent = isTable ? "Include inline lesson notes" : "Include date-specific inline lesson notes";
      icalSection.toggleClass("tp-hidden", !isIcal);
    };
    updateSections();

    // Destination (vault or computer)
    this.destination.vaultPath = (this.plugin.settings.plannerFolder || "Teacher Planner") + "/exports";
    renderDestinationPicker(form, this.destination, Platform.isMobile);

    // Footer
    const footer = contentEl.createDiv("tp-modal-footer");
    footer.createEl("button", { text: "Cancel", cls: "tp-btn" })
      .addEventListener("click", () => this.close());

    const exportBtn = footer.createEl("button", { text: "Export", cls: "tp-btn tp-btn--primary" });
    exportBtn.addEventListener("click", () => { void (async () => {
      exportBtn.disabled = true;
      exportBtn.textContent = "Exporting...";
      try {
        if (this.format === "csv") await this.exportCSV();
        else if (this.format === "ical" || this.format === "markdown") {
          if (!(await this.exportDated())) {
            exportBtn.disabled = false;
            exportBtn.textContent = "Export";
            return;
          }
        } else await this.exportXLSX();
        this.close();
      } catch (err) {
        console.error("Export error:", err);
        new Notice("Export failed - see console for details.");
        exportBtn.disabled = false;
        exportBtn.textContent = "Export";
      }
    })(); });
  }

  // ── Data builders ──────────────────────────────────────────────────────────

  private buildEventsRows(): string[][] {
    const { dateEvents, academicYear, classes, subjects, activities } = this.plugin.settings;
    const sorted = [...dateEvents].sort((a, b) => a.date.localeCompare(b.date));
    const rows: string[][] = [
      ["Date","Day","Period Name","Start","End","Class/Activity","Year Group","Subject","Classroom","Notes"],
    ];
    for (const ev of sorted) {
      const period = academicYear.periods.find(p => p.id === ev.periodId);
      const cls    = classes.find(c => c.id === ev.classId);
      const act    = (activities ?? []).find(a => a.id === ev.classId);
      const subj   = cls ? subjects.find(s => s.id === cls.subjectId) : null;
      const d      = new Date(ev.date + "T12:00:00");
      const day    = d.toLocaleDateString("en-GB", { weekday: "long" });
      rows.push([
        ev.date,
        day,
        period?.name ?? "",
        period?.start ?? "",
        period?.end ?? "",
        cls?.code ?? act?.label ?? "",
        cls?.year ?? "",
        subj?.name ?? act?.info ?? "",
        ev.classroom ?? cls?.classroom ?? act?.classroom ?? "",
        ev.notes ?? "",
      ]);
    }
    return rows;
  }

  // ── Export helpers ─────────────────────────────────────────────────────────

  private async ensureFolder(folderPath: string) {
    if (!this.app.vault.getFolderByPath(folderPath)) {
      try { await this.app.vault.createFolder(folderPath); } catch { /* non-fatal */ }
    }
  }

  private toCSV(rows: string[][]): string {
    return rows.map(row =>
      row.map(c => `"${String(c).replace(/"/g, '""')}"`).join(",")
    ).join("\n");
  }

  private async writeText(path: string, content: string) {
    const existing = this.app.vault.getFileByPath(path);
    if (existing) {
      await this.app.vault.process(existing, () => content);
    } else {
      await this.app.vault.create(path, content);
    }
  }

  private async exportCSV() {
    const targets: [string, string][] = [];
    const filenames: string[] = [];
    if (this.dataset !== "events") {
      filenames.push("timetable.csv");
      targets.push(["timetable.csv", this.toCSV(timetableRows(this.plugin.settings))]);
    }
    if (this.dataset !== "timetable") {
      filenames.push("date-events.csv");
      targets.push(["date-events.csv", this.toCSV(this.buildEventsRows())]);
    }

    if (this.destination.mode === "system" && this.destination.systemPath) {
      for (const [name, content] of targets) {
        await writeSystemFile(joinSystemPath(this.destination.systemPath, name), content);
      }
      new Notice(`Exported ${targets.length} file(s) to ${this.destination.systemPath}`);
    } else {
      const folder = this.destination.vaultPath || (this.plugin.settings.plannerFolder || "Teacher Planner") + "/exports";
      await this.ensureFolder(folder);
      for (const [name, content] of targets) {
        await this.writeText(`${folder}/${name}`, content);
      }
      new Notice(`Exported ${targets.length} file(s) to ${folder}`);
    }
  }

  private async exportXLSX() {
    const sheets: { name: string; rows: SheetRows }[] = [];
    if (this.dataset !== "events") {
      sheets.push({ name: "Timetable", rows: timetableRows(this.plugin.settings) });
    }
    if (this.dataset !== "timetable") {
      sheets.push({ name: "Date Events", rows: this.buildEventsRows() });
    }
    const buf = await buildXlsx(sheets);
    const filename = "planner-export.xlsx";

    if (this.destination.mode === "system" && this.destination.systemPath) {
      const absPath = joinSystemPath(this.destination.systemPath, filename);
      await writeSystemFile(absPath, buf);
      new Notice(`Exported to ${absPath}`);
    } else {
      const folder = this.destination.vaultPath || (this.plugin.settings.plannerFolder || "Teacher Planner") + "/exports";
      await this.ensureFolder(folder);
      const path = `${folder}/${filename}`;
      const existing = this.app.vault.getFileByPath(path);
      if (existing) await this.app.vault.modifyBinary(existing, buf);
      else await this.app.vault.createBinary(path, buf);
      new Notice(`Exported to ${path}`);
    }
  }

  /** Returns false on validation failure (modal stays open). */
  private async exportDated(): Promise<boolean> {
    if (!isValidIsoDate(this.fromDate) || !isValidIsoDate(this.toDate)) {
      new Notice("Please enter valid from/to dates."); return false;
    }
    if (this.toDate < this.fromDate) {
      new Notice("The 'to' date must not be before the 'from' date."); return false;
    }
    if (this.format === "ical" && !this.icalLessons && !this.icalDateEvents && !this.icalOverrides && !this.icalNonLessons) {
      new Notice("Select at least one thing to include."); return false;
    }
    if (this.days && this.days.length === 0) {
      new Notice("Select at least one day to include."); return false;
    }

    const s = this.plugin.settings;
    const filters = {
      fromDate: this.fromDate,
      toDate: this.toDate,
      days: this.days ?? undefined,
      includeLessonNotes: this.includeLessonNotes,
    };
    let content: string;
    let filename: string;
    if (this.format === "markdown") {
      const table = lessonMarkdown(s, { ...filters, classId: this.classId });
      if (!table) {
        new Notice("No timetabled classes match these filters.");
        return false;
      }
      content = table;
      const code = s.classes.find(c => c.id === this.classId)?.code ?? "all";
      const safeCode = code.replace(/[^a-z0-9]/gi, "-");
      filename = `lessons-${safeCode}-${filters.fromDate}-${filters.toDate}-${Date.now()}.md`;
    } else {
      content = generateIcal(s, {
        ...filters,
        includeLessons: this.icalLessons,
        includeDateEvents: this.icalDateEvents,
        includeOverrides: this.icalOverrides,
        includeNonLessons: this.icalNonLessons,
        calendarName: s.academicYear.name || "Teacher Planner",
      });
      const safeName = (s.academicYear.name || "planner").replace(/[^a-z0-9]/gi, "-").toLowerCase();
      filename = `calendar-${safeName}.ics`;
    }

    if (this.destination.mode === "system" && this.destination.systemPath) {
      const absPath = joinSystemPath(this.destination.systemPath, filename);
      await writeSystemFile(absPath, content);
      new Notice(`Exported to ${absPath}`);
    } else {
      const folder = this.destination.vaultPath || (this.plugin.settings.plannerFolder || "Teacher Planner") + "/exports";
      await this.ensureFolder(folder);
      await this.writeText(`${folder}/${filename}`, content);
      new Notice(`Exported to ${folder}/${filename}`);
    }
    return true;
  }

  onClose() { this.contentEl.empty(); }
}
