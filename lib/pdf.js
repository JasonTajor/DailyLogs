import PDFDocument from "pdfkit";
import { createWriteStream } from "node:fs";

// Layout is a port of Worklog-Socia/Templates/_style.css, so a devlog PDF and a
// hand-filled template read as the same document. Values below are that
// stylesheet's, converted from mm/pt.
//
// The one deliberate departure: Segoe UI is a Windows font and this runs
// wherever node does, so the standard Helvetica stands in for it.

const mm = (n) => n * 2.834645;

// ---- design tokens (from _style.css) -------------------------------------
const INK = "#1a1a1a";        // body
const MUTED = "#666666";      // tagline, field labels
const HINT = "#777777";       // section hints
const LABEL = "#555555";      // table headers, callout title
const LINE = "#dddddd";       // table borders, write-in rules
const FIELD_LINE = "#bbbbbb"; // the heavier rule under a field
const FILL = "#f5f5f5";       // table header + callout background
const BAR = "#999999";        // callout left bar, example text
const EXAMPLE = "#999999";

const STATUS = {
  "Completed": "#16a34a",
  "Partial": "#eab308",
  "Not Done": "#ef4444",
};
const OVERALL = {
  "On Schedule": "#22c55e",
  "Slight Delay": "#eab308",
  "Delayed": "#ef4444",
};
const PRIORITY = { High: "#dc2626", Medium: "#d97706", Low: "#059669" };

const MARGIN_Y = mm(14);
const MARGIN_X = mm(15);
const CELL_X = mm(2.2);
const CELL_Y = mm(2);
const ROW_MIN = mm(6);
const WRITEIN_H = mm(6.5);
const NOTES_H = mm(7);
const HAIR = 0.75;

// ---- geometry ------------------------------------------------------------
function contentWidth(doc) {
  return doc.page.width - doc.page.margins.left - doc.page.margins.right;
}
function pageBottom(doc) {
  return doc.page.height - doc.page.margins.bottom;
}
function ensureSpace(doc, needed) {
  if (doc.y + needed > pageBottom(doc)) doc.addPage();
}
function left(doc) {
  return doc.page.margins.left;
}

// ---- header --------------------------------------------------------------
function titleBlock(doc, title, tagline) {
  const x = left(doc);
  const w = contentWidth(doc);
  doc.font("Helvetica-Bold").fontSize(18).fillColor(INK)
    .text(title, x, doc.y, { width: w, characterSpacing: -0.2 });
  doc.y += mm(1.5);
  doc.font("Helvetica").fontSize(9.5).fillColor(MUTED)
    .text(tagline, x, doc.y, { width: w });
  doc.y += mm(4);
  const y = doc.y;
  doc.moveTo(x, y).lineTo(x + w, y).lineWidth(1.5).strokeColor(INK).stroke();
  doc.y = y + mm(4.5);
  doc.x = x;
}

// The grey callout: instructions on a blank form, provenance on a filled one.
function calloutBox(doc, heading, items, { numbered = true } = {}) {
  const x = left(doc);
  const w = contentWidth(doc);
  const padX = mm(3.5);
  const padY = mm(3);
  const innerW = w - padX * 2;

  doc.font("Helvetica").fontSize(9);
  let bodyH = 0;
  const heights = items.map((t) => {
    const label = numbered ? "0. " : "";
    const h = doc.heightOfString(label + t, { width: innerW - mm(5) });
    bodyH += h + mm(0.6);
    return h;
  });
  const headH = 12;
  const boxH = padY * 2 + headH + bodyH;
  ensureSpace(doc, boxH + mm(5));

  const top = doc.y;
  doc.rect(x, top, w, boxH).fill(FILL);
  doc.rect(x, top, 3, boxH).fill(BAR);

  doc.font("Helvetica-Bold").fontSize(8.5).fillColor(LABEL)
    .text(heading.toUpperCase(), x + padX, top + padY, { width: innerW, characterSpacing: 0.6 });

  let y = top + padY + headH;
  items.forEach((t, i) => {
    doc.font("Helvetica").fontSize(9).fillColor(INK);
    if (numbered) {
      doc.text(`${i + 1}.`, x + padX, y, { width: mm(5), lineBreak: false });
    } else {
      doc.circle(x + padX + 2, y + 5, 1.5).fill(BAR);
      doc.fillColor(INK);
    }
    doc.text(t, x + padX + mm(5), y, { width: innerW - mm(5) });
    y += heights[i] + mm(0.6);
  });

  doc.y = top + boxH + mm(5);
  doc.x = x;
}

