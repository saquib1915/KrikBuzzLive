import test from 'node:test';
import assert from 'node:assert/strict';
import { matchContext, fixtureAt, chaseRate } from '../match-data.js';

test('fixtures rotate and batting sides and bowlers follow the innings',()=>{
  const first=matchContext({innings:1,over:0,fixtureBase:3});
  assert.equal(first.batting.name,'Falcons');assert.equal(first.fielding.name,'Tigers');
  assert.ok(first.fielding.squad.includes(first.bowler));
  const second=matchContext({innings:2,over:1,fixtureBase:3});
  assert.equal(second.batting.name,'Tigers');assert.notEqual(second.bowler,first.bowler);
  assert.equal(matchContext({innings:3,over:0,fixtureBase:3}).batting.name,'Hawks');
  assert.equal(fixtureAt(3).teams[0].name,'Falcons');
});
test('required rate uses remaining legal balls and handles unavailable targets',()=>{
  assert.equal(chaseRate(80,161,60),8.1);
  assert.equal(chaseRate(161,161,100),0);
  assert.equal(chaseRate(100,161,120),null);
  assert.equal(chaseRate(30,null,12),null);
});
