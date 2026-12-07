// One-off backfill: imports historical evening finance tabs ("dd/mm") from the club's
// Google Finance spreadsheet into `public.tournament_finances`.
//
// Safe to re-run: uses `on_conflict=game_started_at,player_name` with ignore-duplicates,
// so existing live snapshots saved at tournament finish are never overwritten.
//
// Run inside the app container (which already has the Google & Supabase credentials):
//   docker cp deploy/migrate/import-finances.mjs club-app:/tmp/
//   docker exec -e DRY=1 club-app node /tmp/import-finances.mjs   # preview first
//   docker exec club-app node /tmp/import-finances.mjs
import crypto from "node:crypto";

const YEAR = Number(process.env.YEAR || 2026);
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const DRY = process.env.DRY === "1";

const nicknameKey = (value) =>
  String(value ?? "").toLocaleLowerCase("ru-RU").replace(/[^a-z0-9а-яё]/g, "");

function toInt(value) {
  if (typeof value === "number") return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  const cleaned = String(value ?? "").replace(/[^\d.-]/g, "");
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
}

function parsePaymentMethod(raw, paid) {
  if (!paid) return null;
  const value = String(raw ?? "").trim().toLocaleLowerCase("ru-RU");
  if (value === "перевод" || value === "transfer") return "transfer";
  if (value === "карта" || value === "card") return "card";
  if (value === "наличные" || value === "наличка" || value === "cash") return "cash";
  return null;
}

async function googleToken() {
  const key = JSON.parse(process.env.GOOGLE_SERVICE_ACCOUNT_KEY);
  const now = Math.floor(Date.now() / 1000);
  const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
  const body = `${b64({ alg: "RS256", typ: "JWT" })}.${b64({
    aud: "https://oauth2.googleapis.com/token",
    exp: now + 600,
    iat: now,
    iss: key.client_email,
    scope: "https://www.googleapis.com/auth/spreadsheets.readonly",
  })}`;
  const signature = crypto.createSign("RSA-SHA256").update(body).sign(key.private_key, "base64url");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    body: `grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=${body}.${signature}`,
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    method: "POST",
  });
  const json = await res.json();
  if (!json.access_token) throw new Error(`Google token: ${JSON.stringify(json)}`);
  return json.access_token;
}

