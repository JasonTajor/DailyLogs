import PDFDocument from "pdfkit";
import { createWriteStream } from "node:fs";

// ---- design tokens -------------------------------------------------------
const INK = "#0f172a";
const MUTED = "#64748b";
const BAR = "#134e4a";
const BAR_SUB = "#a7d3cd";
const LINE = "#e2e8f0";
const BORDER = "#94a3b8";
const PRIORITY = { High: "#dc2626", Medium: "#d97706", Low: "#059669" };

const MARGIN = 50;

function contentWidth(doc) {
  return doc.page.width - doc.page.margins.left - doc.page.margins.right;
}
function pageBottom(doc) {
  return doc.page.height - doc.page.margins.bottom;
}
function ensureSpace(doc, needed) {
  if (doc.y + needed > pageBottom(doc)) doc.addPage();
}

function titleBar(doc, title, subtitle) {
  const m = doc.page.margins.left;
  const w = contentWidth(doc);
  const barH = 66;
  const top = doc.y;
  doc.save();
  doc.roundedRect(m, top, w, barH, 6).fill(BAR);
  doc.fillColor("#ffffff").font("Helvetica-Bold").fontSize(19)
    .text(title, m + 18, top + 15, { width: w - 36, lineBreak: false, ellipsis: true });
  doc.fillColor(BAR_SUB).font("Helvetica").fontSize(10.5)
    .text(subtitle.toUpperCase(), m + 18, top + 42, { width: w - 36, characterSpacing: 1 });
  doc.restore();
  doc.y = top + barH + 20;
  doc.x = m;
}

function metaGrid(doc, rows) {
  const m = doc.page.margins.left;
  const w = contentWidth(doc);
  const colW = w / 2;
  const lineH = 20;
  let i = 0;
  for (const [label, value] of rows) {
    const col = i % 2;
    const x = m + col * colW;
    if (col === 0 && i > 0) doc.y += lineH;
    const y = doc.y;
    doc.font("Helvetica-Bold").fontSize(8).fillColor(MUTED)
      .text(label.toUpperCase(), x, y, { width: colW - 10, characterSpacing: 0.5 });
    doc.font("Helvetica").fontSize(11).fillColor(INK)
      .text(value || "—", x, y + 10, { width: colW - 10, lineBreak: false, ellipsis: true });
    i++;
  }
  doc.y += lineH + 6;
  doc.x = m;
}

function sectionHeading(doc, text) {
  ensureSpace(doc, 80);
  const m = doc.page.margins.left;
  const w = contentWidth(doc);
  doc.y += 6;
  doc.font("Helvetica-Bold").fontSize(12.5).fillColor(INK)
    .text(text, m, doc.y, { width: w });
  const y = doc.y + 5;
  doc.moveTo(m, y).lineTo(m + w, y).lineWidth(1).strokeColor(LINE).stroke();
  doc.y = y + 11;
  doc.x = m;
}

function helperLine(doc, text) {
  const m = doc.page.margins.left;
  const w = contentWidth(doc);
  doc.font("Helvetica-Oblique").fontSize(9).fillColor(MUTED)
    .text(text, m, doc.y, { width: w });
  doc.y += 4;
  doc.x = m;
}

function taskRow(doc, task, priority) {
  const m = doc.page.margins.left;
  const w = contentWidth(doc);
  const priW = 66;
  const taskX = m + 22 + priW;
  const taskW = w - 22 - priW;
  doc.font("Helvetica").fontSize(11);
  const th = doc.heightOfString(task, { width: taskW });
  const rowH = Math.max(th, 15) + 13;
  ensureSpace(doc, rowH);
  const top = doc.y;
  // checkbox
  doc.lineWidth(1.2).roundedRect(m, top + 1, 12, 12, 2).strokeColor(BORDER).stroke();
  // priority label
  const p = PRIORITY[priority] ? priority : "";
  if (p) {
    doc.font("Helvetica-Bold").fontSize(8).fillColor(PRIORITY[p])
      .text(p.toUpperCase(), m + 22, top + 2, { width: priW - 4, characterSpacing: 0.4 });
  }
  // task text
  doc.font("Helvetica").fontSize(11).fillColor(INK)
    .text(task, taskX, top, { width: taskW });
  const bottom = top + rowH;
  doc.moveTo(m, bottom - 6).lineTo(m + w, bottom - 6).lineWidth(0.5).strokeColor(LINE).stroke();
  doc.y = bottom;
  doc.x = m;
}

function bulletList(doc, items, emptyLines = 3) {
  const m = doc.page.margins.left;
  const w = contentWidth(doc);
  const list = (items && items.length) ? items : null;
  if (list) {
    for (const it of list) {
      doc.font("Helvetica").fontSize(11);
      const h = doc.heightOfString(it, { width: w - 16 });
      ensureSpace(doc, h + 7);
      const top = doc.y;
      doc.circle(m + 3, top + 6, 1.7).fillColor(MUTED).fill();
      doc.fillColor(INK).text(it, m + 14, top, { width: w - 14 });
      doc.y = top + h + 7;
    }
  } else {
    for (let i = 0; i < emptyLines; i++) {
      ensureSpace(doc, 22);
      const y = doc.y + 12;
      doc.moveTo(m, y).lineTo(m + w, y).lineWidth(0.6).strokeColor(LINE).stroke();
      doc.y = y + 8;
    }
  }
  doc.x = m;
}

