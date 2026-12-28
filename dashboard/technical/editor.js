"use strict";

const articleEditor = (() => {
  const get = (id) => document.getElementById(id);
  const panel = get("record-panel");
  const form = get("record-form");
  const body = get("article-body");
  const source = get("article-source");
  const preview = get("article-preview");
  const toolbar = get("editor-toolbar");
  const status = get("panel-feedback");
  const tags = new Set("p div br h1 h2 h3 h4 h5 h6 strong b em i u s strike span font ul ol li blockquote hr table thead tbody tfoot tr td th img a pre code sub sup figure figcaption".split(" "));
  const remove = new Set("script style iframe object embed svg math link meta template noscript button input textarea select".split(" "));
  const mediaPath = /^\/api\/technical-media\/[a-f0-9-]{36}$/;
  const sourceAttachment = "/api/technical-source/INSPIEN_SIEM_WhitePaper_FIXED_20261029.html";
  let mode = "visual";
  let writable = false;
  let attachments = [];
  let range;
  let timer;
  let version = 0;
  let savedVersion = 0;
  let uploading = 0;
  let initialHtml = "";
  let savedRawHtml;
  let originalRecord;

  function safeUrl(value) {
    if (!value) return "";
    if (mediaPath.test(value) || value === sourceAttachment) return value;
    try {
      const url = new URL(value);
      return ["https:", "http:", "mailto:"].includes(url.protocol) ? url.href : "";
    } catch { return ""; }
  }

  function clean(html, absolute = false) {
    const input = document.createElement("template");
    input.innerHTML = html;
    const output = document.createElement("div");
    function copy(node, parent) {
      if (node.nodeType === Node.TEXT_NODE) {
        parent.append(document.createTextNode(node.data));
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || remove.has(node.localName)) return;
      const tag = node.localName;
      const target = tags.has(tag) ? document.createElement(tag) : parent;
      if (target !== parent) {
        if (tag === "a" || tag === "img") {
          const key = tag === "a" ? "href" : "src";
          const url = safeUrl(node.getAttribute(key));
          if (tag === "img" && (!url || url.startsWith("mailto:"))) return;
          if (url) target.setAttribute(key, absolute && (mediaPath.test(url) || url === sourceAttachment) ? location.origin + url : url);
          if (tag === "img") target.alt = node.getAttribute("alt") || "";
          else { target.target = "_blank"; target.rel = "noopener noreferrer"; }
        }
        for (const name of ["colspan", "rowspan", "start", "width", "height"]) {
          const value = node.getAttribute(name);
          if (/^\d{1,4}$/.test(value || "")) target.setAttribute(name, value);
        }
        for (const name of ["color", "backgroundColor", "fontWeight", "fontStyle", "textDecoration", "textAlign", "verticalAlign", "whiteSpace"]) {
          const value = node.style?.[name] || (tag === "font" && name === "color" ? node.getAttribute("color") : "");
          if (value) target.style[name] = value;
        }
        parent.append(target);
      }
      for (const child of node.childNodes) copy(child, target);
    }
    for (const node of input.content.childNodes) copy(node, output);
    return output.innerHTML;
  }

  function html() { return mode === "source" ? clean(source.value) : clean(body.innerHTML); }

  function remember() {
    const selection = getSelection();
    if (selection.rangeCount && body.contains(selection.anchorNode) && body.contains(selection.focusNode)) {
      range = selection.getRangeAt(0).cloneRange();
    }
  }

  function restore() {
    body.focus();
    const selection = getSelection();
    if (range && body.contains(range.commonAncestorContainer)) {
      selection.removeAllRanges();
      selection.addRange(range);
    }
  }

  function retry() {
    clearTimeout(timer);
    if (writable && panel.open && version !== savedVersion) {
      timer = setTimeout(() => { if (form.checkValidity()) form.requestSubmit(); }, 1800);
    }
  }

  function showBodyOrigin() {
    const notice = get("body-origin");
    const markup = html();
    const sample = document.createElement("template");
    sample.innerHTML = markup;
    const present = sample.content.textContent.trim() || sample.content.querySelector("img, table");
    notice.hidden = !originalRecord || Boolean(present);
    if (!notice.hidden) {
      notice.textContent = originalRecord.notionBodyState === "empty"
        ? "원본 본문 없음 · Notion에서 본문이 없는 것으로 확인된 항목입니다."
        : originalRecord.notionBodyState === "imported" && !savedRawHtml
          ? "연결된 원고의 본문이 비어 있습니다."
        : savedRawHtml
          ? "본문 표시 실패 · 저장된 HTML을 보존하고 있습니다."
          : "본문 연동 실패 · Notion 원본 본문을 확보하지 못했습니다. 원고가 있다면 HTML 가져오기를 사용할 수 있습니다.";
    }
  }

  function changed() {
    if (!writable) return;
    version++;
    if (!get("body-origin").hidden) showBodyOrigin();
    status.textContent = "저장되지 않은 변경사항";
    retry();
  }

  function run(command, value) {
    if (!writable || mode !== "visual") return;
    restore();
    const before = body.innerHTML;
    document.execCommand(command, false, value);
    remember();
    if (body.innerHTML !== before) changed();
  }

  function switchMode(next) {
    const markup = html();
    if (mode === "source") body.innerHTML = markup;
    if (next === "source") source.value = markup;
    if (next === "preview") preview.innerHTML = markup;
    mode = next;
    body.hidden = mode !== "visual";
    source.hidden = mode !== "source";
    preview.hidden = mode !== "preview";
    range = null;
    for (const control of toolbar.querySelectorAll("[data-format]")) control.disabled = !writable || mode !== "visual";
    for (const control of toolbar.querySelectorAll("[data-mode]")) control.setAttribute("aria-pressed", String(control.dataset.mode === mode));
  }

  function button(label, action, formatting = false) {
    const control = document.createElement("button");
    control.type = "button";
    control.className = "btn btn-sm";
    control.textContent = label;
    if (formatting) control.dataset.format = "";
    control.onpointerdown = remember;
    control.onmousedown = (event) => { if (formatting) event.preventDefault(); };
    control.onclick = action;
    toolbar.append(control);
    return control;
  }

  for (const [label, command, value] of [
    ["문단", "formatBlock", "p"], ["H1", "formatBlock", "h1"], ["H2", "formatBlock", "h2"], ["H3", "formatBlock", "h3"],
    ["굵게", "bold"], ["기울임", "italic"], ["밑줄", "underline"], ["취소선", "strikeThrough"],
    ["글머리", "insertUnorderedList"], ["번호", "insertOrderedList"], ["인용", "formatBlock", "blockquote"],
    ["구분선", "insertHorizontalRule"], ["코드 블록", "formatBlock", "pre"], ["실행 취소", "undo"], ["다시 실행", "redo"],
  ]) {
    const control = button(label, () => run(command, value), true);
    const icons = { "굵게": "B", "기울임": "𝑰", "밑줄": "U̲", "취소선": "S̶", "글머리": "☷", "번호": "1.", "인용": "❝", "코드 블록": "‹/›", "실행 취소": "↶", "다시 실행": "↷" };
    control.textContent = icons[label] || label;
    control.title = label;
    control.setAttribute("aria-label", label);
  }

  for (const [label, command, value] of [["글자색", "foreColor", "#192435"], ["배경색", "hiliteColor", "#fff0d6"]]) {
    const wrapper = document.createElement("label");
    wrapper.textContent = label;
    const input = document.createElement("input");
    input.type = "color";
    input.value = value;
    input.dataset.format = "";
    input.onpointerdown = remember;
    input.onchange = () => run(command, input.value);
    wrapper.append(input);
    toolbar.append(wrapper);
  }

  button("하이퍼링크", () => {
    const url = safeUrl(prompt("연결할 URL을 입력하세요."));
    if (!url) return;
    if (range && !range.collapsed) run("createLink", url);
    else {
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.textContent = url;
      run("insertHTML", clean(anchor.outerHTML));
    }
  }, true);
  button("표 삽입", () => run("insertHTML", "<table><tbody><tr><th>제목</th><th>제목</th></tr><tr><td><br></td><td><br></td></tr></tbody></table><p><br></p>"), true);

  function editTable(action) {
    const node = range?.startContainer;
    const cell = (node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement)?.closest("td, th");
    if (!cell || !body.contains(cell)) { status.textContent = "먼저 표 안의 셀을 선택해 주세요."; return; }
    const table = cell.closest("table");
    const row = cell.parentElement;
    const index = cell.cellIndex;
    if (action === "row") {
      const next = row.parentElement.insertRow(row.sectionRowIndex + 1);
      for (const existing of row.cells) {
        const added = document.createElement(existing.localName);
        added.append(document.createElement("br"));
        next.append(added);
      }
    } else if (action === "column") {
      for (const current of table.rows) {
        const added = document.createElement(current.cells[0]?.localName || "td");
        added.append(document.createElement("br"));
        current.insertBefore(added, current.cells[index + 1] || null);
      }
    } else if (action === "delete-row") {
      row.remove();
      if (!table.rows.length) table.remove();
    } else {
      for (const current of [...table.rows]) current.cells[index]?.remove();
      if (![...table.rows].some((current) => current.cells.length)) table.remove();
    }
    changed();
  }
  for (const [label, action] of [["행 추가", "row"], ["열 추가", "column"], ["행 삭제", "delete-row"], ["열 삭제", "delete-column"]]) {
    button(label, () => editTable(action), true);
  }

  function renderAttachments() {
    get("article-attachments").replaceChildren(...attachments.map((file) => {
      const entry = document.createElement("li");
      const anchor = document.createElement("a");
      anchor.href = safeUrl(file.url);
      anchor.textContent = file.name;
      anchor.target = "_blank";
      anchor.rel = "noopener";
      entry.append(anchor);
      if (writable) {
        const removeFile = document.createElement("button");
        removeFile.type = "button";
        removeFile.className = "btn btn-sm";
        removeFile.textContent = "첨부 제거";
        removeFile.onclick = () => {
          attachments = attachments.filter((item) => item.url !== file.url);
          renderAttachments();
          changed();
        };
        entry.append(" ", removeFile);
      }
      return entry;
    }));
  }

  async function upload(file, image) {
    if (!file || !writable) return;
    if (!file.size || file.size > 10 * 1024 * 1024) { status.textContent = "파일당 10MB까지 업로드할 수 있습니다."; return; }
    uploading++;
    status.textContent = "파일 업로드 중";
    try {
      const response = await fetch("/api/technical-media", {
        method: "POST",
        headers: { "Content-Type": file.type || "application/octet-stream", "X-File-Name": encodeURIComponent(file.name), "X-File-Kind": image ? "image" : "attachment" },
        body: file,
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "업로드에 실패했습니다.");
      if (image) {
        if (mode !== "visual") switchMode("visual");
        const img = document.createElement("img");
        img.setAttribute("src", result.url);
        img.alt = file.name;
        run("insertHTML", clean(img.outerHTML));
      } else {
        attachments.push({ url: result.url, name: file.name });
        renderAttachments();
        changed();
      }
    } catch (error) {
      status.textContent = error.message;
    } finally { uploading--; }
  }

  button("이미지 업로드", () => get("editor-image").click(), true);
  const fileButton = button("첨부파일 업로드", () => get("editor-file").click());
  const importButton = button("HTML 가져오기", () => get("editor-html-file").click());
  get("editor-html-file").onchange = async (event) => {
    const file = event.target.files[0];
    event.target.value = "";
    if (!file || !writable) return;
    if (file.size > 4 * 1024 * 1024) {
      status.textContent = "HTML 파일은 4MB까지 가져올 수 있습니다.";
      return;
    }
    uploading++;
    try {
      const fragment = clean(new DOMParser().parseFromString(await file.text(), "text/html").body.innerHTML);
      const content = document.createElement("template");
      content.innerHTML = fragment;
      if (!content.content.textContent.trim() && !content.content.querySelector("img, table")) {
        status.textContent = "가져올 수 있는 본문이 없습니다. 기존 원고는 그대로 보존했습니다.";
        return;
      }
      if ((savedRawHtml || html()) && !confirm("현재 원고를 이 HTML 파일의 본문으로 교체할까요?")) return;
      source.value = fragment;
      mode = "source";
      switchMode("visual");
      changed();
      showBodyOrigin();
    } catch {
      status.textContent = "HTML 파일을 읽지 못했습니다.";
    } finally { uploading--; }
  };
  for (const [id, image] of [["editor-image", true], ["editor-file", false]]) {
    get(id).onchange = (event) => {
      const file = event.target.files[0];
      event.target.value = "";
      void upload(file, image);
    };
  }

  for (const [label, value] of [["본문", "visual"], ["HTML 원본", "source"], ["미리보기", "preview"]]) {
    button(label, () => switchMode(value)).dataset.mode = value;
  }
  button("HTML 복사", async () => {
    try {
      await navigator.clipboard.writeText(clean(html(), true));
      status.textContent = "HTML을 복사했습니다.";
    } catch { status.textContent = "복사에 실패했습니다. HTML 원본에서 직접 복사해 주세요."; }
  });
  button("HTML 다운로드", () => {
    const url = URL.createObjectURL(new Blob([clean(html(), true)], { type: "text/html;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "article.html";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });

  body.onpaste = (event) => {
    if (!writable) return;
    event.preventDefault();
    const markup = event.clipboardData.getData("text/html");
    const text = event.clipboardData.getData("text/plain");
    remember();
    if (markup) {
      const sanitized = clean(markup);
      if (sanitized) run("insertHTML", sanitized);
      else if (text) run("insertText", text);
    } else if (text) run("insertText", text);
    const images = [...event.clipboardData.files].filter((file) => file.type.startsWith("image/"));
    void (async () => { for (const file of images) await upload(file, true); })();
  };
  body.ondrop = (event) => {
    event.preventDefault();
    if (!writable) return;
    remember();
    void (async () => {
      for (const file of event.dataTransfer.files) await upload(file, file.type.startsWith("image/"));
    })();
  };
  document.addEventListener("selectionchange", remember);
  form.addEventListener("input", (event) => { if (!toolbar.contains(event.target)) changed(); });

  function canClose(busy) {
    if (!panel.open) return true;
    if (busy || uploading) { status.textContent = "저장 또는 업로드가 끝나면 닫을 수 있습니다."; return false; }
    return version === savedVersion || confirm("저장되지 않은 변경사항을 버릴까요?");
  }

  function close(busy, force = false) {
    if (!force && !canClose(busy)) return;
    clearTimeout(timer);
    panel.close();
    document.body.classList.remove("editor-open", "editor-full");
    get("expand-editor").textContent = "전체 화면";
  }
  panel.addEventListener("cancel", (event) => { event.preventDefault(); get("close-panel").click(); });
  panel.addEventListener("keydown", (event) => {
    if (event.key === "Escape") { event.preventDefault(); get("close-panel").click(); }
  });
  window.addEventListener("beforeunload", (event) => {
    if (panel.open && (version !== savedVersion || uploading)) { event.preventDefault(); event.returnValue = ""; }
  });
  get("expand-editor").onclick = () => {
    const expanded = document.body.classList.toggle("editor-full");
    get("expand-editor").textContent = expanded ? "분할 화면 복귀" : "전체 화면";
  };

  const divider = get("editor-divider");
  function width(value) {
    const percent = Math.round(Math.max(35, Math.min(82, value)));
    document.body.style.setProperty("--editor-width", percent + "vw");
    divider.setAttribute("aria-valuenow", percent);
  }
  divider.onpointerdown = (event) => divider.setPointerCapture(event.pointerId);
  divider.onpointermove = (event) => {
    if (divider.hasPointerCapture(event.pointerId)) width(100 * (1 - event.clientX / innerWidth));
  };
  divider.onkeydown = (event) => {
    if (!["ArrowLeft", "ArrowRight"].includes(event.key)) return;
    event.preventDefault();
    width(Number(divider.getAttribute("aria-valuenow")) + (event.key === "ArrowLeft" ? 2 : -2));
  };
  new ResizeObserver(([entry]) => panel.style.setProperty("--bar-height", entry.target.offsetHeight + "px")).observe(form.querySelector(".editor-bar"));

  function saved(number, time, articleHtml) {
    if (articleHtml !== undefined) {
      initialHtml = articleHtml;
      savedRawHtml = articleHtml;
    }
    savedVersion = number;
    status.textContent = (number === version ? "저장됨 · " : "이전 변경 저장됨 · ") + new Date(time).toLocaleString("ko-KR");
    retry();
  }

  function open(row, canWrite) {
    clearTimeout(timer);
    version = savedVersion = 0;
    writable = canWrite;
    originalRecord = row;
    savedRawHtml = row?.articleHtml;
    attachments = Array.isArray(row?.attachments) ? [...row.attachments] : [];
    renderAttachments();
    mode = "visual";
    body.innerHTML = clean(row?.articleHtml || "");
    body.contentEditable = String(canWrite);
    source.readOnly = !canWrite;
    fileButton.hidden = importButton.hidden = !canWrite;
    get("article-properties").open = false;
    switchMode("visual");
    initialHtml = html();
    showBodyOrigin();
    status.textContent = row?.savedAt ? "마지막 저장 · " + new Date(row.savedAt).toLocaleString("ko-KR") : canWrite ? "편집 가능" : "읽기 전용";
    if (!panel.open) panel.show();
    document.body.classList.add("editor-open");
    if (canWrite) get("article-title").querySelector("input")?.focus({ preventScroll: true });
    form.scrollTop = 0;
  }

  return { open, close, canClose, retry, saved, snapshot: () => {
    const markup = html();
    const data = { attachments: [...attachments] };
    if (markup !== initialHtml) data.articleHtml = markup;
    return { version, data };
  } };
})();
