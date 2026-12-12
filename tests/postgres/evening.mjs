import { createHmac } from "node:crypto";
import assert from "node:assert/strict";
export async function runEvening({ context,base,admin,password,sql,session,broadcasts,faults }) {
  const page = await context.newPage();
  page.on("pageerror",error=>console.error(error.message.slice(0,200)));
  page.on("response",response=>{
    if (response.status()>=500) console.error("Page failed",new URL(response.url()).pathname);
  });
  // Production issues a Secure cookie. Keep it confined to our HTTP loopback test.
  let deskCookie;
  const call = async (path, game, body, expected = 200, method = body ? "POST":"GET") => {
    const response = await context.request.fetch(base+"/api/tma/"+path, {
      method, headers:{...(game ? {"x-poker-game":game} : {}),...(deskCookie ? {cookie:deskCookie} : {})}, data:body,
    });
    if (path === "session") deskCookie = response.headers()["set-cookie"]?.split(";")[0];
    const data = await response.json().catch(()=>({error:"Non-JSON response"}));
    assert.equal(response.status(),expected,path+" "+(data.error||"")+" "+(data.message||""));
    return data;
  };
  await call("session",null,{ password });
  await page.goto(base+"/login");
  await page.locator("input[name=email]").fill(admin.email);
  await page.locator("input[name=password]").fill(password);
  await page.getByRole("button",{name:"Войти"}).click();
  await page.waitForURL("**/admin/settings");
  await page.locator("input[placeholder='Вечерний баунти']").fill("Regular");
  await page.getByRole("button",{name:"Сохранить текущую игру"}).click();
  await page.waitForURL("**/admin/settings?template=saved");
  const template = (await call("events")).gameTemplates[0];
  assert.equal(template.name,"Regular");
  const startsAt = new Date(Date.now()+3*3600000-60000).toISOString().slice(0,16);
  const poster = async (title,buyIn) => (await call("events",null,{
    gameTemplateId:template.id,startsAt,title,buyIn,isPublished:true,lateEntryStage:"level:1",
  })).event.id;
  await page.goto(base+"/admin/events");
  await page.locator("select[name=gameTemplate]").selectOption(template.id);
  await page.locator("input[name=startsAt]").fill(startsAt);
  await page.locator("input[name=title]").fill("Main");
  await page.locator("input[name=buyIn]").fill("500");
  await page.locator("select[name=lateEntryStage]").selectOption("level:1");
  await page.locator("input[name=isPublished]").check();
  await page.getByRole("button",{name:"Создать афишу"}).click();
  await page.waitForURL("**/admin/events?saved=1");
  const a = (await call("games")).games.find(g=>g.title==="Main").id;
  const b = await poster("Turbo",700);
  const draft = {title:"Invalid", startsAt, isPublished:true};
  await call("events",null,{...draft,gameTemplateId:"invalid"},400);
  await call("events",null,{...draft,gameTemplateId:"aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"},409);
  await call("events",null,{...draft,gameTemplateId:template.id,lateEntryStage:"level:98"},409);
  await call("events",null,{...draft,gameTemplateId:template.id,startsAt:"invalid"},400);
  assert.equal(sql("select count(*) from tournament_events"),"2");
  await call("events/"+a,null,undefined,409,"DELETE");
  assert.notEqual(a,b);
  assert.equal((await call("games")).games.length,2);
  console.log("Admin login, game snapshot, two posters and TMA login OK");
  const uid = sql("insert into client_bot_users(yandex_id,auth_provider,display_name,profile_submitted_at) values ('test','yandex','Resident',now()) returning id");
  const user = Buffer.from(JSON.stringify({uid,iat:Math.floor(Date.now()/1000)})).toString("base64url");
  const cookie = "club_session="+user+"."+createHmac("sha256",session).update(user).digest("base64url");
  const client = async (path, body, expected=200) => {
    const response = await context.request.fetch(base+"/api/client-tma/"+path, {
      method:body ? "POST":"GET", headers:{cookie}, data:body,
    });
    const data = await response.json().catch(()=>({error:"Non-JSON response"}));
    assert.equal(response.status(),expected,path+" "+(data.error||"")+" "+(data.message||""));
    return data;
  };
  const book = (id,expected) => client("events/"+id+"/signup",{ticketType:"regular"},expected);
  await book(a);
  assert.equal((await book(b,409)).error,"other_game");
  const tickets = async id => (await call("event-signups",id)).signups;
  const ticketA = (await tickets(a))[0];
  assert.equal(ticketA.userId,uid);
  assert.equal((await tickets(b)).length,0);
  await call("event-signups/"+ticketA.id+"/seat",b,{table:1,seat:2},409);
  console.log("Two separate registration lists and rejected cross-game ticket OK");
  await page.goto(base+"/admin/timer?game="+a);
  assert.equal(await page.locator(".admin-header h1").textContent(),"Main");
  await page.goto(base+"/admin/settings?game="+b);
  assert.equal(await page.locator(".admin-header h1").textContent(),"Turbo");
  await page.locator("input[name=parallel]").check();
  await page.getByRole("button",{name:"Сохранить настройки клуба"}).click();
  await page.waitForURL("**/admin/settings?template=saved&game="+b);
  await Promise.all([a,b].map(id=>call("timer/start",id,{})));
  assert.equal((await call("timer",a)).timerState.event_id,a);
  assert.equal((await call("timer",b)).timerState.event_id,b);
  console.log("Scoped admin routes, controls and starts OK");
  const roster = async game => (await call("players",game)).players;
  const seat = async (game,name,seat,expected) => (await call("players",game,{name,table:1,seat},expected)).player;
  const seated = await call("event-signups/"+ticketA.id+"/seat",a,{table:1,seat:4});
  const resident = seated.player;
  assert.equal(resident.accountId,uid);
  assert.equal(resident.statusGames,0);
  await call("cards/paid",b,{playerId:resident.id,paid:true,paymentMethod:"cash"},404);
  await call("cards/paid",a,{playerId:resident.id,paid:true,paymentMethod:"cash"});
  assert.equal((await roster(a)).find(p=>p.id===resident.id).paid,true);
  const screens = await client("events");
  assert.equal(screens.liveGames[a].eventId,a);
  assert.equal(screens.liveGames[b].eventId,b);
  const guest = await seat(a,"Guest",1);
  await seat(a,"Anna",2);
  await seat(a,"Lena",3);
  await seat(b,"Ivan",1);
  await seat(b,"Guest",2,409);
  await call("timer/pause",a,{});
  assert.equal(broadcasts.at(-1),"screen:"+sql("select public_token from tournaments where name='Main'"));
  assert.equal((await call("timer",a)).timerState.status,"paused");
  assert.equal((await call("timer",b)).timerState.status,"running");
  await call("timer/start",a,{});
  const knockout = await call("eliminations",a,{eliminated_id:guest.id,killers:[],uses_reentry:false});
  assert.equal((await roster(a)).find(p=>p.id===guest.id).status,"eliminated");
  await call("players",b,{ name:"Guest",table:1,seat:2,sourcePlayer:guest.id,sourceGame:a });
  assert.equal((await roster(b)).length,2);
  assert.equal((await roster()).length,0);
  await call("eliminations/"+knockout.elimination.id+"/cancel",b,{},404);
  await call("eliminations/"+knockout.elimination.id+"/cancel",a,{},409);
  assert.equal(sql("select count(*) from bounty_log where not cancelled"),"1");
  await call("players/"+guest.id,a,{action:"restore_player",reentry:"none"},409,"PATCH");
  const anna = (await roster(a)).find(p=>p.name==="Anna");
  const extra = await call("eliminations",a,{eliminated_id:anna.id,killers:[],uses_reentry:false});
  const undo = () => context.request.post(base+"/api/tma/eliminations/"+extra.elimination.id+"/cancel",{
    headers:{cookie:deskCookie,"x-poker-game":a},data:{},
  });
  const undos = (await Promise.all([undo(),undo()])).map(r=>r.status()).sort();
  assert.equal(undos[0],200);
  assert.ok([404,409].includes(undos[1]));
  assert.equal((await roster(a)).find(p=>p.id===anna.id).status,"active");
  await call("eliminations",a,{eliminated_id:resident.id,killers:[],uses_reentry:false});
  await book(b);
  const ticketB = (await tickets(b))[0];
  await call("event-signups/"+ticketB.id+"/seat",b,{
    name:"Resident",table:1,seat:3,sourcePlayer:resident.id,sourceGame:a,
  });
  const moved = (await roster(b)).find(p=>p.accountId===uid);
  assert.equal(moved.statusGames,1);
  assert.ok(!moved.paid);
  assert.equal((await roster(a)).find(p=>p.id===resident.id).paid,true);
  console.log("Seats, pause, elimination, single undo and transfer OK");
  await call("timer/start",b,{},409);
  faults.add("GET timer_state:eq."+a);
  await call("timer?scope=control",a,undefined,503);
  faults.add("GET blind_levels:eq."+a);
  await call("timer/next",a,{},503);
  assert.equal((await call("timer",a)).timerState.current_level_index,0);
  faults.add("POST rpc/freeze_game:null");
  await call("timer/finish",a,{},503);
  assert.equal(faults.size,0);
  assert.equal((await call("timer",a)).timerState.status,"running");
  assert.equal((await roster(a)).length,4);
  assert.equal(sql("select count(*) from tournament_results"),"0");
  console.log("Clock read failure, double start and interrupted finish before freeze OK");
  for (const resource of ["tournament_results","tournament_finances","rpc/settle_game"]) {
    faults.add("POST "+resource+":null");
    await call("timer/finish",a,{},503);
    assert.equal(faults.size,0);
    assert.equal((await call("timer?scope=control",a)).finishPending,true);
    assert.equal((await roster(a)).length,4);
    assert.equal((await call("timer",b)).timerState.status,"running");
  }
  console.log("Recoverable result, finance and settlement failures OK");
  await Promise.all([call("timer/finish",a,{}),call("timer/finish",a,{})]);
  assert.equal((await call("timer?scope=control",a)).finishPending,false);
  assert.equal((await roster(a)).length,0);
  assert.equal((await roster(b)).length,3);
  assert.equal(sql("select count(*) from tournament_results"),"4");
  assert.equal(sql("select count(*) from tournament_finances"),"4");
  const victims = (await roster(b)).filter(p=>p.id!==moved.id);
  await call("eliminations",b,{eliminated_id:victims[0].id,killers:[],uses_reentry:false});
  faults.add("POST tournament_results:null");
  const last = await call("eliminations",b,{eliminated_id:victims[1].id,killers:[],uses_reentry:false});
  assert.ok(last.finishWarning);
  assert.equal((await call("timer?scope=control",b)).finishPending,true);
  assert.equal((await roster(b)).length,3);
  await call("timer/finish",b,{});
  await call("timer/finish",b,{});
  assert.equal((await roster(b)).length,0);
  assert.equal(sql("select count(*) from game_runs where settled_at is not null"),"2");
  assert.equal(sql("select count(*) from tournament_results"),"7");
  assert.equal(sql("select count(*) from tournament_finances"),"7");
  assert.equal(sql("select count(distinct event_id) from tournament_results"),"2");
  assert.equal(sql("select count(*) from tournament_results where event_id<>tournament_id"),"0");
  assert.equal(sql("select count(distinct started_at) from tournament_results"),"2");
  console.log("Independent finishes and result attribution OK");
}
