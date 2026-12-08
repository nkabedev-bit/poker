// One-off backfill: imports pre-September (May–August) tournament games from the club's
// main Google Sheet (`GOOGLE_SHEET_ID`) into `public.tournament_finances` using standard
// club prices: 1250 ticket, 1250 single rebuy, 2000 double rebuy, 1250 addon.
//
// Safe to re-run: strictly touches dates before 2026-09-01 and uses
// `on_conflict=game_started_at,player_name` with ignore-duplicates, so September+
// exact finance rows are never modified.
//
// Run inside `club-app`:
//   docker exec -i -e DRY=1 club-app node --input-type=module - < deploy/migrate/import-pre-sept-finances.mjs
//   docker exec -i club-app node --input-type=module - < deploy/migrate/import-pre-sept-finances.mjs
import crypto from "node:crypto";

const YEAR = Number(process.env.YEAR || 2026);
const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const DRY = process.env.DRY === "1";

const TICKET_PRICE = 1250;
const REBUY_PRICE = 1250;
const DOUBLE_REBUY_PRICE = 2000;
const ADDON_PRICE = 1250;

const nicknameKey = (value) =>
  String(value ?? "").toLocaleLowerCase("ru-RU").replace(/[^a-z0-9а-яё]/g, "");

function toInt(value) {
  if (typeof value === "number") return Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
  const cleaned = String(value ?? "").replace(/[^\d.-]/g, "");
  if (!cleaned) return 0;
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? Math.max(0, Math.round(parsed)) : 0;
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
    `https://sheets.googleapis.com/v4/spreadsheets/${process.env.GOOGLE_SHEET_ID}${path}`,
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

function parseTabPlayers(values) {
  const [header = [], ...dataRows] = values;
  const norm = header.map((cell) => String(cell ?? "").trim().toLocaleLowerCase("ru-RU"));

  const addonCol = norm.findIndex((h) => h.includes("аддон"));
  const rebuyCol = norm.findIndex((h) => h === "ребаи" || h === "ре-энтри" && false);
  const doubleCol = norm.findIndex((h) => h.includes("двойн"));
  const rosterPlayerCol = addonCol > 0 ? addonCol - 1 : -1;

  if (addonCol !== -1 && rosterPlayerCol >= 0) {
    // Tabs from 11/06..30/08 with explicit roster block: № | Игрок | Аддоны | Ребаи | Двойной ребай
    const players = [];
    for (const row of dataRows) {
      const name = String(row[rosterPlayerCol] ?? "").trim();
      if (!name || name.toUpperCase() === "ИТОГО") continue;
      const addons = toInt(row[addonCol]);
      const reentries = rebuyCol !== -1 ? toInt(row[rebuyCol]) : 0;
      const doubleReentries = doubleCol !== -1 ? toInt(row[doubleCol]) : 0;
      players.push({ name, addons, reentries, doubleReentries });
    }
    return { mode: "roster", players };
  }

  // Tabs from 21/05..09/06: Standings (Место | Игрок) + Eliminations (Вылетел | ... | Ре-энтри = "Да")
  const placeCol = norm.findIndex((h) => h === "место");
  const standingPlayerCol = placeCol !== -1 ? placeCol + 1 : 6;
  const elimPlayerCol = 0;
  const reentryFlagCol = norm.findIndex((h) => h.includes("ре-энтри") || h.includes("реэнтри"));

  const reentryCounts = new Map();
  if (reentryFlagCol !== -1) {
    for (const row of dataRows) {
      const elimName = String(row[elimPlayerCol] ?? "").trim();
      const flag = String(row[reentryFlagCol] ?? "").trim().toLocaleLowerCase("ru-RU");
      if (!elimName || flag !== "да") continue;
      const key = nicknameKey(elimName);
      if (key) reentryCounts.set(key, (reentryCounts.get(key) ?? 0) + 1);
    }
  }

  const players = [];
  const seen = new Set();
  for (const row of dataRows) {
    const name = String(row[standingPlayerCol] ?? "").trim();
    if (!name || name.toUpperCase() === "ИТОГО") continue;
    const key = nicknameKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    players.push({
      name,
      addons: 0,
      reentries: reentryCounts.get(key) ?? 0,
      doubleReentries: 0,
    });
  }
  return { mode: "standings", players };
}

async function main() {
  const token = await googleToken();
  const meta = await sheets(token, "?fields=sheets.properties.title");
  const preSepTabs = meta.sheets
    .map((sheet) => sheet.properties.title)
    .filter((title) => {
      const match = title.match(/^(\d{2})\/(\d{2})$/);
      return match && Number(match[2]) >= 5 && Number(match[2]) <= 8;
    });

  if (preSepTabs.length === 0) {
    console.log("Не найдено вкладок за май–август.");
    return;
  }

  const [accounts, nickChanges, results] = await Promise.all([
    fetchAll("client_bot_users?select=id,nickname_key&nickname_key=not.is.null"),
    fetchAll("nickname_changes?select=user_id,old_key&old_key=not.is.null"),
    fetchAll("tournament_results?select=played_on,started_at,title,event_id,tournament_id&played_on=gte.2026-05-01&played_on=lt.2026-09-01&order=started_at.asc"),
  ]);

  const accountsByKey = new Map();
  for (const acc of accounts) {
    if (!acc.nickname_key) continue;
    const set = accountsByKey.get(acc.nickname_key) ?? new Set();
    set.add(acc.id);
    accountsByKey.set(acc.nickname_key, set);
  }
  const oldKeyToUser = new Map();
  for (const nc of nickChanges) {
    if (!nc.old_key) continue;
    const set = oldKeyToUser.get(nc.old_key) ?? new Set();
    set.add(nc.user_id);
    oldKeyToUser.set(nc.old_key, set);
  }

  function resolveAccountId(name) {
    const key = nicknameKey(name);
    if (!key) return null;
    const current = accountsByKey.get(key);
    if (current && current.size === 1) return [...current][0];
    const historic = oldKeyToUser.get(key);
    if (historic && historic.size === 1) return [...historic][0];
    return null;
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

  const ranges = preSepTabs.map((tab) => `ranges=${encodeURIComponent(`'${tab}'!A1:P200`)}`).join("&");
  const values = await sheets(token, `/values:batchGet?${ranges}`);

  const deduped = new Map();
  let linkedCount = 0;

  for (const [index, range] of values.valueRanges.entries()) {
    const tab = preSepTabs[index];
    const [day, month] = tab.split("/");
    const playedOn = `${YEAR}-${month}-${day}`;
    const game = gameByDay.get(playedOn);
    const gameStartedAt = game?.startedAt ?? `${playedOn}T16:00:00.000Z`;
    const gameTitle = game?.title ?? `Игра ${tab}`;

    const { players } = parseTabPlayers(range.values ?? []);
    for (const p of players) {
      const accountId = resolveAccountId(p.name);
      if (accountId) linkedCount++;

      const ticketSum = TICKET_PRICE;
      const reentriesSum = p.reentries * REBUY_PRICE;
      const doubleReentriesSum = p.doubleReentries * DOUBLE_REBUY_PRICE;
      const addonsSum = p.addons * ADDON_PRICE;
      const totalSum = ticketSum + reentriesSum + doubleReentriesSum + addonsSum;

      const dedupKey = `${gameStartedAt}::${p.name}`;
      deduped.set(dedupKey, {
        tournament_id: game?.tournamentId ?? null,
        event_id: game?.eventId ?? null,
        game_started_at: gameStartedAt,
        game_title: gameTitle,
        account_id: accountId,
        player_name: p.name,
        ticket_type: "regular",
        free_entry: false,
        free_reason: null,
        tier: null,
        ticket_sum: ticketSum,
        reentries_count: p.reentries,
        reentries_sum: reentriesSum,
        double_reentries_count: p.doubleReentries,
        double_reentries_sum: doubleReentriesSum,
        addons_count: p.addons,
        addons_sum: addonsSum,
        total_sum: totalSum,
        paid: true,
        payment_method: null,
        paid_at: gameStartedAt,
      });
    }
  }

  const rows = [...deduped.values()];
  const totalBilled = rows.reduce((s, r) => s + r.total_sum, 0);
  const totalTickets = rows.reduce((s, r) => s + r.ticket_sum, 0);
  const totalRebuys = rows.reduce((s, r) => s + r.reentries_sum, 0);
  const totalDoubles = rows.reduce((s, r) => s + r.double_reentries_sum, 0);
  const totalAddons = rows.reduce((s, r) => s + r.addons_sum, 0);

  console.log(
    `Вкладок за май–август: ${preSepTabs.length} (${preSepTabs[0]} .. ${preSepTabs[preSepTabs.length - 1]})\n` +
      `Строк игроков: ${rows.length} (привязано к аккаунтам: ${linkedCount})\n` +
      `Итого расчётная выручка: ${totalBilled.toLocaleString("ru-RU")} ₽\n` +
      `  Входы: ${totalTickets.toLocaleString("ru-RU")} ₽\n` +
      `  Ребаи: ${totalRebuys.toLocaleString("ru-RU")} ₽\n` +
      `  Двойные ребаи: ${totalDoubles.toLocaleString("ru-RU")} ₽\n` +
      `  Аддоны: ${totalAddons.toLocaleString("ru-RU")} ₽`,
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
