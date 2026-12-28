export function reviewMailConfig(env) {
  const url = env.REVIEW_MAIL_WEBHOOK_URL?.trim();
  const secret = env.REVIEW_MAIL_WEBHOOK_SECRET;
  if (!url || !secret || secret.length < 32 ||
      !/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url)) return null;
  return { url, secret };
}

export async function sendReviewMail(config, event) {
  if (event.needsReviewer) return "no_reviewer";
  if (!config) return "not_connected";
  const { eventId, previousStatus, status, product, title } = event;
  try {
    const signal = AbortSignal.timeout(6000);
    let response = await fetch(config.url, {
      method: "POST", redirect: "manual", signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: config.secret, eventId, previousStatus, status, product, title }),
    });
    if ([302, 303].includes(response.status)) {
      const location = new URL(response.headers.get("Location"));
      if (location.origin !== "https://script.googleusercontent.com") return "unverified";
      response = await fetch(location.href, { redirect: "error", signal });
    }
    const receipt = await response.json();
    if (!response.ok || receipt.ok !== true) return "unverified";
    if (receipt.sent === true || receipt.skipped === "already_sent") return "sent";
    return "unverified";
  } catch {
    // State was committed. A timeout can mean mail was sent, so do not retry blindly.
    return "unverified";
  }
}