// Two-column label/value grid. A value renders above its rule; without one the
// rule is left bare to be written on.
function fieldsGrid(doc, fields) {
  const x0 = left(doc);
  const w = contentWidth(doc);
  const gap = mm(8);
  const colW = (w - gap) / 2;
  const rowH = 10 + mm(5) + mm(2.5);

  // doc.text() advances doc.y, so the row's top is captured once and both
  // columns are drawn against it. Reading doc.y per cell walks the grid
  // diagonally down the page.
  let rowTop = doc.y;
  fields.forEach(([label, value], i) => {
    const col = i % 2;
    if (col === 0) {
      ensureSpace(doc, rowH);
      rowTop = doc.y;
    }
    const x = x0 + col * (colW + gap);
    doc.font("Helvetica").fontSize(8).fillColor(MUTED)
      .text(label.toUpperCase(), x, rowTop, { width: colW, characterSpacing: 0.6, lineBreak: false });
    if (value) {
      doc.font("Helvetica").fontSize(10).fillColor(INK)
        .text(String(value), x, rowTop + 12, { width: colW, lineBreak: false, ellipsis: true });
    }
    const ruleY = rowTop + 10 + mm(5);
    doc.moveTo(x, ruleY).lineTo(x + colW, ruleY).lineWidth(HAIR).strokeColor(FIELD_LINE).stroke();
    doc.y = (col === 1 || i === fields.length - 1) ? rowTop + rowH : rowTop;
  });
  doc.x = x0;
}

// `section { margin-bottom: 4.5mm }` in the stylesheet; here the gap is taken
// before the heading instead, so it never lands at the top of a fresh page.
// `lead: false` suppresses that gap and the page check: inside a two-column row
// both headings share one, already taken by twoColumns().
function sectionHeading(doc, text, x = null, w = null, { lead = true } = {}) {
  const sx = x ?? left(doc);
  const sw = w ?? contentWidth(doc);
  if (lead) {
    if (doc.y > doc.page.margins.top + 1) doc.y += mm(4.5);
    ensureSpace(doc, 60);
  }
  doc.font("Helvetica-Bold").fontSize(10).fillColor(INK)
    .text(text.toUpperCase(), sx, doc.y, { width: sw, characterSpacing: 0.9 });
  const y = doc.y + mm(1);
  doc.moveTo(sx, y).lineTo(sx + sw, y).lineWidth(HAIR).strokeColor(LINE).stroke();
  doc.y = y + mm(1);
  doc.x = sx;
}

// `.two-col` from the stylesheet: two sections abreast, `break-inside: avoid`.
// Both are drawn from the same top, and doc.y lands under the taller of them.
// `reserve` is the height the pair is kept whole for; a column that outgrows it
// would straddle a page break, so the row is not used for unbounded content.
function twoColumns(doc, renderLeft, renderRight, reserve = mm(40)) {
  const x0 = left(doc);
  const w = contentWidth(doc);
  const gap = mm(8);
  const colW = (w - gap) / 2;

  if (doc.y > doc.page.margins.top + 1) doc.y += mm(4.5);
  ensureSpace(doc, reserve);

  const top = doc.y;
  renderLeft(x0, colW);
  const leftBottom = doc.y;
  doc.y = top;
  renderRight(x0 + colW + gap, colW);

  doc.y = Math.max(leftBottom, doc.y);
  doc.x = x0;
}

function hint(doc, text, x = null, w = null) {
  const sx = x ?? left(doc);
  const sw = w ?? contentWidth(doc);
  doc.font("Helvetica").fontSize(8.5).fillColor(HINT)
    .text(text, sx, doc.y, { width: sw });
  doc.y += mm(2);
  doc.x = sx;
}

