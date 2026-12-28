import { unzipSync, strFromU8 } from "fflate";
import MarkdownIt from "markdown-it";

const markdown = new MarkdownIt({ html: false });
const maxExpanded = 12 * 1024 * 1024;
const sourceAttachment = "INSPIEN_SIEM_WhitePaper_FIXED_20261029.html";
const teams = { 이재원: "SIEM", 조준현: "xCon" };

function csvRows(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < text.length; index++) {
    const char = text[index];
    if (char === '"') {
      if (quoted && text[index + 1] === '"') { field += '"'; index++; }
      else if (quoted || !field) quoted = !quoted;
      else field += char;
    } else if (!quoted && [",", "\r", "\n"].includes(char)) {
      row.push(field);
      field = "";
      if (char !== ",") {
        if (char === "\r" && text[index + 1] === "\n") index++;
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else field += char;
  }
  if (quoted) throw new Error("CSV 형식을 확인해 주세요.");
  row.push(field);
  if (row.some(Boolean)) rows.push(row);
  return rows;
}

export function readTechnicalArchive(bytes, columns) {
  let remaining = maxExpanded;
  function read(entries, depth) {
    return unzipSync(entries, {
      filter(file) {
        if (!/\.(?:md|csv|json|html|zip)$/i.test(file.name) ||
            (depth > 0 && /\.zip$/i.test(file.name))) return false;
        remaining -= file.originalSize;
        if (remaining < 0) throw new Error("ZIP 압축 해제 용량을 초과했습니다.");
        return true;
      },
    });
  }
  const outer = read(bytes, 0);
  const nested = Object.entries(outer).filter(([name]) => /\.zip$/i.test(name));
  const entries = Object.entries(outer).concat(nested.flatMap(([, content]) => Object.entries(read(content, 1))));
  for (const [name, bytes] of entries) {
    if (!/\.json$/i.test(name)) continue;
    try {
      const data = JSON.parse(strFromU8(bytes).replace(/^\uFEFF/, ""));
      if (Array.isArray(data.columns) && Array.isArray(data.records)) return data;
    } catch {}
  }
  const candidates = entries.filter(([name]) => /\.csv$/i.test(name));
  candidates.sort(([left], [right]) => Number(right.endsWith("_all.csv")) - Number(left.endsWith("_all.csv")));
  const [header, ...rows] = candidates.length ? csvRows(strFromU8(candidates[0][1]).replace(/^\uFEFF/, "")) : [];
  if (!header || !["컨텐츠 제목", "담당자"].every((key) => header.includes(key))) {
    throw new Error("기술 콘텐츠의 Notion 내보내기 ZIP 또는 원고 백업 JSON을 선택해 주세요.");
  }
  const pages = new Map();
  for (const [name, bytes] of entries) {
    const id = name.match(/([a-f0-9]{32})\.md$/i)?.[1];
    if (!id) continue;
    const [heading, , body] = strFromU8(bytes).replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").split(/\n\n/).reduce(
      (parts, block, index) => {
        if (index < 2) parts[index] = block;
        else parts[2] = parts[2] === undefined ? block : parts[2] + "\n\n" + block;
        return parts;
      }, []);
    if (heading?.startsWith("# ") && body?.trim()) pages.set(heading.slice(2).trim(), { id, body });
  }
  const records = [];
  for (const values of rows) {
    const entry = Object.fromEntries(header.map((name, index) => [name, values[index] || ""]));
    if (entry.담당자 !== "sooyeon.jeon") continue;
    const title = entry["컨텐츠 제목"];
    const page = pages.get(title);
    if (!page) continue;
    const reviewer = entry["검토 요청 대상자"];
    const product = Object.hasOwn(teams, reviewer) ? teams[reviewer] : "";
    const mentions = new Set((title + " " + (entry.요약 || "")).toLowerCase().match(/(?<![a-z0-9])(?:siem|xcon)(?![a-z0-9])/g) || []);
    const match = product && mentions.size === 1 && mentions.has(product.toLowerCase());
    const body = page.body.replaceAll("](" + sourceAttachment + ")", "](/api/technical-source/" + sourceAttachment + ")");
    Object.assign(entry, {
      "작성자": "전수연", "제품 구분": match ? product : "", "기술 담당자": match ? reviewer : "",
      "진행 상태": entry.상태 === "배포됨" ? "발행 완료" : entry.상태,
      "검수 상태": entry.상태?.startsWith("검토") ? entry.상태 : "",
      "발행 상태": entry.상태 === "배포됨" ? "발행 완료" : "",
    });
    records.push({ id: page.id, values: columns.map((key) => entry[key] || ""), articleHtml: markdown.render(body), notionPageId: page.id, notionBodyState: "imported" });
  }
  if (!records.length) throw new Error("ZIP에 전수연 담당 원고 본문이 없습니다. 하위 페이지가 포함된 Notion ZIP을 선택해 주세요.");
  const attachment = entries.find(([n]) => n.split("/").at(-1) === sourceAttachment)?.[1];
  return { columns, records, ...(attachment ? { attachment: strFromU8(attachment) } : {}) };
}
