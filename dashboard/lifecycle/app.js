"use strict";

const $ = (selector) => document.querySelector(selector);
const filters = $("#filters");
const panel = $("#record-panel");
const technical = document.body.hasAttribute("data-technical");
const teams = { SIEM: "이재원", xCon: "조준현" };
const stages = technical ? technicalStatus.states : [];
const filterColumns = technical
  ? [["purpose", "제품 구분"], ["category", "기술 담당자"], ["status", "진행 상태"]]
  : [["purpose", "컨텐츠 목적"], ["category", "컨텐츠 종류"], ["status", "상태"]];
const technicalColumns = ["컨텐츠 제목", "제품 구분", "기술 담당자", "진행 상태", "예정 발행일", "실제 발행일", "URL", "더 보기"];
const valueOf = (row, column) => row.values[columns.indexOf(column)] || "";
const stateOf = (row) => technicalStatus.resolve(valueOf(row, "진행 상태"), valueOf(row, "상태"));
const inView = (row) => !view || (technical
  ? valueOf(row, "제품 구분") === view && valueOf(row, "기술 담당자") === teams[view]
  : valueOf(row, "컨텐츠 목적") === view);
const labelFor = (column) => technical
  ? ({ "생성일시": "작성일", "예정 발행일": "발행 예정일", "컨텐츠 제목": "콘텐츠 제목", URL: "발행 링크", "실제 발행일": "실제 발행일" }[column] || column)
  : column;
const tagColumns = ["상태", "컨텐츠 목적", "컨텐츠 종류", "중요도", "협업 필요사항", "제품 구분", "진행 상태", "검수 상태", "발행 상태"];
let columns = [];
let rows = [];
let revision = null;
let canWrite = false;
let canReview = false;
const reviewerStages = ["검토 중", "수정 필요", "검토 완료"];
let editing = null;
let busy = false;
let sort = null;
let view = "";
let sheetLibrary;
const groupState = new Map();

function element(tag, text) {
  const result = document.createElement(tag);
  result.textContent = text;
  return result;
}

function dateKey(value) {
  const match = value.match(/^(\d{4})[-년]\s*(\d{1,2})[-월]\s*(\d{1,2})/);
  return match ? [match[1], match[2].padStart(2, "0"), match[3].padStart(2, "0")].join("-") : "";
}

function options(column) {
  return [...new Set(rows.map((row) => row.values[columns.indexOf(column)]).filter(Boolean))]
    .sort((left, right) => left.localeCompare(right, "ko"));
}

function selectedRows() {
  const fields = filters.elements;
  const query = fields.query.value.trim().toLocaleLowerCase();
  const matches = rows.filter(inView).filter((row) => {
    const { values } = row;
    for (const [name, column] of filterColumns) {
      const value = technical && name === "status" ? stateOf(row) || "미분류" : valueOf(row, column);
      if (fields[name].value && value !== fields[name].value) return false;
    }
    const searchable = technical ? [values[0], values[columns.indexOf("핵심 키워드")]] : values;
    if (query && !searchable.some((value) => value.toLocaleLowerCase().includes(query))) return false;
    if (!fields.from.value && !fields.to.value) return true;
    const date = dateKey(values[columns.indexOf(fields.dateColumn.value)]);
    return date && (!fields.from.value || date >= fields.from.value) &&
      (!fields.to.value || date <= fields.to.value);
  });
  if (!sort) return matches;
  return matches.sort((a, b) => {
    const byStatus = technical && columns[sort.index] === "진행 상태";
    const left = byStatus ? stateOf(a) : a.values[sort.index];
    const right = byStatus ? stateOf(b) : b.values[sort.index];
    const dateColumn = columns[sort.index].includes("일");
    const comparison = dateColumn
      ? (dateKey(left) || left).localeCompare(dateKey(right) || right)
      : left.localeCompare(right, "ko", { numeric: true });
    return sort.direction * comparison;
  });
}

function link(value) {
  try {
    const url = new URL(value);
    if (!["https:", "http:"].includes(url.protocol)) return null;
    const anchor = element("a", "링크 열기");
    anchor.href = url.href;
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
    return anchor;
  } catch {
    return null;
  }
}