// ---- status marks --------------------------------------------------------
// The template uses emoji. Helvetica has none, so they are drawn: a ticked box,
// a filled dot, a cross. The shapes and colours match the reference.
function statusMark(doc, kind, x, y) {
  const c = STATUS[kind];
  if (kind === "Completed") {
    doc.roundedRect(x, y, 9, 9, 1.5).fill(c);
    doc.save().lineWidth(1.3).strokeColor("#ffffff")
      .moveTo(x + 2, y + 4.6).lineTo(x + 3.7, y + 6.4).lineTo(x + 7, y + 2.6).stroke().restore();
  } else if (kind === "Partial") {
    doc.circle(x + 4.5, y + 4.5, 4.2).fill(c);
  } else {
    doc.save().lineWidth(1.6).strokeColor(c)
      .moveTo(x + 1.4, y + 1.4).lineTo(x + 7.6, y + 7.6)
      .moveTo(x + 7.6, y + 1.4).lineTo(x + 1.4, y + 7.6).stroke().restore();
  }
}
function dot(doc, color, x, y, r = 4) {
  doc.circle(x + r, y + r, r).fill(color);
}
function emptyBox(doc, x, y, size = mm(4)) {
  doc.lineWidth(HAIR).rect(x, y, size, size).strokeColor(BAR).stroke();
}

// ---- tables --------------------------------------------------------------
// columns: [{ header, width }] where width is a fraction of the content width.
// rows:    [{ group } | { cells: [{ text, italic, mark, color }] }]
const MARK_W = 14;

function cellInnerWidth(colW, cell) {
  return colW - CELL_X * 2 - (cell && cell.mark ? MARK_W : 0);
}

function measureRow(doc, cells, widths) {
  let h = 0;
  cells.forEach((c, i) => {
    if (!c || !c.text) return;
    doc.font(c.italic ? "Helvetica-Oblique" : "Helvetica").fontSize(9);
    h = Math.max(h, doc.heightOfString(c.text, { width: cellInnerWidth(widths[i], c) }));
  });
  return Math.max(h + CELL_Y * 2, ROW_MIN);
}

function drawHeader(doc, columns, widths) {
  const x0 = left(doc);
  doc.font("Helvetica-Bold").fontSize(8);
  const h = Math.max(...columns.map((c, i) =>
    doc.heightOfString(c.header, { width: widths[i] - CELL_X * 2 }))) + mm(3.6);
  const top = doc.y;
  let x = x0;
  columns.forEach((c, i) => {
    doc.rect(x, top, widths[i], h).fill(FILL);
    doc.rect(x, top, widths[i], h).lineWidth(HAIR).strokeColor(LINE).stroke();
    doc.fillColor(LABEL).font("Helvetica-Bold").fontSize(8)
      .text(c.header.toUpperCase(), x + CELL_X, top + mm(1.8), {
        width: widths[i] - CELL_X * 2, characterSpacing: 0.5, lineBreak: false,
      });
    x += widths[i];
  });
  doc.y = top + h;
  doc.x = x0;
  return h;
}

function table(doc, columns, rows) {
  const w = contentWidth(doc);
  const widths = columns.map((c) => c.width * w);
  drawHeader(doc, columns, widths);

  for (const row of rows) {
    const x0 = left(doc);

    if (row.group) {
      doc.font("Helvetica-Bold").fontSize(8);
      const h = doc.heightOfString(row.group, { width: w - CELL_X * 2 }) + mm(2.4);
      if (doc.y + h > pageBottom(doc)) { doc.addPage(); drawHeader(doc, columns, widths); }
      const top = doc.y;
      doc.rect(x0, top, w, h).fill(FILL);
      doc.rect(x0, top, w, h).lineWidth(HAIR).strokeColor(LINE).stroke();
      doc.fillColor(LABEL).font("Helvetica-Bold").fontSize(8)
        .text(row.group.toUpperCase(), x0 + CELL_X, top + mm(1.2), {
          width: w - CELL_X * 2, characterSpacing: 0.5,
        });
      doc.y = top + h;
      doc.x = x0;
      continue;
    }

    const cells = row.cells;
    const h = measureRow(doc, cells, widths);
    // A row taller than a whole page cannot be kept intact; let it start fresh
    // rather than straddle the header.
    if (doc.y + h > pageBottom(doc)) { doc.addPage(); drawHeader(doc, columns, widths); }

    const top = doc.y;
    let x = x0;
    cells.forEach((c, i) => {
      doc.rect(x, top, widths[i], h).lineWidth(HAIR).strokeColor(LINE).stroke();
      if (c && (c.text || c.mark || c.box)) {
        let tx = x + CELL_X;
        if (c.box) emptyBox(doc, tx, top + CELL_Y, mm(4));
        if (c.mark) {
          statusMark(doc, c.mark, tx, top + CELL_Y + 1);
          tx += MARK_W;
        }
        if (c.text) {
          doc.font(c.italic ? "Helvetica-Oblique" : "Helvetica").fontSize(9)
            .fillColor(c.color || INK)
            .text(c.text, tx, top + CELL_Y, { width: cellInnerWidth(widths[i], c) });
        }
      }
      x += widths[i];
    });
    doc.y = top + h;
    doc.x = x0;
  }
  doc.y += mm(1);
}

