// Run from scripts/test-games-db.sh only, against the new private cluster.
// Auth and the broadcast service are simulated. Normal REST calls hit PostgREST.
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { createHmac, randomBytes, randomUUID, scryptSync } from "node:crypto";
import { spawn, execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { existsSync, readdirSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "@playwright/test";
import { runEvening } from "./evening.mjs";

const { PGHOST, PGPORT, PGUSER, PGDATABASE, PATH, HOME, TMPDIR } = process.env;
const cwd = resolve(process.argv[2] || ".");
assert(/^\/tmp\/poker-local\.\w+$/.test(PGHOST));
assert(existsSync(PGHOST+"/data/postmaster.pid"));
assert(cwd.startsWith(resolve("scratch")+"/poker-build.") && existsSync(resolve(cwd,".next/BUILD_ID")));
assert(!readdirSync(cwd).some(f => f.startsWith(".env")));
const host = "127.0.0.1";
const base = "http://127.0.0.1:54992";
const api = "http://127.0.0.1:54993";
const db = "http://127.0.0.1:54994";
const env = { PATH, HOME, TMPDIR };
const sql = query => execFileSync("psql", ["-XAtq","-v","ON_ERROR_STOP=1"], {
  input: query, encoding: "utf8", env: { ...env, PGHOST, PGPORT, PGUSER, PGDATABASE },
}).trim();
const key = randomBytes(36).toString("hex");
const session = randomBytes(24).toString("hex");
const password = randomBytes(12).toString("hex");
const salt = randomBytes(16);
const hash = ["scrypt",salt.toString("base64url"),scryptSync(password,salt,32).toString("base64url")].join("$");
sql("insert into tma_web_passwords(role,password_hash) values ('floor','"+hash+"')");
const admin = { id:randomUUID(),email:"local@test.invalid",role:"authenticated",app_metadata:{},user_metadata:{} };
const encode = data => Buffer.from(JSON.stringify(data)).toString("base64url");
const jwt = role => {
  const body = encode({alg:"HS256",typ:"JWT"})+"."+encode({role,sub:admin.id,exp:Math.floor(Date.now()/1000)+3600});
  return body+"."+createHmac("sha256",key).update(body).digest("base64url");
};
const token = jwt("authenticated");
const broadcasts = [];
const faults = new Set();
const gateway = createServer((req,res) => {
  if (req.url.startsWith("/auth/v1/")) {
    res.setHeader("Content-Type","application/json");
    res.end(JSON.stringify(req.url.startsWith("/auth/v1/user") ? admin : {
      access_token:token, refresh_token:randomUUID(), token_type:"bearer",expires_in:3600,user:admin,
    }));
    return;
  }
  if (req.url === "/realtime/v1/api/broadcast") {
    let payload = "";
    req.on("data",chunk => { payload += chunk; });
    req.on("end",()=>{
      broadcasts.push(JSON.parse(payload).messages[0].topic);
      res.writeHead(204).end();
    });
    return;
  }
  if (!req.url.startsWith("/rest/v1/")) return res.writeHead(404).end();
  const target = new URL(req.url,api);
  const resource = target.pathname.slice(9)+":"+target.searchParams.get("tournament_id");
  if (faults.delete(req.method+" "+resource)) {
    res.writeHead(400,{"Content-Type":"application/json"}).end(JSON.stringify({code:"TEST",message:"Read failed"}));
    return;
  }
  const headers = { ...req.headers,host:host+":54994" };
  if (headers.authorization === "Bearer local-anon") delete headers.authorization;
  const proxy = request({hostname:host,port:54994,method:req.method,path:req.url.slice(8),headers}, upstream => {
    res.writeHead(upstream.statusCode, upstream.headers);
    upstream.pipe(res);
  });
  proxy.on("error", () => res.writeHead(502).end());
  req.pipe(proxy);
});
async function ready(server,url) {
  for (let i=0; i<80; i++) {
    await delay(120);
    assert.equal(server.signalCode,null);
    assert.equal(server.exitCode,null,"local server exited before the test");
    if ((await fetch(url).catch(()=>null))?.ok) return;
  }
  throw Error("Local server failed to start "+url);
}

let browser, app, rest;
try {
  await new Promise((ok,fail)=>gateway.once("error",fail).listen(54993,host,ok));
  rest = spawn(process.env.POSTGREST_BIN || "postgrest", [], {stdio:"inherit", env:{
    ...env, PGRST_SERVER_HOST:host, PGRST_SERVER_PORT:"54994", PGRST_LOG_LEVEL:"warn",
    PGRST_DB_URI:"postgresql://postgres@/rehearsal?host="+PGHOST+"&port="+PGPORT,
    PGRST_DB_ANON_ROLE:"anon", PGRST_JWT_SECRET:key,
  }});
  await ready(rest,db);
  app = spawn(resolve("node_modules/.bin/next"),["start","-H",host,"-p","54992"],{cwd,stdio:"inherit",env:{
    ...env,NEXT_TELEMETRY_DISABLED:"1",TOURNAMENT_GAMES:"1",NEXT_PUBLIC_SUPABASE_URL:api,
    NEXT_PUBLIC_SUPABASE_ANON_KEY:"local-anon",SUPABASE_SERVICE_ROLE_KEY:jwt("service_role"),
    ADMIN_EMAIL:admin.email, SESSION_SECRET:session,
  }});
  await ready(app,base+"/login");
  browser = await chromium.launch(existsSync("/Applications/Google Chrome.app") ? {channel:"chrome"} : {});
  const context = await browser.newContext({serviceWorkers:"block"});
  await context.route("**/*",route => [base,api].includes(new URL(route.request().url()).origin)
    ? route.continue() : route.abort());
  const errors = [];
  context.on("weberror",e=>errors.push(e.error().message));
  context.setDefaultTimeout(7500);
  await runEvening({context,base,admin,password,sql,session,broadcasts,faults});
  assert.deepEqual(errors,[]);
  console.log("Integrated tournament test passed");
} finally {
  await browser?.close();
  app?.kill();
  rest?.kill();
  gateway.close();
  gateway.closeAllConnections();
}