function render() {
  const selected = selectedRows();
  $("#count").textContent = selected.length + " / " + rows.length + "건";
  $("#export-csv").disabled = $("#export-excel").disabled = !selected.length;
  const summary = $("#technical-summary");
  if (summary) {
    const tabRows = rows.filter(inView);
    summary.replaceChildren(...["전체 콘텐츠", ...stages].map((stage, index) =>
      element("span", stage + " " + (index ? tabRows.filter((row) => stateOf(row) === stage).length : tabRows.length) + "건")));
  }
  const displayed = technical ? technicalColumns : columns;
  const heading = element("tr", "");
  displayed.forEach((column) => {
    const index = columns.indexOf(column);
    const cell = element("th", "");
    cell.scope = "col";
    if (index < 0) { cell.textContent = column; heading.append(cell); return; }
    const current = sort?.index === index;
    if (current) cell.setAttribute("aria-sort", sort.direction === 1 ? "ascending" : "descending");
    const button = element("button", labelFor(column) + (current ? (sort.direction === 1 ? " ↑" : " ↓") : ""));
    button.className = "btn btn-ghost btn-sm";
    button.onclick = () => {
      sort = { index, direction: current ? -sort.direction : 1 };
      render();
      $("th[aria-sort] button")?.focus();
    };
    cell.append(button);
    heading.append(cell);
  });
  $("thead").replaceChildren(heading);
  const body = document.createDocumentFragment();
  const colors = new Map(tagColumns.map((column) => [column, options(column)]));
  const rendered = new Map();
  for (const row of selected) {
    const tr = element("tr", "");
    displayed.forEach((column) => {
      const index = columns.indexOf(column);
      const value = column === "진행 상태" && technical ? stateOf(row) : row.values[index];
      const cell = element("td", "");
      let item = element("span", value || (technical && column === "제품 구분" ? "미분류" : "—"));
      item.title = value;
      if (column === "더 보기") {
        item = element("button", "⋯");
        item.className = "btn btn-ghost";
        item.setAttribute("aria-label", row.values[0] + " 상세 보기");
        item.onclick = () => openRecord(row);
      } else if (index === 0) {
        item = element("button", value);
        item.className = "record-link";
        item.onclick = () => openRecord(row);
      } else if (technical && column === "진행 상태" &&
          (canWrite || (canReview && ["검토 요청", ...reviewerStages].includes(value)))) {
        item = stageSelect(value, canWrite ? stages : [...new Set([value, ...reviewerStages])]);
        item.setAttribute("aria-label", row.values[0] + " 진행 상태");
        item.onchange = async () => {
          const next = rows.map((entry) => {
            if (entry.id !== row.id) return entry;
            const values = [...entry.values];
            values[index] = item.value;
            return { ...entry, values, originalProgress: entry.originalProgress ?? valueOf(entry, "진행 상태") };
          });
          item.disabled = true;
          if (!(await save(next, "진행 상태를 저장했습니다."))) item.value = value;
          item.disabled = false;
        };
      } else if (technical && column === "진행 상태") {
        item = statusTag(value);
      } else if (["URL", "원고 및 참고 자료 링크"].includes(column)) {
        item = link(value) || item;
      } else if (value && colors.has(column)) {
        item.className = "lifecycle-tag";
        item.dataset.tone = colors.get(column).indexOf(value) % 4;
      }
      cell.append(item);
      tr.append(cell);
    });
    tr.onclick = (event) => { if (!event.target.closest("a,button,select")) openRecord(row); };
    if (technical) rendered.set(row, tr);
    else body.append(tr);
  }
  if (technical && selected.length) {
    for (const group of [...stages, "미분류"]) {
      const members = selected.filter((row) => (stateOf(row) || "미분류") === group);
      if (!members.length) continue;
      const heading = element("tr", "");
      heading.className = "article-group";
      const cell = element("td", "");
      cell.colSpan = displayed.length;
      const button = element("button", "");
      const caret = element("span", "▾");
      caret.setAttribute("aria-hidden", "true");
      button.append(caret, statusTag(group), element("small", members.length + "건"));
      button.className = "btn btn-ghost";
      const setOpen = (open) => {
        button.setAttribute("aria-expanded", String(open));
        caret.textContent = open ? "▾" : "▸";
        for (const row of members) rendered.get(row).hidden = !open;
      };
      setOpen(groupState.get(group) ?? true);
      button.onclick = () => {
        const open = button.getAttribute("aria-expanded") !== "true";
        groupState.set(group, open);
        setOpen(open);
      };
      cell.append(button);
      heading.append(cell);
      body.append(heading, ...members.map((row) => rendered.get(row)));
    }
  }
  if (!selected.length) {
    const tr = element("tr", "");
    const cell = element("td", "조건에 맞는 항목이 없습니다.");
    cell.colSpan = displayed.length;
    tr.append(cell);
    body.append(tr);
  }
  $("tbody").replaceChildren(body);
}

