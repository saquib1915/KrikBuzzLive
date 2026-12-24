import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, dirname } from 'node:path';
import { once } from 'node:events';

test('API, scoring, moderation and 50-client ordered replay', {timeout:30000}, async()=>{
  const dir=mkdtempSync(join(tmpdir(),'krikbuzz-test-'));
  const child=spawn(process.execPath,['server.js'],{cwd:resolve('.'),env:{...process.env,PORT:'0',DATA_DIR:dir,SIMULATOR_INTERVAL_MS:'off',ADMIN_EMAIL:'admin@example.test',ADMIN_PASSWORD:'test-admin-password',LLM_BASE_URL:'',LLM_API_KEY:'',LLM_MODEL:''},stdio:['ignore','pipe','pipe']});
  const sockets=[];
  try {
    let output='';
    const port=await new Promise((accept,reject)=>{
      child.stdout.on('data',chunk=>{output+=chunk;const m=/127\.0\.0\.1:(\d+)/.exec(output);if(m)accept(Number(m[1]));});
      child.once('exit',code=>reject(Error('Server exited '+code)));
    });
    const base='http://127.0.0.1:'+port;
    async function request(path,data,token) {
      const r=await fetch(base+'/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{'content-type':'application/json'}),...(token?{authorization:'Bearer '+token}:{})},...(data===undefined?{}:{body:JSON.stringify(data)})});
      return {status:r.status,body:await r.json()};
    }
    assert.deepEqual((await request('health')).body,{status:'ok'});
    assert.equal((await request('matches')).body.matches[0].id,'demo');
    const initial=(await request('matches/demo')).body.match;
    assert.equal(initial.battingTeam,'Falcons');assert.equal(initial.fieldingTeam,'Tigers');
    assert.ok(initial.striker.name);assert.ok(initial.nonStriker.name);assert.ok(initial.bowler.name);
    assert.equal(initial.requiredRunRate,null);
    assert.deepEqual((await request('fixtures')).body.upcoming[0].teams,['Hawks','Strikers']);
    assert.equal((await request('real-matches')).body.enabled,false);
    const fan=await request('auth/signup',{email:'fan@example.test',password:'password123',name:'Fan'});
    assert.equal(fan.status,201);assert.equal(fan.body.user.role,'fan');
    const token=fan.body.token;
    assert.equal((await request('auth/login',{email:'fan@example.test',password:'bad'})).status,401);
    assert.equal((await request('auth/login',{email:'fan@example.test',password:'password123'})).status,200);
    assert.equal((await request('matches/demo/simulate',{},token)).status,403);
    const admin=(await request('auth/login',{email:'admin@example.test',password:'test-admin-password'})).body.token;
    const pred={innings:1,over:0,bucket:'0-5'};
    assert.equal((await request('matches/demo/predictions',pred,token)).status,201);
    assert.equal((await request('matches/demo/predictions',pred,token)).status,409);
    await request('matches/demo/simulate',{},admin);
    assert.equal((await request('matches/demo/predictions',pred,token)).status,409);
    for(let i=0;i<7;i++) await request('matches/demo/simulate',{},admin);
    const balls=(await request('matches/demo/balls?since=2')).body.balls;
    assert.deepEqual(balls.map(b=>b.seq),[3,4,5,6,7,8]);
    const first=(await request('matches/demo/balls?since=0')).body.balls;
    const over0=first.filter(b=>b.over===0);
    const runs=over0.reduce((n,b)=>n+b.runs+b.extra,0);
    const expected=runs<=5?10:runs<=10?3:0;
    assert.equal((await request('matches/demo/leaderboard')).body.leaderboard[0].points,expected);
    const score=(await request('matches/demo')).body.match;
    assert.ok(first.every(b=>b.bowler&&b.nonStriker));
    assert.ok((await request('matches/demo/scorecard')).body.bowlers.length>0);
    assert.equal(score.legalBalls,first.filter(b=>b.legal).length);
    assert.equal(score.runs,first.reduce((n,b)=>n+b.runs+b.extra,0));
    assert.match((await request('matches/demo/ask',{question:'Who is the top scorer?'})).body.answer,/runs/);
    assert.match((await request('matches/demo/ask',{question:'What is the weather tomorrow?'})).body.answer,/cannot/);
    assert.equal((await request('matches/demo/chat',{text:'you are a fucking idiot'},token)).status,422);
    for(let i=0;i<5;i++) assert.equal((await request('matches/demo/chat',{text:'Great over '+i},token)).status,201);
    assert.equal((await request('matches/demo/chat',{text:'One more'},token)).status,429);
    const received=Array.from({length:50},()=>[]),cards=[],liveCards=[];
    await Promise.all(received.map(async(list)=>{
      const ws=new WebSocket('ws://127.0.0.1:'+port+'/ws?matchId=demo&since=5');sockets.push(ws);
      const ready=new Promise((accept,reject)=>{ws.addEventListener('message',e=>{const m=JSON.parse(e.data);if(m.type==='ball'){list.push(m.seq);liveCards.push(m.scorecard);}if(m.type==='snapshot'){cards.push(m.scorecard);accept();}});ws.addEventListener('error',reject);});
      await ready;
    }));
    received.forEach(list=>assert.deepEqual(list,[6,7,8]));
    assert.equal(cards.length,50);assert.ok(cards.every(c=>c.seq===8));
    const heartbeat=new Promise(accept=>sockets[0].addEventListener('message',function handler(e){const m=JSON.parse(e.data);if(m.type==='heartbeat'){sockets[0].removeEventListener('message',handler);accept();}}));
    sockets[0].send(JSON.stringify({type:'heartbeat'}));await heartbeat;
    const liveBall=await request('matches/demo/simulate',{},admin);
    assert.ok(liveBall.body.ball.bowler);
    // The realtime frame is the canonical place to deliver the updated scorecard.
    const scorecard=(await request('matches/demo/scorecard')).body;
    assert.equal(scorecard.seq,9);
    const deadline=Date.now()+1000;
    while(received.some(l=>l.at(-1)!==9)&&Date.now()<deadline) await new Promise(r=>setTimeout(r,10));
    received.forEach(list=>assert.deepEqual(list,[6,7,8,9]));
    assert.equal(liveCards.filter(c=>c?.seq===9).length,50);
  } finally {
    for(const ws of sockets) ws.close();
    child.kill(); if(child.exitCode===null) await once(child,'exit');
    assert.equal(dirname(resolve(dir)),resolve(tmpdir()));
    assert.ok(dir.split(/[\\/]/).at(-1).startsWith('krikbuzz-test-'));
    rmSync(dir,{recursive:true,force:true});
  }
});