// The height writeinList() will occupy. Must mirror its row math: twoColumns()
// reserves against this, and an underestimate lets a column split across pages.
function writeinHeight(doc, items, emptyLines, w, numbered) {
  const padL = mm(2);
  const numW = numbered ? mm(6) : 0;
  const innerW = w - padL - numW;
  const list = (items && items.length) ? items : [];
  let h = 0;
  for (const it of list) {
    const text = typeof it === "string" ? it : it.task;
    const reason = typeof it === "string" ? "" : it.reason;
    doc.font("Helvetica").fontSize(9);
    const th = doc.heightOfString(text, { width: innerW });
    let rh = 0;
    if (reason) {
      doc.font("Helvetica-Oblique").fontSize(8);
      rh = doc.heightOfString(reason, { width: innerW }) + 1;
    }
    h += Math.max(th + rh + mm(2.4), WRITEIN_H);
  }
  return h + Math.max(0, emptyLines - list.length) * WRITEIN_H;
}

// Heading rule + hint, at a given column width.
function headingHeight(doc, title, hintText, w) {
  doc.font("Helvetica-Bold").fontSize(10);
  const t = doc.heightOfString(title.toUpperCase(), { width: w, characterSpacing: 0.9 });
  doc.font("Helvetica").fontSize(8.5);
  const h = doc.heightOfString(hintText, { width: w });
  return t + mm(2) + h + mm(2);
}

// ---- write-in lists ------------------------------------------------------
// One item per ruled line. Items carrying a reason get a second, quieter line
// beneath, and the rule moves down to contain both.
function writeinList(doc, items, emptyLines, opts = {}) {
  const x = opts.x ?? left(doc);
  const w = opts.w ?? contentWidth(doc);
  const numbered = !!opts.numbered;
  const padL = mm(2);
  const numW = numbered ? mm(6) : 0;

  const list = (items && items.length) ? items : [];
  list.forEach((it, i) => {
    const text = typeof it === "string" ? it : it.task;
    const reason = typeof it === "string" ? "" : it.reason;
    const innerW = w - padL - numW;

    doc.font("Helvetica").fontSize(9);
    const th = doc.heightOfString(text, { width: innerW });
    let rh = 0;
    if (reason) {
      doc.font("Helvetica-Oblique").fontSize(8);
      rh = doc.heightOfString(reason, { width: innerW }) + 1;
    }
    const h = Math.max(th + rh + mm(2.4), WRITEIN_H);
    ensureSpace(doc, h);

    const top = doc.y;
    if (numbered) {
      doc.font("Helvetica").fontSize(9).fillColor(EXAMPLE)
        .text(`${i + 1}.`, x + padL, top + mm(1.2), { width: numW, lineBreak: false });
    }
    doc.font("Helvetica").fontSize(9).fillColor(INK)
      .text(text, x + padL + numW, top + mm(1.2), { width: innerW });
    if (reason) {
      doc.font("Helvetica-Oblique").fontSize(8).fillColor(HINT)
        .text(reason, x + padL + numW, top + mm(1.2) + th + 1, { width: innerW });
    }
    const ruleY = top + h;
    doc.moveTo(x, ruleY).lineTo(x + w, ruleY).lineWidth(HAIR).strokeColor(LINE).stroke();
    doc.y = ruleY;
  });

  for (let i = list.length; i < emptyLines; i++) {
    ensureSpace(doc, WRITEIN_H);
    const top = doc.y;
    if (numbered) {
      doc.font("Helvetica").fontSize(9).fillColor(EXAMPLE)
        .text(`${i + 1}.`, x + padL, top + mm(1.2), { width: numW, lineBreak: false });
    }
    const ruleY = top + WRITEIN_H;
    doc.moveTo(x, ruleY).lineTo(x + w, ruleY).lineWidth(HAIR).strokeColor(LINE).stroke();
    doc.y = ruleY;
  }
  doc.x = left(doc);
}