function refreshFilters() {
  for (const [name, column] of filterColumns) {
    const select = filters.elements[name];
    const previous = select.value;
    select.replaceChildren(new Option("전체", ""), ...(technical && name === "status" ? [...stages, "미분류"] : options(column)).map((value) => new Option(value)));
    if ([...select.options].some((option) => option.value === previous)) select.value = previous;
  }
  const purposes = technical ? Object.keys(teams) : options("컨텐츠 목적");
  if (!purposes.includes(view)) view = "";
  $("#views").replaceChildren(...["", ...purposes].map((purpose) => {
    const button = element("button", purpose || (technical ? "전체 콘텐츠" : "전체 보기"));
    button.className = "btn btn-ghost";
    if (technical) button.append(element("small", purpose ? teams[purpose] + " 팀장" : "모든 제품"));
    button.setAttribute("aria-pressed", String(view === purpose));
    button.onclick = () => {
      view = purpose;
      filters.elements.purpose.value = "";
      refreshFilters();
      render();
      [...$("#views").children].find((item) => item.getAttribute("aria-pressed") === "true")?.focus();
    };
    return button;
  }));
}

function statusTag(value) {
  const tag = element("span", value || "미분류");
  tag.className = "technical-status";
  tag.dataset.status = value;
  return tag;
}

function stageSelect(value, allowed = stages) {
  const select = element("select", "");
  select.className = "technical-status inline-status";
  if (!value) select.append(new Option("미분류", ""));
  select.append(...allowed.map((stage) => new Option(stage)));
  select.value = value;
  select.dataset.status = value;
  return select;
}

function openRecord(row) {
  if (technical && !articleEditor.canClose(busy)) return;
  editing = row?.id ?? null;
  $("#panel-title").textContent = row ? "항목 상세" : "신규 항목 추가";
  $("#delete-record").hidden = !row;
  $("#record-actions").hidden = !canWrite;
  $("#panel-feedback").textContent = "";
  $("#record-fields").replaceChildren(...columns.map((column, index) => {
    const label = element("label", labelFor(column));
    const defaults = {
      작성자: "전수연", "제품 구분": view, "기술 담당자": teams[view] || "",
      "진행 상태": "계획 중",
      "생성일시": new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Seoul" }).format(new Date()),
    };
    const value = row ? (technical && column === "진행 상태" ? stateOf(row) : row.values[index]) : (technical ? defaults[column] || "" : "");
    const input = technical && column === "제품 구분" ? element("select", "") : technical && column === "진행 상태"
      ? stageSelect(value)
      : element(["요약", "메모", "비고"].includes(column) ? "textarea" : "input", "");
    if (technical && column === "제품 구분") {
      input.append(new Option("미분류", ""), ...Object.keys(teams).map((name) => new Option(name)));
      input.onchange = () => {
        $("#record-form").elements.namedItem(String(columns.indexOf("기술 담당자"))).value = teams[input.value] || "";
      };
    }
    if (technical && column === "진행 상태") input.addEventListener("change", () => { input.dataset.status = input.value; });
    input.name = String(index);
    input.value = value;
    input.required = index === 0;
    input.readOnly = !canWrite;
    if (input.tagName === "SELECT") input.disabled = !canWrite;
    label.append(input);
    if (["URL", "원고 및 참고 자료 링크"].includes(column)) {
      const anchor = link(value);
      if (anchor) label.append(anchor);
    }
    if (canWrite && input.tagName === "INPUT" && tagColumns.includes(column)) {
      const list = element("datalist", "");
      list.id = "recommend-" + index;
      list.append(...options(column).map((option) => new Option(option)));
      input.setAttribute("list", list.id);
      label.append(list);
    }
    return label;
  }));
  if (technical) {
    const fields = $("#record-fields");
    $("#article-title").replaceChildren(fields.firstElementChild);
    const primary = $("#article-primary");
    primary.replaceChildren();
    for (const column of ["진행 상태", "제품 구분", "기술 담당자"]) {
      primary.append(fields.querySelector('[name="' + columns.indexOf(column) + '"]').closest("label"));
    }
    if (row?.originalProgress && row.originalProgress !== valueOf(row, "진행 상태")) {
      fields.append(element("p", "이전 진행 상태 " + row.originalProgress));
    }
    articleEditor.open(row, canWrite);
  } else panel.showModal();
}