async function sheets(token, path) {
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${process.env.GOOGLE_FINANCE_SHEET_ID}${path}`,
    { headers: { Authorization: `Bearer ${token}` } },
  );
  const json = await res.json();
  if (!res.ok) throw new Error(`Sheets: ${JSON.stringify(json)}`);
  return json;
}

async function rest(path, init = {}) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: SERVICE_KEY,
      Authorization: `Bearer ${SERVICE_KEY}`,
      "Content-Type": "application/json",
      ...init.headers,
    },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${path}: ${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

async function fetchAll(path) {
  const out = [];
  const pageSize = 1000;
  for (let offset = 0; ; offset += pageSize) {
    const sep = path.includes("?") ? "&" : "?";
    const batch = await rest(`${path}${sep}limit=${pageSize}&offset=${offset}`);
    out.push(...batch);
    if (batch.length < pageSize) break;
  }
  return out;
}

async function main() {
  const token = await googleToken();
  const meta = await sheets(token, "?fields=sheets.properties.title");
  const tabs = meta.sheets
    .map((sheet) => sheet.properties.title)
    .filter((title) => /^\d{2}\/\d{2}$/.test(title));

  if (tabs.length === 0) {
    console.log("Не найдено вкладок формата dd/mm в финансовой таблице.");
    return;
  }

  const [accounts, results] = await Promise.all([
    fetchAll("client_bot_users?select=id,nickname_key&nickname_key=not.is.null"),
    fetchAll("tournament_results?select=played_on,started_at,title,event_id,tournament_id&order=started_at.asc"),
  ]);

  const accountsByKey = new Map();
  for (const acc of accounts) {
    if (!acc.nickname_key) continue;
    const list = accountsByKey.get(acc.nickname_key) ?? [];
    list.push(acc.id);
    accountsByKey.set(acc.nickname_key, list);
  }

  const gameByDay = new Map();
  for (const r of results) {
    if (!r.played_on || gameByDay.has(r.played_on)) continue;
    gameByDay.set(r.played_on, {
      startedAt: r.started_at,
      title: (r.title || "").trim() || "Турнир",
      eventId: r.event_id ?? null,
      tournamentId: r.tournament_id ?? null,
    });
  }

  const ranges = tabs.map((tab) => `ranges=${encodeURIComponent(`'${tab}'!A2:M200`)}`).join("&");
  const values = await sheets(token, `/values:batchGet?${ranges}`);

  const deduped = new Map();
  let matchedAccounts = 0;
  let paidWithoutMethod = 0;

  for (const [index, range] of values.valueRanges.entries()) {
    const tab = tabs[index];
    const [day, month] = tab.split("/");
    const playedOn = `${YEAR}-${month}-${day}`;
    const game = gameByDay.get(playedOn);
    const gameStartedAt = game?.startedAt ?? `${playedOn}T16:00:00.000Z`;
    const gameTitle = game?.title ?? `Турнир ${tab}`;

    for (const row of range.values ?? []) {
      const name = String(row[1] ?? "").trim();
      if (!name || name.toUpperCase() === "ИТОГО") continue;

      const ticketSum = toInt(row[2]);
      const reentriesCount = toInt(row[3]);
      const reentriesSum = toInt(row[4]);
      const doubleReentriesCount = toInt(row[5]);
      const doubleReentriesSum = toInt(row[6]);
      const addonsCount = toInt(row[7]);
      const addonsSum = toInt(row[8]);
      const rawTotal = toInt(row[9]);
      const totalSum = rawTotal || (ticketSum + reentriesSum + doubleReentriesSum + addonsSum);
      const paid = String(row[10] ?? "").trim().toLowerCase() === "да";
      const tier = String(row[11] ?? "").trim() || null;
      const paymentMethod = parsePaymentMethod(row[12], paid);
      const freeEntry = ticketSum === 0;
      const ticketType = freeEntry ? "free" : "regular";

      const key = nicknameKey(name);
      const matches = accountsByKey.get(key) ?? [];
      const accountId = matches.length === 1 ? matches[0] : null;
      if (accountId) matchedAccounts++;
      if (paid && totalSum > 0 && !paymentMethod) paidWithoutMethod++;

      const dedupKey = `${gameStartedAt}::${name}`;
      deduped.set(dedupKey, {
        tournament_id: game?.tournamentId ?? null,
        event_id: game?.eventId ?? null,
        game_started_at: gameStartedAt,
        game_title: gameTitle,
        account_id: accountId,
        player_name: name,
        ticket_type: ticketType,
        free_entry: freeEntry,
        free_reason: null,
        tier,
        ticket_sum: ticketSum,
        reentries_count: reentriesCount,
        reentries_sum: reentriesSum,
        double_reentries_count: doubleReentriesCount,
        double_reentries_sum: doubleReentriesSum,
        addons_count: addonsCount,
        addons_sum: addonsSum,
        total_sum: totalSum,
        paid,
        payment_method: paymentMethod,
        paid_at: paid ? gameStartedAt : null,
      });
    }
  }

  const rows = [...deduped.values()];
  const totalBilled = rows.reduce((s, r) => s + r.total_sum, 0);
  const totalCollected = rows.filter((r) => r.paid).reduce((s, r) => s + r.total_sum, 0);

  console.log(
    `Вкладок: ${tabs.length} (${tabs[0]} .. ${tabs[tabs.length - 1]})\n` +
      `Строк игроков: ${rows.length} (с аккаунтом: ${matchedAccounts})\n` +
      `Начислено: ${totalBilled.toLocaleString("ru-RU")} ₽, оплачено: ${totalCollected.toLocaleString("ru-RU")} ₽\n` +
      `Оплачено без указанного способа (старые вкладки): ${paidWithoutMethod}`,
  );

  if (DRY) {
    console.log("DRY=1 — ничего не записано");
    return;
  }

  let inserted = 0;
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    const saved = await rest("tournament_finances?on_conflict=game_started_at,player_name", {
      body: JSON.stringify(chunk),
      headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
      method: "POST",
    });
    inserted += saved.length;
  }
  console.log(`Записано новых строк: ${inserted} из ${rows.length}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
