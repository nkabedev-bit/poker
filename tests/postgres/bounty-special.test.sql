-- Bounty special uses the existing per-knockout points ledger, including on re-entry.
begin;
do $$
declare
  t uuid := gen_random_uuid();
  split jsonb := '[
    {"id":"a","share":0.5,"mysteryPoints":25,"bountyChips":100},
    {"id":"b","share":0.5,"mysteryPoints":25,"bountyChips":100}
  ]';
  result jsonb;
begin
  insert into tournaments(id) values(t);
  insert into tournament_extras(tournament_id,data) values(t,'{
    "players":[{"id":"a","status":"active","stack":1000},
               {"id":"b","status":"active","stack":1000},
               {"id":"c","name":"Ace","status":"active","stack":1000}]
  }');
  perform patch_tournament_settings(t,
    '{"isBounty":true,"bountyType":"standard","bountySpecial":{"nicknames":["Ace"],"points":50}}',
    '{"bountyPoints":10}');
  assert (select data#>>'{settings,bountySpecial,nicknames,0}'='Ace' from tournament_extras where tournament_id=t);
  perform record_player_elimination(t,'c',split,200,50,true,true);
  result := record_player_elimination(t,'c',
    '[{"id":"a","share":1,"mysteryPoints":50,"bountyChips":200}]',200,50,false,true);
  assert (result#>>'{players,0,mysteryBountyPoints}')::numeric = 75;
  assert (result#>>'{players,0,bountyCount}')::numeric = 1.5;
  assert (result#>>'{players,1,mysteryBountyPoints}')::numeric = 25;
  perform cancel_player_elimination(t,'c',null,split,50,true,null);
  select data->'players' into result from tournament_extras where tournament_id=t;
  assert (result#>>'{0,mysteryBountyPoints}')::numeric = 50;
  assert (result#>>'{0,stack}')::numeric = 1200;
  assert (result#>>'{1,mysteryBountyPoints}')::numeric = 0;
  assert (result#>>'{1,bountyCount}')::numeric = 0;
end $$;
rollback;
