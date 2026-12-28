import { getStore } from "@netlify/blobs";
import { getUser } from "@netlify/identity";
import { createHash, randomBytes } from "node:crypto";
import { headers, json } from "../../team/workspace.mjs";
import { reviewMailConfig, sendReviewMail } from "../../team/review-mail.mjs";
import { readTechnicalArchive } from "../../team/notion-archive.mjs";
import { technicalStatus } from "../../team/technical-status.mjs";

export const config = { path: ["/api/technical", "/api/technical-import", "/api/technical-media", "/api/technical-media/*"] };
const maxBytes = 5 * 1024 * 1024;
const technicalSeed = { columns: ["컨텐츠 제목", "URL", "검토 요청 대상자", "담당자", "메모", "상태", "생성일시", "실제 발행일", "예정 발행일", "요약", "중요도", "컨텐츠 목적", "컨텐츠 종류", "협업 필요사항", "제품 구분", "작성자", "기술 담당자", "핵심 키워드", "콘텐츠 작성 요청일", "원고 전달일", "검수 상태", "발행 상태", "원고 및 참고 자료 링크", "비고", "진행 상태"], rows: [] };
const key = "technical-content/v1.json";
function validLifecycle(rows, seed) {
  if (!Array.isArray(rows)) return false;
  const ids = new Set();
  const titles = new Set();
  return rows.every((row) => {
    if (!row || typeof row.id !== "string" || ids.has(row.id) ||
        !Array.isArray(row.values) || row.values.length !== seed.columns.length ||
        !row.values.every((value) => typeof value === "string") ||
        !row.values[0].trim()) return false;
    const title = row.values[0].normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
    if (seed === technicalSeed && titles.has(title)) return false;
    if (seed === technicalSeed) {
      if (row.articleHtml !== undefined && typeof row.articleHtml !== "string") return false;
      if (row.savedAt !== undefined && (typeof row.savedAt !== "string" || !Number.isFinite(Date.parse(row.savedAt)))) return false;
      if (row.attachments !== undefined && (!Array.isArray(row.attachments) ||
          !row.attachments.every((file) => file && typeof file.name === "string" && typeof file.url === "string" && technicalMedia.test(file.url)))) return false;
    }
    titles.add(title);
    ids.add(row.id);
    return true;
  });
}

const technicalMedia = /^\/api\/technical-media\/([a-f0-9-]{36})$/;
const fileLimit = 10 * 1024 * 1024;

function imageType(bytes) {
  const ascii = (start, end) => new TextDecoder().decode(bytes.subarray(start, end));
  if (bytes[0] === 137 && ascii(1, 4) === "PNG") return "image/png";
  if (bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255) return "image/jpeg";
  if (["GIF87a", "GIF89a"].includes(ascii(0, 6))) return "image/gif";
  if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  if (ascii(4, 8) === "ftyp" && ["avif", "avis"].includes(ascii(8, 12))) return "image/avif";
  return null;
}

async function serveMedia(request, env, canWrite, id) {
  if (!env.BUCKET) return json({ error: "저장소에 연결하지 못했습니다." }, 503);
  if (id && ["GET", "HEAD"].includes(request.method)) {
    const saved = await env.BUCKET.get("technical-media/" + id);
    if (!saved) return json({ error: "파일을 찾을 수 없습니다." }, 404);
    const type = saved.httpMetadata?.contentType || "application/octet-stream";
    return new Response(request.method === "HEAD" ? null : saved.body, {
      headers: {
        ...headers,
        "Content-Type": type,
        "Content-Security-Policy": "default-src 'none'; sandbox",
        "Content-Disposition": type.startsWith("image/")
          ? "inline" : "attachment; filename*=UTF-8''" + (saved.customMetadata?.name || "attachment"),
      },
    });
  }
  if (id || request.method !== "POST") return json({ error: "지원하지 않는 요청입니다." }, 405);
  if (!canWrite || request.headers.get("origin") !== new URL(request.url).origin) {
    return json({ error: "관리자만 파일을 업로드할 수 있습니다." }, 403);
  }
  const reader = request.body?.getReader();
  if (!reader) return json({ error: "업로드할 파일이 필요합니다." }, 400);
  const chunks = [];
  let size = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > fileLimit) {
      await reader.cancel();
      return json({ error: "파일당 10MB까지 업로드할 수 있습니다." }, 413);
    }
    chunks.push(value);
  }
  if (!size) return json({ error: "빈 파일은 업로드할 수 없습니다." }, 400);
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  const inline = request.headers.get("X-File-Kind") === "image";
  const contentType = inline ? imageType(bytes) : "application/octet-stream";
  if (!contentType) return json({ error: "PNG, JPEG, GIF, WebP, AVIF 이미지를 업로드해 주세요." }, 415);
  const suppliedName = request.headers.get("X-File-Name") || "";
  const name = suppliedName.length <= 700 && /^[A-Za-z0-9_.!~*'()%+-]+$/.test(suppliedName) ? suppliedName.replaceAll("'", "%27") : "attachment";
  const uid = crypto.randomUUID();
  await env.BUCKET.put("technical-media/" + uid, bytes, {
    httpMetadata: { contentType },
    customMetadata: { name },
  });
  return json({ url: "/api/technical-media/" + uid }, 201);
}