function notesLines(doc, items, emptyLines) {
  const x = left(doc);
  const w = contentWidth(doc);
  const list = (items && items.length) ? items : [];
  for (const it of list) {
    doc.font("Helvetica").fontSize(9);
    const th = doc.heightOfString(it, { width: w - mm(2) });
    const h = Math.max(th + mm(2.4), NOTES_H);
    ensureSpace(doc, h);
    const top = doc.y;
    doc.fillColor(INK).text(it, x + mm(2), top + mm(1.2), { width: w - mm(2) });
    const ruleY = top + h;
    doc.moveTo(x, ruleY).lineTo(x + w, ruleY).lineWidth(HAIR).strokeColor(LINE).stroke();
    doc.y = ruleY;
  }
  for (let i = list.length; i < emptyLines; i++) {
    ensureSpace(doc, NOTES_H);
    const ruleY = doc.y + NOTES_H;
    doc.moveTo(x, ruleY).lineTo(x + w, ruleY).lineWidth(HAIR).strokeColor(LINE).stroke();
    doc.y = ruleY;
  }
  doc.x = x;
}

// Three boxes, one ticked. On a blank form none is.
function statusPicker(doc, selected) {
  const x0 = left(doc);
  ensureSpace(doc, mm(8));
  const top = doc.y + mm(2);
  const box = mm(4);
  let x = x0;
  for (const [label, color] of Object.entries(OVERALL)) {
    const chosen = label === selected;
    emptyBox(doc, x, top, box);
    if (chosen) {
      doc.save().lineWidth(1.4).strokeColor(INK)
        .moveTo(x + 2, top + box / 2).lineTo(x + box / 2, top + box - 2.4)
        .lineTo(x + box - 1.8, top + 2).stroke().restore();
    }
    dot(doc, color, x + box + mm(2), top + 1.5, 3.6);
    doc.font(chosen ? "Helvetica-Bold" : "Helvetica").fontSize(9.5).fillColor(chosen ? INK : MUTED)
      .text(label, x + box + mm(2) + 9 + mm(1.5), top + 1, { lineBreak: false });
    x += box + mm(2) + 9 + mm(1.5) + doc.widthOfString(label) + mm(6);
  }
  doc.y = top + mm(6);
  doc.x = x0;
}

function legend(doc, entries) {
  const x0 = left(doc);
  const w = contentWidth(doc);
  const colW = w / 2;
  const rowH = mm(4.5);
  doc.y += mm(2.5);
  // Same trap as fieldsGrid: doc.text() moves doc.y, so pin the row's top.
  let rowTop = doc.y;
  entries.forEach(([draw, text], i) => {
    const col = i % 2;
    if (col === 0) {
      ensureSpace(doc, rowH);
      rowTop = doc.y;
    }
    const x = x0 + col * colW;
    draw(doc, x, rowTop + 1);
    doc.font("Helvetica").fontSize(9).fillColor(INK)
      .text(text, x + mm(6), rowTop, { width: colW - mm(6), lineBreak: false });
    doc.y = (col === 1 || i === entries.length - 1) ? rowTop + rowH : rowTop;
  });
  doc.x = x0;
}