function ruledLines(doc, n) {
  const m = doc.page.margins.left;
  const w = contentWidth(doc);
  for (let i = 0; i < n; i++) {
    ensureSpace(doc, 22);
    const y = doc.y + 13;
    doc.moveTo(m, y).lineTo(m + w, y).lineWidth(0.6).strokeColor(LINE).stroke();
    doc.y = y + 8;
  }
  doc.x = m;
}

function footer(doc, note) {
  const m = doc.page.margins.left;
  const w = contentWidth(doc);
  const y = doc.page.height - doc.page.margins.bottom + 14;
  doc.font("Helvetica").fontSize(8).fillColor(MUTED)
    .text(note, m, y, { width: w, align: "center" });
}

function startDoc(outPath, title, author) {
  const doc = new PDFDocument({ size: "A4", margins: { top: MARGIN, bottom: MARGIN, left: MARGIN, right: MARGIN }, info: { Title: title, Author: author } });
  const stream = createWriteStream(outPath);
  doc.pipe(stream);
  return { doc, done: new Promise((res, rej) => { stream.on("finish", res); stream.on("error", rej); }) };
}

// ---- public renderers ----------------------------------------------------
export async function renderChecklist(data, outPath) {
  const title = `${data.sortName} - ${data.date}`;
  const { doc, done } = startDoc(outPath, title, data.sortName);

  titleBar(doc, title, "Development Checklist");
  metaGrid(doc, [
    ["Project", data.project],
    ["Developer", data.display],
    ["Position", data.position],
    ["Date", data.date],
    ["Sprint / Version", data.sprint],
  ]);

  sectionHeading(doc, "Planned Tasks");
  helperLine(doc, "The work you intend to complete.");
  doc.y += 6;
  if (data.tasks && data.tasks.length) {
    for (const t of data.tasks) taskRow(doc, t.task, t.priority);
  } else {
    for (let i = 0; i < 5; i++) taskRow(doc, "", "");
  }
  doc.y += 6;
  doc.font("Helvetica").fontSize(8.5).fillColor(MUTED)
    .text("Status key:  Not Started  \u00B7  In Progress  \u00B7  Completed  \u00B7  On Hold  \u00B7  Cancelled",
      doc.page.margins.left, doc.y, { width: contentWidth(doc) });
  doc.y += 6;

  sectionHeading(doc, "Goals");
  helperLine(doc, "What should be true by the end of this sprint? Write outcomes, not tasks.");
  doc.y += 4;
  bulletList(doc, data.goals, 3);

  sectionHeading(doc, "Expected Deliverables");
  helperLine(doc, "The finished things you will hand over — a working page, a report, a fixed bug.");
  doc.y += 4;
  bulletList(doc, data.deliverables, 3);

  if (data.notes && data.notes.length) {
    sectionHeading(doc, "Notes");
    helperLine(doc, "Extra context, reminders, or decisions for this plan.");
    doc.y += 4;
    bulletList(doc, data.notes, 0);
  }

  footer(doc, "Development Checklist · Fill in before work begins");
  doc.end();
  await done;
  return outPath;
}

export async function renderWorklog(data, outPath) {
  const title = `${data.sortName} - ${data.date}`;
  const { doc, done } = startDoc(outPath, title, data.sortName);

  titleBar(doc, title, "Development Worklog");
  metaGrid(doc, [
    ["Project", data.project],
    ["Developer", data.display],
    ["Position", data.position],
    ["Date", data.date],
    ["Sprint / Version", data.sprint],
  ]);

  // Work automatically collected from git commits.
  sectionHeading(doc, "Work Completed Today");
  if (data.commits && data.commits.length) {
    helperLine(doc, data.commitsAreToday
      ? "Collected automatically from your git commits today."
      : "No commits today — showing your most recent commits instead.");
    doc.y += 4;
    bulletList(doc, data.commits, 0);
  } else {
    helperLine(doc, "No git commits were found. Write what you worked on below.");
    doc.y += 2;
    ruledLines(doc, 4);
  }

  const sections = [
    ["1. Checklist Completion", "Every task from your checklist, and how it ended (Completed / Partial / Not Done).", 5],
    ["2. Additional Tasks Completed", "Useful work you did that was not on the original checklist.", 3],
    ["3. Summary of Work Completed", "Planned completed · Partially done · Additional done · Overall progress (%).", 3],
    ["4. Tasks Not Completed", "Give the honest reason. \"Waiting on someone else\" is perfectly valid.", 3],
    ["5. Blockers", "Things outside your control that are slowing the work down.", 2],
    ["6. Next Priorities", "What you will pick up next, most important first.", 4],
    ["7. Time Spent", "Planning · Development · Testing · Bug fixes · Meetings · Total hours.", 3],
    ["8. Overall Status", "On Schedule  /  Slight Delay  /  Delayed  — be realistic.", 1],
  ];
  for (const [h, help, lines] of sections) {
    sectionHeading(doc, h);
    helperLine(doc, help);
    doc.y += 2;
    ruledLines(doc, lines);
  }

  sectionHeading(doc, "9. Notes");
  helperLine(doc, "Anything else the team or the client should know.");
  doc.y += 2;
  if (data.notes && data.notes.length) bulletList(doc, data.notes, 0);
  else ruledLines(doc, 3);

  footer(doc, "Development Worklog · Fill in at the end of the working session");
  doc.end();
  await done;
  return outPath;
}