function reviewEvents(previous, next, stamp) {
  const before = new Map(previous.map((row) => [row.id, row]));
  const columns = technicalSeed.columns;
  const value = (row, key) => row?.values[columns.indexOf(key)] || "";
  const statusOf = (row) => technicalStatus.resolve(value(row, "진행 상태"), value(row, "상태"));
  return next.flatMap((row) => {
    if (!before.has(row.id)) return [];
    const previousStatus = statusOf(before.get(row.id));
    const status = statusOf(row);
    if (previousStatus === status || !["검토 요청", "검토 완료"].includes(status)) return [];
    const product = value(row, "제품 구분");
    const reviewer = value(row, "기술 담당자");
    const matched = (product === "SIEM" && reviewer === "이재원") ||
      (product === "xCon" && reviewer === "조준현");
    return [{
      eventId: stamp + "-" + crypto.randomUUID(),
      previousStatus, status, product, title: row.values[0],
      needsReviewer: status === "검토 요청" && !matched,
    }];
  });
}

const progressColumn = technicalSeed.columns.indexOf("진행 상태");
const originalColumn = technicalSeed.columns.indexOf("상태");
const productColumn = technicalSeed.columns.indexOf("제품 구분");
const reviewerColumn = technicalSeed.columns.indexOf("기술 담당자");
const reviewStates = new Set(["검토 중", "수정 필요", "검토 완료"]);
const normalizedStatus = (row) => technicalStatus.resolve(row.values[progressColumn], row.values[originalColumn]);
const assignedTo = (row, reviewer) => row.values[productColumn] === reviewer.product && row.values[reviewerColumn] === reviewer.name;

function applyReviewChanges(previous, submitted, reviewer) {
  const assigned = previous.filter((row) => assignedTo(row, reviewer));
  if (assigned.length !== submitted.length) return null;
  const submittedById = new Map(submitted.map((row) => [row.id, row]));
  const updates = new Map();
  for (const row of assigned) {
    const candidate = submittedById.get(row.id);
    if (!candidate) return null;
    const status = candidate.values[progressColumn];
    if (status === row.values[progressColumn]) continue;
    const before = normalizedStatus(row);
    if (!reviewStates.has(status) || (before !== "검토 요청" && !reviewStates.has(before))) return null;
    const values = [...row.values];
    values[progressColumn] = status;
    updates.set(row.id, { ...row, values });
  }
  return previous.map((row) => updates.get(row.id) || row);
}

async function technicalWorkspace(request, env, canWrite, reviewer) {
  if (request.method === "GET") {
    const saved = await env.BUCKET.get(key);
    const records = saved ? await saved.json() : [];
    return json({
      canWrite,
      canReview: Boolean(reviewer),
      revision: saved?.httpEtag || null,
      records: reviewer ? records.filter((row) => assignedTo(row, reviewer)) : records,
      columns: technicalSeed.columns,
      reviewMailConfigured: Boolean(reviewMailConfig(env)),
      reviewMailSetup: !env.REVIEW_MAIL_WEBHOOK_URL?.trim() ? "url_missing"
        : !/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(env.REVIEW_MAIL_WEBHOOK_URL.trim()) ? "url_format"
        : !env.REVIEW_MAIL_WEBHOOK_SECRET ? "secret_missing"
        : env.REVIEW_MAIL_WEBHOOK_SECRET.length < 32 ? "secret_length" : "ready",
    });
  }
  if (request.method !== "PUT")
    return json({ error: "지원하지 않는 요청입니다." }, 405);
  if (!canWrite && !reviewer)
    return json({ error: "저장 권한이 없습니다." }, 403);
  if (request.headers.get("origin") !== new URL(request.url).origin)
    return json({ error: "요청 출처를 확인해 주세요." }, 403);
  if (!request.headers.get("content-type")?.startsWith("application/json"))
    return json({ error: "JSON이 필요합니다." }, 415);
  if (Number(request.headers.get("content-length")) > maxBytes)
    return json({ error: "저장 한도를 초과했습니다." }, 413);
  const reader = request.body?.getReader();
  if (!reader) return json({ error: "저장할 기록이 필요합니다." }, 400);
  const decoder = new TextDecoder();
  let size = 0;
  let payload = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) {
      await reader.cancel();
      return json({ error: "저장 한도를 초과했습니다." }, 413);
    }
    payload += decoder.decode(value, { stream: true });
  }
  payload += decoder.decode();
  let data;
  try {
    data = JSON.parse(payload);
  } catch {
    return json({ error: "올바른 JSON이 필요합니다." }, 400);
  }
  if (
    !validLifecycle(data?.records, technicalSeed) ||
    !(
      data.revision === null ||
      (typeof data.revision === "string" &&
        /^"[a-f0-9]{32}"$/i.test(data.revision))
    )
  ) {
    return json({ error: "기록 형식이 올바르지 않습니다." }, 400);
  }
  const onlyIf = new Headers(
    data.revision ? { "If-Match": data.revision } : { "If-None-Match": "*" },
  );
  const previous = await env.BUCKET.get(key);
  const previousRecords = previous ? await previous.json() : [];
  const records = reviewer ? applyReviewChanges(previousRecords, data.records, reviewer) : data.records;
  if (!records) return json({ error: "담당 원고의 검토 상태만 변경할 수 있습니다." }, 403);
  const saved = await env.BUCKET.put(key, JSON.stringify(records), { onlyIf });
  if (!saved)
    return json(
      {
        error:
          "다른 창에서 기록이 바뀌었습니다. 최신 기록을 다시 불러와 주세요.",
      },
      409,
    );
  const notifications = previousRecords
    ? await Promise.all(reviewEvents(previousRecords, records, saved.etag || saved.httpEtag.replaceAll('"', '')).map(
        (event) => sendReviewMail(reviewMailConfig(env), event),
      ))
    : [];
  return json({ revision: saved.httpEtag, ...(notifications.length ? { notifications } : {}) });
}