// The template's footer sits after the content, not pinned to the page bottom.
function footer(doc, note) {
  const x = left(doc);
  const w = contentWidth(doc);
  ensureSpace(doc, mm(10));
  doc.y += mm(5);
  const y = doc.y;
  doc.moveTo(x, y).lineTo(x + w, y).lineWidth(HAIR).strokeColor(LINE).stroke();
  doc.font("Helvetica").fontSize(8).fillColor(EXAMPLE)
    .text(note, x, y + mm(2), { width: w, align: "center" });
}

function startDoc(outPath, title, author) {
  const doc = new PDFDocument({
    size: "A4",
    margins: { top: MARGIN_Y, bottom: MARGIN_Y, left: MARGIN_X, right: MARGIN_X },
    info: { Title: title, Author: author },
  });
  const stream = createWriteStream(outPath);
  doc.pipe(stream);
  return { doc, done: new Promise((res, rej) => { stream.on("finish", res); stream.on("error", rej); }) };
}

// Four fields, so the 2-column grid closes into a 2×2 block as the template
// draws it. Position rides with the name rather than claiming a fifth cell and
// stranding Sprint alone on a row of its own.
function headerFields(data) {
  return [
    ["Project", data.project],
    ["Developer", data.position ? `${data.display} — ${data.position}` : data.display],
    ["Date", data.date],
    ["Sprint / Version", data.sprint],
  ];
}

const TIME_FIELDS = [
  ["Planning", "planning"],
  ["Development", "development"],
  ["Testing", "testing"],
  ["Bug Fixes", "bugFixes"],
  ["Meetings", "meetings"],
  ["Total Hours", "total"],
];

// ---- public renderers ----------------------------------------------------
export async function renderChecklist(data, outPath) {
  const title = `${data.sortName} - ${data.date}`;
  const { doc, done } = startDoc(outPath, title, data.sortName);

  titleBlock(doc, "Development Checklist",
    "Fill this in before you start working. It is your plan for the day or sprint.");

  calloutBox(doc, "How to use this page", [
    "Write the project name, your name, the date, and the sprint or version at the top.",
    "List every task you plan to do. Give each one a priority: High, Medium, or Low.",
    "Leave the Status column empty for now. Update it as you work.",
    "Write down what you want to achieve (Goals) and what you will hand over (Deliverables).",
  ]);

  fieldsGrid(doc, headerFields(data));

  sectionHeading(doc, "Planned Tasks");
  hint(doc, "The work you intend to complete.");
  const tasks = data.tasks || [];
  // The status box is left open on purpose: a checklist records the plan, and
  // the developer ticks it as the day goes.
  const rows = tasks.map((t) => ({
    cells: [
      { box: true },
      { text: t.priority || "", color: PRIORITY[t.priority] || INK },
      { text: t.task },
      { text: "" },
    ],
  }));
  for (let i = tasks.length; i < 6; i++) {
    rows.push({ cells: [{ box: true }, { text: "" }, { text: "" }, { text: "" }] });
  }
  table(doc, [
    { header: "Status", width: 0.16 },
    { header: "Priority", width: 0.16 },
    { header: "Task", width: 0.38 },
    { header: "Notes", width: 0.30 },
  ], rows);

  legend(doc, [
    [(d, x, y) => emptyBox(d, x, y, mm(3.5)), "Not Started — not begun yet"],
    [(d, x, y) => dot(d, STATUS["Partial"], x, y, 4.5), "In Progress — being worked on"],
    [(d, x, y) => statusMark(d, "Completed", x, y), "Completed — finished and working"],
    [(d, x, y) => { d.rect(x, y, 3, 9).fill(BAR); d.rect(x + 5, y, 3, 9).fill(BAR); }, "On Hold — paused for now"],
    [(d, x, y) => statusMark(d, "Not Done", x, y), "Cancelled — no longer needed"],
  ]);

  sectionHeading(doc, "Goals");
  hint(doc, "What should be true by the end of this sprint? Write outcomes, not tasks.");
  writeinList(doc, data.goals, 3);

  sectionHeading(doc, "Expected Deliverables");
  hint(doc, "The finished things you will hand over — a working page, a report, a fixed bug.");
  writeinList(doc, data.deliverables, 3);

  if (data.notes && data.notes.length) {
    sectionHeading(doc, "Notes");
    hint(doc, "Extra context, reminders, or decisions for this plan.");
    writeinList(doc, data.notes, 0);
  }

  footer(doc, "Development Checklist · Fill in before work begins");
  doc.end();
  await done;
  return outPath;
}

