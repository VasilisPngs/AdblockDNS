const MODEL = "@cf/google/gemma-4-26b-a4b-it";
const WINDOW_MS = 5 * 60000;
const NAMES = 40;
const LIKELY = 5;
const REASON_MAX = 120;

const json = (body, status = 200) => Response.json(body, { status, headers: { "cache-control": "no-store" } });

const PROMPT = `An app or website stopped working on a device while a DNS ad blocker was on. Below are the domains the device looked up in the last few minutes, with how often: the ones the blocker stopped and the ones it let through. Pick the blocked domains whose blocking most likely broke what the user was doing, such as the content, API, sign-in, payment, CDN or media hosts of the services in the allowed list, and leave out pure ads, trackers and analytics. Use only names from the blocked list. Reply with JSON only: {"likely": [{"name": "a blocked domain", "reason": "why, in plain English, at most 90 characters"}]}, at most ${LIKELY} entries with the most likely first, or an empty list when none fits.`;

function reply(result) {
  const message = result?.choices?.[0]?.message ?? {};
  return typeof message.content === "string" ? message.content : typeof result?.response === "string" ? result.response : "";
}

function parse(text, blocked) {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) return null;
  let value;
  try {
    value = JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
  if (!Array.isArray(value?.likely)) return null;
  const likely = [];
  for (const entry of value.likely) {
    const name = typeof entry?.name === "string" ? entry.name.trim().toLowerCase() : "";
    const reason = typeof entry?.reason === "string" ? entry.reason.trim() : "";
    if (blocked.has(name) && reason && reason.length <= REASON_MAX && !likely.some((item) => item.name === name)) likely.push({ name, reason });
  }
  return likely.slice(0, LIKELY);
}

export async function handleDiagnose(request, env) {
  const payload = await request.json().catch(() => null);
  const device = Number(payload && payload.device);
  if (!Number.isSafeInteger(device) || device < 0) return json({ error: "invalid_device" }, 400);
  const settings = await env.DB.prepare("SELECT log_enabled FROM settings WHERE id = 1").first();
  if (!settings || !settings.log_enabled) return json({ error: "log_off" }, 409);
  const rows = await env.DB.prepare(
    "SELECT name, action, COUNT(*) AS hits FROM queries WHERE id > COALESCE((SELECT id FROM queries WHERE at < ?1 ORDER BY id DESC LIMIT 1), 0) AND token = (SELECT token FROM devices WHERE created_at = ?2) GROUP BY name, action ORDER BY hits DESC, name"
  )
    .bind(Date.now() - WINDOW_MS, device)
    .all();
  const pick = (action) => (rows.results || []).filter((row) => row.action === action).slice(0, NAMES).map(({ name, hits }) => ({ name, hits }));
  const blocked = pick("block");
  if (blocked.length === 0) return json({ blocked: 0, likely: [] });
  const result = await env.AI.run(MODEL, {
    messages: [{ role: "user", content: `${PROMPT}\n\n${JSON.stringify({ blocked, allowed: pick("allow") })}` }],
    max_completion_tokens: 700,
    temperature: 0.2,
    chat_template_kwargs: { enable_thinking: false }
  });
  const likely = parse(reply(result), new Set(blocked.map((row) => row.name)));
  if (!likely) {
    console.error(JSON.stringify({ diagnose_unusable: reply(result).slice(0, 300) }));
    return json({ error: "unavailable" }, 503);
  }
  return json({ blocked: blocked.length, likely });
}