export function createHandler({ identity = getUser, siteStore = getStore, env = process.env } = {}) {
  return async function handle(request) {
    try {
      const { origin, pathname } = new URL(request.url);
      const admin = env.JOURNAL_ADMIN_EMAIL?.trim().toLowerCase();
      const user = await identity();
      const email = user?.email?.trim().toLowerCase();
      const canWrite = Boolean(email && admin && email === admin);
      const reviewer = !canWrite && email ? [
        { email: env.JOURNAL_SIEM_REVIEWER_EMAIL?.trim().toLowerCase(), product: "SIEM", name: "이재원" },
        { email: env.JOURNAL_XCON_REVIEWER_EMAIL?.trim().toLowerCase(), product: "xCon", name: "조준현" },
      ].find((entry) => entry.email === email) : null;
      if (!canWrite && !reviewer) return json({ error: "관리자 또는 검토자 로그인이 필요합니다." }, 401);
      if (pathname === "/api/technical-import") {
        if (!canWrite) return json({ error: "관리자만 원고를 가져올 수 있습니다." }, 403);
        if (request.method !== "POST" || request.headers.get("origin") !== origin) {
          return json({ error: "올바른 원고 가져오기 요청이 필요합니다." }, 403);
        }
        const bytes = new Uint8Array(await request.arrayBuffer());
        if (bytes.length > maxBytes) return json({ error: "ZIP은 5MB까지 가져올 수 있습니다." }, 413);
        try {
          return json(readTechnicalArchive(bytes, technicalSeed.columns));
        } catch (error) {
          return json({ error: /^[가-힣]/.test(error.message) ? error.message : "ZIP을 열 수 없습니다. Notion 내보내기 ZIP인지 확인해 주세요." }, 400);
        }
      }
      const scope = createHash("sha256").update(origin).digest("hex").slice(0, 16);
      const store = siteStore({ name: "marketing-technical-" + scope, consistency: "strong" });
      const BUCKET = {
        async get(name) {
          const image = name.startsWith("technical-media/");
          const found = await store.getWithMetadata(name, { type: image ? "arrayBuffer" : "json" });
          if (!found) return null;
          return image
            ? { body: found.data, httpMetadata: found.metadata, customMetadata: found.metadata }
            : { httpEtag: found.metadata.revision, json: async () => found.data };
        },
        async put(name, value, options) {
          if (name.startsWith("technical-media/")) {
            return store.set(name, value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength),
              { metadata: { ...options.httpMetadata, ...options.customMetadata } });
          }
          const expected = options.onlyIf.get("If-Match");
          const revision = '"' + randomBytes(16).toString("hex") + '"';
          let condition = { onlyIfNew: true };
          if (expected) {
            const old = await store.getWithMetadata(name);
            if (!old || old.metadata.revision !== expected) return null;
            condition = { onlyIfMatch: old.etag };
          }
          const result = await store.set(name, value, { ...condition, metadata: { revision } });
          return result.modified ? { httpEtag: revision } : null;
        },
      };
      const runtime = { ...env, BUCKET };
      const media = technicalMedia.exec(pathname);
      if (media || pathname === "/api/technical-media") {
        if (reviewer) {
          if (!media || !["GET", "HEAD"].includes(request.method)) return json({ error: "관리자만 파일을 올릴 수 있습니다." }, 403);
          const existing = await BUCKET.get(key);
          const records = existing ? await existing.json() : [];
          const allowed = records.some((row) => assignedTo(row, reviewer) &&
            (row.attachments?.some((file) => file.url === pathname) ||
              row.articleHtml?.includes('src="' + pathname + '"') ||
              row.articleHtml?.includes('href="' + pathname + '"')));
          if (!allowed) return json({ error: "파일을 찾을 수 없습니다." }, 404);
        }
        return await serveMedia(request, runtime, canWrite, media?.[1]);
      }
      return await technicalWorkspace(request, runtime, canWrite, reviewer);
    } catch {
      return json({ error: "기술 콘텐츠 저장소를 사용할 수 없습니다." }, 503);
    }
  };
}

export default createHandler();