export async function renderWorklog(data, outPath) {
  const title = `${data.sortName} - ${data.date}`;
  const { doc, done } = startDoc(outPath, title, data.sortName);

  const groups = data.checklistCompletion || [];
  const commits = data.commits || [];
  const s = data.summary;
  const has = (v) => (Array.isArray(v) ? v.length > 0 : !!v);

  // Nothing to report anywhere: fall back to the blank form, exactly as the
  // template ships it. Anything else is a record, and a record does not print
  // headings over empty space.
  const blank = !has(commits) && !has(groups) && !has(data.additionalTasks) &&
    !has(data.notCompleted) && !has(data.blockers) && !has(data.nextPriorities) &&
    !has(data.overallStatus) && !has(data.notes) &&
    !Object.keys(data.timeSpent || {}).length;

  titleBlock(doc, "Development Worklog",
    "Fill this in at the end of the day or sprint. It is the full record of what actually happened.");

  if (blank) {
    calloutBox(doc, "How to use this page", [
      "Open your Development Checklist and copy each planned task into the first table.",
      "Mark what got done, what was only partly done, and what was not done.",
      "Add any extra work you did that was not on the original plan.",
      "Record anything that is blocking you, then list what you will do next.",
    ]);
  } else {
    const provenance = [];
    if (data.checklistSource) provenance.push(`Reconciled against ${data.checklistSource}.`);
    provenance.push("Each status was verified against the repository, not inferred from commit messages. The Result column is the evidence.");
    if (commits.length) {
      provenance.push(data.commitsAreToday
        ? `Work Completed Today lists ${commits.length} commit${commits.length === 1 ? "" : "s"} collected from git.`
        : "No commits today — the commits listed are the most recent, not today's.");
    }
    calloutBox(doc, "How to read this page", provenance, { numbered: false });
  }

  fieldsGrid(doc, headerFields(data));

  if (has(commits)) {
    sectionHeading(doc, "Work Completed Today");
    hint(doc, data.commitsAreToday
      ? "Collected automatically from your git commits today."
      : "No commits today — showing your most recent commits instead.");
    writeinList(doc, commits, 0);
  } else if (blank) {
    sectionHeading(doc, "Work Completed Today");
    hint(doc, "No git commits were found. Write what you worked on below.");
    writeinList(doc, [], 4);
  }

  // Sections with nothing to say are dropped, and the survivors renumber to
  // close the gap: a worklog that jumps from 3 to 6 reads like a page is gone.
  let n = 0;
  const heading = (t, h) => { n++; sectionHeading(doc, `${n}. ${t}`); hint(doc, h); };

  if (has(groups) || blank) {
    heading("Checklist Completion",
      "Every task from your checklist, and how it ended. Completed, Partial, or Not Done.");
    const rows = [];
    for (const g of groups) {
      if (g.group) rows.push({ group: g.group });
      for (const it of g.items || []) {
        rows.push({
          cells: [
            { text: it.task },
            { text: it.status, mark: it.status, color: STATUS[it.status] || INK },
            { text: it.evidence, italic: true, color: HINT },
          ],
        });
      }
    }
    if (blank) for (let i = 0; i < 7; i++) rows.push({ cells: [{ text: "" }, { text: "" }, { text: "" }] });
    table(doc, [
      { header: "Planned Task", width: 0.38 },
      { header: "Status", width: 0.24 },
      { header: "Result", width: 0.38 },
    ], rows);
  }

  if (has(data.additionalTasks) || blank) {
    heading("Additional Tasks Completed",
      "Useful work you did that was not on the original checklist. This work still counts.");
    writeinList(doc, data.additionalTasks, blank ? 6 : 0);
  }

  if (blank) doc.addPage();

  if (s || blank) {
    heading("Summary of Work Completed", "The numbers at a glance, derived from the statuses above.");
    // Four fields, as the template draws them. "Not done" is omitted rather
    // than stranding a fifth cell: "3 of 5" less the partials already says it.
    fieldsGrid(doc, s ? [
      ["Planned tasks completed", `${s.completed} of ${s.planned}`],
      ["Planned tasks partially done", String(s.partial)],
      ["Additional tasks completed", String(s.additional)],
      ["Overall progress (%)", `${s.progress}%`],
    ] : [
      ["Planned tasks completed", ""],
      ["Planned tasks partially done", ""],
      ["Additional tasks completed", ""],
      ["Overall progress (%)", ""],
    ]);
  }

  if (has(data.notCompleted) || blank) {
    heading("Tasks Not Completed",
      "Give the honest reason. “Waiting on someone else” is a perfectly valid reason.");
    const rows = (data.notCompleted || []).map((i) => ({
      cells: [{ text: i.task }, { text: i.reason, italic: !!i.reason, color: i.reason ? HINT : INK }],
    }));
    if (blank) for (let i = 0; i < 4; i++) rows.push({ cells: [{ text: "" }, { text: "" }] });
    table(doc, [
      { header: "Task", width: 0.40 },
      { header: "Reason", width: 0.60 },
    ], rows);
  }

  // Blockers and Next Priorities sit abreast, as in the template. Paired only
  // when both are present and the taller column fits a page whole — the row is
  // `break-inside: avoid`, so a column that would split has to be stacked
  // full-width instead. A lone section also takes the full width rather than
  // leaving half the row empty.
  const showBlockers = has(data.blockers) || blank;
  const showNext = has(data.nextPriorities) || blank;
  const B_HINT = "Things outside your control that are slowing the work down.";
  const N_HINT = "What you will pick up next, most important first.";
  const fills = blank ? 4 : 0;

  let paired = false;
  let reserve = 0;
  if (showBlockers && showNext) {
    const colW = (contentWidth(doc) - mm(8)) / 2;
    const bH = headingHeight(doc, "Blockers", B_HINT, colW) +
      writeinHeight(doc, data.blockers, fills, colW, false);
    const nH = headingHeight(doc, "Next Priorities", N_HINT, colW) +
      writeinHeight(doc, data.nextPriorities, fills, colW, true);
    reserve = Math.max(bH, nH);
    const pageH = doc.page.height - doc.page.margins.top - doc.page.margins.bottom;
    paired = reserve <= pageH;
  }

  if (paired) {
    twoColumns(doc, (x, w) => {
      sectionHeading(doc, `${++n}. Blockers`, x, w, { lead: false });
      hint(doc, B_HINT, x, w);
      writeinList(doc, data.blockers, fills, { x, w });
    }, (x, w) => {
      sectionHeading(doc, `${++n}. Next Priorities`, x, w, { lead: false });
      hint(doc, N_HINT, x, w);
      writeinList(doc, data.nextPriorities, fills, { x, w, numbered: true });
    }, reserve);
  } else {
    if (showBlockers) {
      heading("Blockers", B_HINT);
      writeinList(doc, data.blockers, fills);
    }
    if (showNext) {
      heading("Next Priorities", N_HINT);
      writeinList(doc, data.nextPriorities, fills, { numbered: true });
    }
  }

  // Always printed. devlog cannot time you, so untracked hours become ruled
  // lines to fill in by hand — which is what the section is for.
  {
    const t = data.timeSpent || {};
    heading("Time Spent", "Roughly how many hours went where. Estimates are fine.");
    fieldsGrid(doc, TIME_FIELDS.map(([label, key]) => [label, t[key] ? String(t[key]) : ""]));
  }

  if (has(data.overallStatus) || blank) {
    heading("Overall Status",
      "Tick one. Be realistic — an early warning is far more useful than a late surprise.");
    statusPicker(doc, data.overallStatus);
  }

  if (has(data.notes) || blank) {
    heading("Notes", "Anything else the team or the client should know.");
    notesLines(doc, data.notes, blank ? 3 : 0);
  }

  footer(doc, blank
    ? "Development Worklog · Fill in at the end of the working session"
    : "Development Worklog · Reconciled against the day's checklist · Review before sharing");
  doc.end();
  await done;
  return outPath;
}
