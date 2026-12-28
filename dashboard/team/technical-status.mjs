"use strict";

const technicalStatus = (() => {
  const states = ["계획 중", "작성 중", "검토 요청", "검토 중", "수정 필요", "검토 완료", "발행 대기", "발행 완료"];
  const aliases = new Map([
    ["주제 기획", "계획 중"], ["작성 요청", "작성 중"], ["원고 작성 중", "작성 중"],
    ["원고 전달 완료", "작성 중"], ["마케팅 편집 중", "작성 중"],
    ["기술 검수 중", "검토 중"], ["배포됨", "발행 완료"],
  ]);
  const normalize = (value) => states.includes(value) ? value : aliases.get(value) || "";
  function resolve(progress, original) {
    if (progress === "기술 검수 중" && original === "검토 요청") return "검토 요청";
    return progress ? normalize(progress) : normalize(original);
  }
  return { states, resolve };
})();

export { technicalStatus };
