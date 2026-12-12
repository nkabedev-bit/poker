// Run against an isolated production build. All game responses are synthetic.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";

const cwd = resolve(process.argv[2] || ".");
assert(cwd !== process.cwd() && existsSync(resolve(cwd, ".next/BUILD_ID")));
assert(!readdirSync(cwd).some(f => f.startsWith(".env")));
const base = "http://127.0.0.1:54992";
const server = spawn(resolve("node_modules/.bin/next"), ["start", "-H", "127.0.0.1", "-p", "54992"], {
  cwd, stdio: "inherit", env: {
    HOME: process.env.HOME, PATH: process.env.PATH, TMPDIR: process.env.TMPDIR,
    NEXT_TELEMETRY_DISABLED:"1", TOURNAMENT_GAMES:"1", NEXT_PUBLIC_SUPABASE_URL:"http://127.0.0.1:54993",
    NEXT_PUBLIC_SUPABASE_ANON_KEY:"local-anon", SUPABASE_SERVICE_ROLE_KEY:"local-service",
    ADMIN_EMAIL:"local@test.invalid", SESSION_SECRET:"only-test-local-session",
  },
});
const a = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const b = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const games = [a,b].map(id => ({
  id, title: id === a ? "Main" : "Turbo", starts_at: new Date().toISOString(), status:"running", players:1,
}));
const writes = [];
const errors = [];
let browser;
try {
  for (let i=0; i<50; i++) {
    await delay(150);
    assert.equal(server.exitCode, null);
    if ((await fetch(base+"/tma/players").catch(()=>null))?.ok) break;
  }
  browser = await chromium.launch(existsSync("/Applications/Google Chrome.app") ? { channel:"chrome" } : {});
  const context = await browser.newContext({ viewport:{width:390,height:844},serviceWorkers:"block" });
  context.setDefaultTimeout(7500);
  context.on("weberror", e => errors.push(e.error().message));
  await context.route("**/*", async route => {
    const req = route.request();
    const url = new URL(req.url());
    if (url.origin !== base) return route.abort();
    if (!url.pathname.startsWith("/api/")) return route.continue();
    const game = req.headers()["x-poker-game"];
    if (req.method() === "POST") writes.push({ path:url.pathname, game, body:req.postDataJSON() });
    const data = {
      me:{role:"floor", gamesEnabled:true}, games:{games}, pulse:{version:"1"},
      timer:{timerState:{status:"not_started", current_level_index:0},blindLevels:[]},
      players:{tablesCount:1, tableFormats:[9], seatsPerTable:9, players:[
        {id:"p1",name:game===a?"Алексей":game===b?"Борис":"Основной",stack:20000,status:"active",table:1,seat:1},
        ...(game===a ? [
          {id:"p2",name:"Гость",stack:0,status:"eliminated"},
          {id:"p3",name:"Резидент",accountId:"account",stack:0,status:"eliminated"},
        ] : []),
      ]},
      "event-signups":{event:{id:game,seatingOpen:true},signups:[{id:"ticket",userId:"account",seated:false}],waitlist:[]},
    };
    return route.fulfill({ json:data[url.pathname.split("/").pop()] ?? {} });
  });
  const first = await context.newPage();
  const second = await context.newPage();
  const open = (page, id="") => page.goto(base+"/tma/players"+(id ? "?game="+id : ""));
  const picker = ".tma-game-picker select";
  const visible = (page, text) => page.getByText(text,{exact:true}).first().waitFor();
  await open(first,a);
  await visible(first,"Алексей");
  await open(second,a);
  await second.locator(picker).selectOption(b);
  await visible(second,"Борис");
  await open(first);
  await visible(first,"Алексей");
  assert.equal(await first.locator(picker).inputValue(), a);
  assert.equal(await second.locator(picker).inputValue(), b);
  await first.getByText("Гость",{exact:true}).first().click();
  await first.getByRole("button",{name:/Turbo/}).click();
  await first.getByRole("button",{name:/Стол 1, место .*, свободно/}).first().click();
  await first.getByRole("button",{name:"Посадить · Гость"}).click();
  await visible(first,"Борис");
  assert.equal(writes.length,1);
  assert.equal(writes[0].path,"/api/tma/players");
  assert.equal(writes[0].game,b);
  assert.equal(writes[0].body.sourceGame,a);
  assert.equal(writes[0].body.sourcePlayer,"p2");
  assert.equal(writes[0].body.table,1);
  assert.ok(writes[0].body.seat>1);
  await open(first,a);
  await first.getByText("Резидент",{exact:true}).first().click();
  await first.getByRole("button",{name:/Turbo/}).click();
  await first.getByRole("button",{name:/Стол 1, место .*, свободно/}).first().click();
  await first.getByRole("button",{name:"Посадить · Резидент"}).click();
  await visible(first,"Борис");
  assert.equal(writes.length,2);
  assert.equal(writes[1].path,"/api/tma/event-signups/ticket/seat");
  assert.equal(writes[1].game,b);
  assert.equal(writes[1].body.sourceGame,a);
  assert.equal(writes[1].body.sourcePlayer,"p3");
  assert.deepEqual(errors,[]);
  console.log("Desk OK, tab selection, independent rosters and transfer request verified");
} catch (error) {
  console.error(errors);
  for (const context of browser?.contexts() ?? []) for (const page of context.pages()) {
    console.error(page.url(), (await page.locator("body").innerText()).slice(0,600));
  }
  throw error;
} finally {
  await browser?.close();
  server.kill();
}