async function request(method, records) {
  const response = await fetch(technical ? "/api/technical" : "/api/lifecycle", {
    method, cache: "no-store",
    ...(method === "PUT" ? {
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ revision, records }),
    } : {}),
  });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data) {
    const message = response.status === 409
      ? "다른 창에서 저장했습니다. 입력 내용을 복사한 뒤 새로고침해 주세요."
      : data?.error || "서버 요청에 실패했습니다.";
    throw new Error(message);
  }
  return data;
}

async function save(next, message) {
  if ((!canWrite && !canReview) || busy) return false;
  busy = true;
  for (const button of document.querySelectorAll("#record-actions button, #import-csv, #add-record, #close-panel")) button.disabled = true;
  const feedback = panel.open && message !== "진행 상태를 저장했습니다." ? $("#panel-feedback") : $("#feedback");
  feedback.textContent = "저장 중입니다.";
  try {
    const result = await request("PUT", next);
    revision = result.revision;
    if (technical && result.notifications) {
      const notices = {
        sent: "검토 알림 메일을 보냈습니다.",
        not_connected: "상태를 저장했습니다. Gmail 연결 전이라 알림은 보내지 않았습니다.",
        no_reviewer: "상태를 저장했습니다. 제품과 기술 담당자를 확인한 뒤 검토를 요청해 주세요.",
        unverified: "상태를 저장했습니다. 메일 발송 결과를 확인하지 못했습니다.",
      };
      $("#review-mail-status").hidden = false;
      $("#review-mail-status").textContent = [...new Set(result.notifications)].map((state) => notices[state]).join(" ");
    }
    rows = next;
    refreshFilters();
    render();
    if (panel.open && !technical) panel.close();
    $("#feedback").textContent = message;
    return true;
  } catch (error) {
    feedback.textContent = error.message;
    return false;
  } finally {
    busy = false;
    for (const button of document.querySelectorAll("#record-actions button, #import-csv, #add-record, #close-panel")) button.disabled = false;
  }
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  let closed = false;
  text = text.replace(/^\uFEFF/, "");
  for (let index = 0; index < text.length; index++) {
    const ch = text[index];
    if (quoted) {
      if (ch === '"' && text[index + 1] === '"') {
        field += '"';
        index++;
      } else if (ch === '"') {
        quoted = false;
        closed = true;
      } else field += ch;
    } else if (ch === "," || ch === "\n" || ch === "\r") {
      row.push(field);
      field = "";
      closed = false;
      if (ch !== ",") {
        if (ch === "\r" && text[index + 1] === "\n") index++;
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else if (closed || (ch === '"' && field)) {
      throw new Error("CSV의 따옴표 형식이 올바르지 않습니다.");
    } else if (ch === '"') quoted = true;
    else field += ch;
  }
  if (quoted) throw new Error("CSV에 닫히지 않은 따옴표가 있습니다.");
  row.push(field);
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

async function importCsv(file) {
  try {
    const [headers, ...records] = parseCsv(await file.text());
    const positions = columns.map((column) => headers?.indexOf(column) ?? -1);
    if (headers?.length !== columns.length || positions.includes(-1)) {
      throw new Error("Notion CSV에 원본 속성 14개가 모두 있어야 합니다.");
    }
    if (records.some((row) => row.length !== headers.length || !row[positions[0]].trim())) {
      throw new Error("열 개수 또는 컨텐츠 제목이 비어 있는 행을 확인해 주세요.");
    }
    const existing = new Set(rows.map((row) => JSON.stringify(row.values)));
    const additions = [];
    for (const row of records) {
      const values = positions.map((position) => row[position]);
      const key = JSON.stringify(values);
      if (!existing.has(key)) additions.push({ id: crypto.randomUUID(), values });
      existing.add(key);
    }
    if (!additions.length) {
      $("#feedback").textContent = "추가할 새 항목이 없습니다.";
      return;
    }
    await save([...rows, ...additions], additions.length + "개 항목을 가져왔습니다.");
  } catch (error) {
    $("#feedback").textContent = error.message;
  }
}

const exportName = technical ? "기술-콘텐츠-관리" : "콘텐츠-수명주기";
const exportRows = () => [columns, ...selectedRows().map((row) => technical
  ? row.values.map((value, index) => columns[index] === "진행 상태" ? stateOf(row) || value : value)
  : row.values)];
function exportCsv() {
  const quote = (value) => {
    const safe = /^[\t\r\n]|^\s*[=+@-]/.test(value) ? "'" + value : value;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const csv = "\uFEFF" + exportRows().map((row) => row.map(quote).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const anchor = element("a", "");
  anchor.href = url;
  anchor.download = exportName + ".csv";
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function exportExcel() {
  const values = exportRows();
  try {
    sheetLibrary ||= new Promise((resolve, reject) => {
      const script = element("script", "");
      script.src = "https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.full.min.js";
      script.onload = () => window.XLSX ? resolve(window.XLSX) : reject();
      script.onerror = reject;
      document.head.append(script);
    });
    const XLSX = await sheetLibrary;
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(values), exportName);
    XLSX.writeFile(book, exportName + ".xlsx");
  } catch {
    sheetLibrary = null;
    $("#feedback").textContent = "Excel 도구를 불러오지 못했습니다. 잠시 뒤 다시 시도해 주세요.";
  }
}

async function initialize() {
  try {
    const data = await request("GET");
    ({ columns, revision, canWrite } = data);
    canReview = data.canReview === true;
    rows = data.records;
    if (technical && canWrite && data.reviewMailConfigured) {
      $("#review-mail-status").hidden = false;
      $("#review-mail-status").textContent = "검토 알림 메일 · 설정 확인됨";
    }
    if (technical && canWrite && !data.reviewMailConfigured) {
      $("#review-mail-status").hidden = false;
      $("#review-mail-status").textContent = ({
        url_missing: "Gmail 연결 대기 · Netlify Functions에서 REVIEW_MAIL_WEBHOOK_URL을 읽을 수 없습니다.",
        url_format: "Gmail 연결 대기 · URL을 Apps Script 배포 관리의 /exec 웹 앱 URL로 입력해 주세요.",
        secret_missing: "Gmail 연결 대기 · Netlify Functions에서 REVIEW_MAIL_WEBHOOK_SECRET을 읽을 수 없습니다.",
        secret_length: "Gmail 연결 대기 · 비밀값은 32자 이상이어야 합니다.",
      })[data.reviewMailSetup] || "Gmail 연결 대기 · Netlify 환경변수를 확인해 주세요.";
    }
    refreshFilters();
    render();
    $("#feedback").textContent = canWrite ? "" : canReview ? "검토자 · 목록에서 담당 원고의 검토 상태를 변경할 수 있습니다." : "읽기 전용";
    $("#add-record").hidden = !canWrite;
    $("#import-technical").hidden = !canWrite;
    $("#import-csv").hidden = technical || !canWrite;
  } catch (error) {
    $("#feedback").textContent = error.message;
    $("#technical-login").hidden = false;
  }
}

filters.onsubmit = (event) => event.preventDefault();
filters.oninput = (event) => {
  if (event.target.name === "purpose" && view) {
    view = "";
    refreshFilters();
  }
  render();
};
filters.onreset = () => setTimeout(() => { sort = null; view = ""; refreshFilters(); render(); }, 0);
$("#add-record").onclick = () => openRecord();
$("#close-panel").onclick = () => { if (technical) articleEditor.close(busy); else panel.close(); };
panel.oncancel = (event) => { if (busy) event.preventDefault(); };
$("#record-form").onsubmit = async (event) => {
  event.preventDefault();
  const values = columns.map((_, index) => event.currentTarget.elements.namedItem(String(index)).value);
  if (!values[0].trim()) {
    $("#panel-feedback").textContent = "컨텐츠 제목을 입력해 주세요.";
    return;
  }
  if (technical) {
    const titleKey = (title) => title.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
    if (rows.some((row) => row.id !== editing && titleKey(row.values[0]) === titleKey(values[0]))) {
      $("#panel-feedback").textContent = "같은 제목의 콘텐츠가 이미 등록되어 있습니다.";
      return;
    }
  }
  if (busy) {
    if (technical) articleEditor.retry();
    return;
  }
  const existing = rows.find((row) => row.id === editing);
  if (technical && existing && values[columns.indexOf("진행 상태")] === stateOf(existing)) {
    values[columns.indexOf("진행 상태")] = valueOf(existing, "진행 상태");
  }
  const id = editing || crypto.randomUUID();
  const stamp = technical ? articleEditor.snapshot() : null;
  const fields = stamp ? { ...stamp.data, savedAt: new Date().toISOString() } : {};
  const next = editing
    ? rows.map((row) => row.id === editing ? { ...row, values, ...fields, ...(technical ? { originalProgress: row.originalProgress ?? valueOf(row, "진행 상태") } : {}) } : row)
    : [...rows, { id, values, ...fields }];
  if (await save(next, "항목을 저장했습니다.") && technical) {
    editing = id;
    $("#delete-record").hidden = false;
    articleEditor.saved(stamp.version, fields.savedAt, fields.articleHtml);
  }
};
$("#delete-record").onclick = () => {
  if (editing && confirm("이 항목을 삭제할까요?")) {
    void save(rows.filter((row) => row.id !== editing), "항목을 삭제했습니다.").then((ok) => { if (ok && technical) articleEditor.close(false, true); });
  }
};
$("#import-csv").onclick = () => $("#import-file").click();
$("#import-file").onchange = (event) => {
  const file = event.target.files[0];
  event.target.value = "";
  if (file) void importCsv(file);
};
$("#export-csv").onclick = exportCsv;
$("#export-excel").onclick = exportExcel;
$("#export-csv").disabled = $("#export-excel").disabled = true;
if (technical) {
  for (const open of [true, false]) {
    $(open ? "#groups-open" : "#groups-close").onclick = () => {
      for (const state of [...stages, "미분류"]) groupState.set(state, open);
      render();
    };
  }
  $("#technical-sort").oninput = ({ target }) => {
    const [column, direction] = target.value.split("|");
    sort = column ? { index: columns.indexOf(column), direction: Number(direction) } : null;
    render();
  };
  for (const menu of document.querySelectorAll(".control-menu")) {
    menu.addEventListener("toggle", () => {
      if (menu.open) for (const other of document.querySelectorAll(".control-menu[open]")) if (other !== menu) other.open = false;
    });
  }
}
$("#import-technical").onclick = () => $("#technical-backup").click();
$("#technical-backup").onchange = async ({ target }) => {
  const file = target.files[0];
  target.value = "";
  if (!file || !canWrite || busy) return;
  try {
    $("#feedback").textContent = "원고 백업 파일을 읽는 중입니다.";
    const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
    let backup;
    if (signature[0] === 80 && signature[1] === 75) {
      if (file.size > 5 * 1024 * 1024) throw new Error("ZIP은 5MB까지 가져올 수 있습니다.");
      const response = await fetch("/api/technical-import", {
        method: "POST",
        headers: { "Content-Type": "application/zip" },
        body: file,
      });
      backup = await response.json().catch(() => null);
      if (!response.ok || !backup) throw new Error(backup?.error || "ZIP을 가져오지 못했습니다.");
    } else {
      try { backup = JSON.parse((await file.text()).replace(/^\uFEFF/, "")); }
      catch { throw new Error("Notion 내보내기 ZIP 또는 원고 백업 JSON을 선택해 주세요."); }
    }
    if (!Array.isArray(backup.columns) || JSON.stringify(backup.columns) !== JSON.stringify(columns) ||
        !Array.isArray(backup.records) || backup.records.some((row) => !row || typeof row.id !== "string" ||
          !Array.isArray(row.values) || row.values.length !== columns.length || row.values[columns.indexOf("작성자")] !== "전수연")) {
      throw new Error("기술 콘텐츠 관리에서 사용할 수 있는 백업을 선택해 주세요.");
    }
    const ids = new Set(rows.map((row) => row.id));
    const normalize = (value) => value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
    const titles = new Set(rows.map((row) => normalize(row.values[0])));
    const additions = backup.records.filter((row) => !ids.has(row.id) && !titles.has(normalize(row.values[0])));
    if (!additions.length) {
      $("#feedback").textContent = "새로 가져올 항목이 없습니다.";
      return;
    }
    const sourcePath = "/api/technical-source/INSPIEN_SIEM_WhitePaper_FIXED_20261029.html";
    if (backup.attachment && additions.some((row) => row.articleHtml?.includes(sourcePath))) {
      const uploaded = await fetch("/api/technical-media", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", "X-File-Name": "INSPIEN_SIEM_WhitePaper_FIXED_20261029.html" },
        body: backup.attachment,
      });
      if (!uploaded.ok) throw new Error("백서 첨부파일을 가져오지 못했습니다.");
      const { url } = await uploaded.json();
      for (const row of additions) row.articleHtml = row.articleHtml?.replaceAll(sourcePath, url);
    }
    await save([...rows, ...additions], additions.length + "개 원고를 가져왔습니다.");
  } catch (error) {
    $("#feedback").textContent = error.message;
  }
};
void initialize();
