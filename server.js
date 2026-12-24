import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { readFileSync, mkdirSync } from 'node:fs';
import { resolve, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buckets, predictionPoints, predictionTarget } from './rules.js';
import { matchContext, fixtureAt, chaseRate } from './match-data.js';
import { realMatches, realScorecard, refreshMs, providerEnabled } from './cricket-provider.js';
import { validCommentary } from './commentary.js';

const root = fileURLToPath(new URL('.', import.meta.url));
const dataDir = process.env.DATA_DIR || resolve(root, 'data');
mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(resolve(dataDir, 'krikbuzz.sqlite'));
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE NOT NULL,name TEXT NOT NULL,password TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'fan');
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,user_id INTEGER NOT NULL,expires INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS matches(id TEXT PRIMARY KEY,state TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS balls(match_id TEXT NOT NULL,seq INTEGER NOT NULL,innings INTEGER NOT NULL,over_num INTEGER NOT NULL,legal INTEGER NOT NULL,runs INTEGER NOT NULL,wicket INTEGER NOT NULL,extra INTEGER NOT NULL,striker TEXT NOT NULL,commentary TEXT NOT NULL,PRIMARY KEY(match_id,seq));
CREATE TABLE IF NOT EXISTS predictions(id INTEGER PRIMARY KEY,match_id TEXT NOT NULL,user_id INTEGER NOT NULL,innings INTEGER NOT NULL,over_num INTEGER NOT NULL,bucket TEXT NOT NULL,points INTEGER,UNIQUE(match_id,user_id,innings,over_num));
CREATE TABLE IF NOT EXISTS chat(id INTEGER PRIMARY KEY,match_id TEXT NOT NULL,user_id INTEGER NOT NULL,text TEXT NOT NULL,created INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS chat_rate ON chat(match_id,user_id,created);`);
const run = (sql,...args) => db.prepare(sql).run(...args);
const get = (sql,...args) => db.prepare(sql).get(...args);
const all = (sql,...args) => db.prepare(sql).all(...args);
// Existing local databases remain usable after the match-detail upgrade.
const ballColumns=new Set(all('PRAGMA table_info(balls)').map(c=>c.name));
for(const column of ['bowler','non_striker']) {
  if(!ballColumns.has(column)) db.exec('ALTER TABLE balls ADD COLUMN '+column+' TEXT');
}
db.exec(`CREATE INDEX IF NOT EXISTS balls_innings_striker ON balls(match_id,innings,striker);
CREATE INDEX IF NOT EXISTS balls_innings_bowler ON balls(match_id,innings,bowler);
CREATE INDEX IF NOT EXISTS balls_innings_over ON balls(match_id,innings,over_num);
CREATE INDEX IF NOT EXISTS balls_innings_seq ON balls(match_id,innings,seq);
CREATE INDEX IF NOT EXISTS predictions_over ON predictions(match_id,innings,over_num);`);
const digest = s => createHash('sha256').update(s).digest('hex');
function passwordHash(p) { const salt=randomBytes(16).toString('hex'); return salt+':'+scryptSync(p,salt,64).toString('hex'); }
function passwordOK(p, stored) { const [salt,key]=stored.split(':'); return timingSafeEqual(scryptSync(p,salt,64),Buffer.from(key,'hex')); }
const publicUser = u => ({id:u.id,email:u.email,name:u.name,role:u.role});
function session(u) { const token=randomBytes(32).toString('hex'); run('INSERT INTO sessions VALUES(?,?,?)',digest(token),u.id,Date.now()+7*86400000); return {token,user:publicUser(u)}; }
function user(req) { const token=/^Bearer (.+)$/.exec(req.headers.authorization||'')?.[1]; return token && get('SELECT u.* FROM users u JOIN sessions s ON s.user_id=u.id WHERE s.token=? AND s.expires>?',digest(token),Date.now()); }
// An optional initial administrator is provisioned only when explicitly configured.
if(process.env.ADMIN_EMAIL && process.env.ADMIN_PASSWORD?.length>=10) {
  const email=process.env.ADMIN_EMAIL.toLowerCase();
  if(!get('SELECT id FROM users WHERE email=?',email)) run('INSERT INTO users(email,name,password,role) VALUES(?,?,?,?)',email,'Administrator',passwordHash(process.env.ADMIN_PASSWORD),'admin');
}
function initial() { return {seq:0,innings:1,fixtureBase:3,over:0,overStarted:false,legal:0,runs:0,wickets:0,striker:0,partner:1,next:2,completed:[],updated:Date.now()}; }
if(!get('SELECT id FROM matches WHERE id=?','demo')) run('INSERT INTO matches VALUES(?,?)','demo',JSON.stringify(initial()));
function state(id) { const row=get('SELECT state FROM matches WHERE id=?',id); return row && JSON.parse(row.state); }
{
  const old=state('demo');
  if(old.fixtureBase==null) {
    // Finish the legacy Falcons/Tigers pairing before rotating fixtures.
    old.fixtureBase=old.innings%2===1?old.innings+2:old.innings+1;
    run('UPDATE matches SET state=? WHERE id=?',JSON.stringify(old),'demo');
  }
}
function publicBall(b) { return {seq:b.seq,innings:b.innings,over:b.over_num,legal:!!b.legal,runs:b.runs,wicket:!!b.wicket,extra:b.extra,striker:b.striker,nonStriker:b.non_striker,bowler:b.bowler,commentary:b.commentary}; }
function snapshot(id,s) {
  const target=predictionTarget(s), ctx=matchContext(s);
  const first=s.innings%2===0?s.completed.find(c=>c.innings===s.innings-1):null;
  const chaseTarget=first?first.runs+1:null;
  const playerStats=name=>get('SELECT COALESCE(SUM(runs),0) runs,COALESCE(SUM(legal),0) balls FROM balls WHERE match_id=? AND innings=? AND striker=?',id,s.innings,name);
  const batter=i=>{const name=ctx.batting.squad[i];return {name,...playerStats(name)};};
  const bowl=get('SELECT COALESCE(SUM(legal),0) balls,COALESCE(SUM(runs+extra),0) runs,COALESCE(SUM(wicket),0) wickets FROM balls WHERE match_id=? AND innings=? AND bowler=?',id,s.innings,ctx.bowler);
  const interval=process.env.SIMULATOR_INTERVAL_MS==='off'?null:Math.min(3000,Math.max(100,Number(process.env.SIMULATOR_INTERVAL_MS)||2500));
  const remaining=(120-s.legal)+(s.innings%2===1?120:0);
  return {id,name:ctx.fixture.teams.map(t=>t.name).join(' vs '),teams:ctx.fixture.teams.map(t=>t.name),
    matchNumber:ctx.fixture.number,inningsInMatch:s.innings%2===1?1:2,battingTeam:ctx.batting.name,fieldingTeam:ctx.fielding.name,
    striker:batter(s.striker),nonStriker:batter(s.partner),bowler:{name:ctx.bowler,...bowl},
    target:chaseTarget,requiredRunRate:chaseRate(s.runs,chaseTarget,s.legal),
    nextMatch:{number:ctx.next.number,teams:ctx.next.teams.map(t=>t.name),estimatedSeconds:interval==null?null:Math.ceil(remaining*interval/1000)},
    seq:s.seq,innings:s.innings,over:s.over,predictInnings:target.innings,predictOver:target.over,legalBalls:s.legal,runs:s.runs,wickets:s.wickets,
    overs:Math.floor(s.legal/6)+'.'+s.legal%6,runRate:s.legal?Number((s.runs*6/s.legal).toFixed(2)):0,updated:s.updated};
}

// Server-to-client WebSocket text frames. Clients only subscribe, so no application frames are required.
const subscribers=new Map();
function frame(payload,opcode=1) { const p=Buffer.from(payload); let h;
  if(p.length<126) h=Buffer.from([0x80|opcode,p.length]);
  else if(p.length<65536) { h=Buffer.alloc(4); h[0]=0x80|opcode; h[1]=126; h.writeUInt16BE(p.length,2); }
  else { h=Buffer.alloc(10); h[0]=0x80|opcode; h[1]=127; h.writeBigUInt64BE(BigInt(p.length),2); }
  return Buffer.concat([h,p]);
}
function broadcast(id,msg) { const packet=frame(JSON.stringify(msg)); for(const socket of subscribers.get(id)||[]) {
  if(socket.destroyed || socket.writableLength>1024*1024) { socket.destroy(); continue; } socket.write(packet);
} }
function fallback(b) { return b.wicket ? `${b.striker} is out! ${b.runs ? b.runs+' run(s) off the delivery.' : 'A wicket falls.'}` : b.extra ? `Wide ball. ${b.extra} extra run.` : b.runs===0 ? `Dot ball to ${b.striker}.` : `${b.striker} scores ${b.runs} run${b.runs===1?'':'s'}.`; }
const llmUrl=process.env.LLM_BASE_URL, llmKey=process.env.LLM_API_KEY, llmModel=process.env.LLM_MODEL;
async function llm(system,input) {
  if(!llmUrl || !llmKey || !llmModel) return null;
  const r=await fetch(llmUrl.replace(/\/$/,'')+'/chat/completions',{method:'POST',headers:{authorization:'Bearer '+llmKey,'content-type':'application/json'},body:JSON.stringify({model:llmModel,temperature:0,messages:[{role:'system',content:system},{role:'user',content:JSON.stringify(input)}]}),signal:AbortSignal.timeout(8000)});
  if(!r.ok) throw Error('Provider unavailable');
  return (await r.json()).choices?.[0]?.message?.content?.trim() || null;
}
function narrate(id,b) {
  // The live path has already committed and broadcast the delivery.
  if(!llmUrl) return;
  void llm('Write one short, lively cricket commentary sentence using only the supplied delivery facts. Never invent a player, score, extra, wicket, or result. If the line contains a number it must be present in the delivery data. Return only the sentence.',b).then(line=>{
    if(!validCommentary(line,b)) return;
    run('UPDATE balls SET commentary=? WHERE match_id=? AND seq=?',line,id,b.seq);
    broadcast(id,{type:'commentary',seq:b.seq,commentary:line});
  }).catch(()=>{});
}
function simulate(id='demo') {
  const s=state(id); if(!s) return null;
  const innings=s.innings, over=s.over;
  const ctx=matchContext(s), roster=ctx.batting.squad;
  const roll=Math.random();
  let extra=roll<0.035?1:0, wicket=!extra && roll>0.94?1:0;
  const r=Math.random();
  let runs=extra||wicket?0:r<.30?0:r<.62?1:r<.76?2:r<.91?4:r<.96?3:6;
  const striker=roster[s.striker], legal=extra?0:1;
  const nonStriker=roster[s.partner], bowler=ctx.bowler;
  const b={seq:++s.seq,innings,over,legal:!!legal,runs,wicket:!!wicket,extra,striker,nonStriker,bowler};
  const commentary=fallback(b);
  run('BEGIN IMMEDIATE');
  try {
    run('INSERT INTO balls(match_id,seq,innings,over_num,legal,runs,wicket,extra,striker,commentary,bowler,non_striker) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',id,b.seq,innings,over,legal,runs,wicket,extra,striker,commentary,bowler,nonStriker);
    s.runs+=runs+extra; s.wickets+=wicket; s.legal+=legal; s.overStarted=true;
    if(wicket && s.next<11) s.striker=s.next++;
    if(runs%2) [s.striker,s.partner]=[s.partner,s.striker];
    if(legal && s.legal%6===0) {
      const sum=get('SELECT COALESCE(SUM(runs+extra),0) n FROM balls WHERE match_id=? AND innings=? AND over_num=?',id,innings,over).n;
      for(const p of all('SELECT id,bucket FROM predictions WHERE match_id=? AND innings=? AND over_num=?',id,innings,over)) {
        run('UPDATE predictions SET points=? WHERE id=?',predictionPoints(p.bucket,sum),p.id);
      }
      s.over++; s.overStarted=false; [s.striker,s.partner]=[s.partner,s.striker];
    }
    const first=innings%2===0?s.completed.find(c=>c.innings===innings-1):null;
    if(s.legal>=120 || s.wickets>=10 || (first && s.runs>=first.runs+1)) {
      // Settle any unfinished final over and close its predictions.
      const sum=get('SELECT COALESCE(SUM(runs+extra),0) n FROM balls WHERE match_id=? AND innings=? AND over_num=?',id,innings,over).n;
      for(const p of all('SELECT id,bucket FROM predictions WHERE match_id=? AND innings=? AND over_num=? AND points IS NULL',id,innings,over)) {
        run('UPDATE predictions SET points=? WHERE id=?',predictionPoints(p.bucket,sum),p.id);
      }
      // A future over in an innings that ended early will never be played.
      run('UPDATE predictions SET points=0 WHERE match_id=? AND innings=? AND points IS NULL',id,innings);
      const summary={innings,runs:s.runs,wickets:s.wickets,legal:s.legal,team:ctx.batting.name,matchNumber:ctx.fixture.number};
      s.completed.push(summary);
      const nextInnings=innings+1, completed=s.completed.slice(-2), seq=s.seq, fixtureBase=s.fixtureBase;
      Object.assign(s,initial(),{seq,innings:nextInnings,completed,fixtureBase});
    }
    s.updated=Date.now();
    run('UPDATE matches SET state=? WHERE id=?',JSON.stringify(s),id); run('COMMIT');
  } catch(e) { run('ROLLBACK'); throw e; }
  const ball={...b,commentary};
    broadcast(id,{type:'ball',...ball,score:snapshot(id,s),scorecard:scorecard(id,s.innings)});
  narrate(id,b);
  return ball;
}

function send(res,status,data) { res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store'}); res.end(JSON.stringify(data)); }
async function body(req) {
  let data=''; for await(const chunk of req) { data+=chunk; if(data.length>16384) throw Object.assign(Error('Request too large'),{status:413}); }
  try { return JSON.parse(data||'{}'); } catch { throw Object.assign(Error('Invalid JSON'),{status:400}); }
}
function chatRows(id) { return all('SELECT c.id,c.text,c.created,u.name FROM chat c JOIN users u ON u.id=c.user_id WHERE c.match_id=? ORDER BY c.id DESC LIMIT 50',id).reverse(); }
function leaderboard(id) { return all('SELECT u.id,u.name,COALESCE(SUM(p.points),0) points,COUNT(p.points) settled FROM predictions p JOIN users u ON u.id=p.user_id WHERE p.match_id=? GROUP BY u.id ORDER BY points DESC,u.name LIMIT 100',id); }
function scorecard(id,innings) {
  const rows=all('SELECT striker name,SUM(runs) runs,SUM(legal) balls,SUM(wicket) dismissed,SUM(CASE WHEN runs=4 THEN 1 ELSE 0 END) fours,SUM(CASE WHEN runs=6 THEN 1 ELSE 0 END) sixes,MIN(seq) first FROM balls WHERE match_id=? AND innings=? GROUP BY striker ORDER BY first',id,innings);
  const extras=get('SELECT COALESCE(SUM(extra),0) n FROM balls WHERE match_id=? AND innings=?',id,innings).n;
  const bowlers=all('SELECT bowler name,SUM(legal) balls,SUM(runs+extra) runs,SUM(wicket) wickets FROM balls WHERE match_id=? AND innings=? AND bowler IS NOT NULL GROUP BY bowler ORDER BY MIN(seq)',id,innings).map(b=>({...b,overs:Math.floor(b.balls/6)+'.'+b.balls%6,economy:b.balls?Number((b.runs*6/b.balls).toFixed(2)):null}));
  const seq=get('SELECT COALESCE(MAX(seq),0) n FROM balls WHERE match_id=? AND innings=?',id,innings).n;
  return {innings,seq,batters:rows.map(({first,...r})=>r),bowlers,extras};
}
function answer(id,q) {
  const s=state(id), lower=q.toLowerCase();
  if(/tomorrow|predict|forecast|will |weather|odds|who won|win chance|next ball/.test(lower)) return 'I cannot answer that from the recorded deliveries.';
  if(/top scorer|highest scorer|most runs|leading scorer/.test(lower)) {
    const row=get('SELECT striker,SUM(runs) n FROM balls WHERE match_id=? AND innings=? GROUP BY striker ORDER BY n DESC,striker LIMIT 1',id,s.innings);
    return row ? `${row.striker} leads this innings with ${row.n} runs.` : 'No batting deliveries have been recorded in this innings yet.';
  }
  if(/run rate|current rate/.test(lower)) return `The current run rate is ${snapshot(id,s).runRate} runs per over.`;
  if(/current score|what.*score|scorecard|how many runs|how many wickets|how many overs|what.*overs/.test(lower)) return `The score is ${s.runs}/${s.wickets} after ${snapshot(id,s).overs} overs.`;
  if(/last ball|last delivery/.test(lower)) return get('SELECT commentary FROM balls WHERE match_id=? ORDER BY seq DESC LIMIT 1',id)?.commentary || 'No deliveries have been recorded yet.';
  return null;
}
async function askMatch(id,q) {
  const direct=answer(id,q);
  if(direct) return direct;
  if(llmUrl && llmKey && llmModel) {
    try {
      const intent=await llm('Classify the question into exactly one of SCORE, RATE, TOP, LAST, or UNSUPPORTED. Only classify questions about the current recorded innings. Return the label only.',{question:q});
      const queries={SCORE:'What is the current score?',RATE:'What is the run rate?',TOP:'Who is the top scorer?',LAST:'What was the last ball?'};
      if(queries[intent]) return answer(id,queries[intent]);
    } catch {}
  }
  return 'I can only answer questions about the recorded score, run rate, top scorer or last ball.';
}
async function moderate(text) {
  // Local fallback remains available when no provider is configured.
  if(/\b(fuck\w*|shit\w*|bitch\w*|asshole\w*|cunt\w*|bastard\w*|kill yourself|kys)\b/i.test(text)) return false;
  if(llmUrl && llmKey && llmModel) {
    try { const result=await llm('Classify chat text as ALLOW or BLOCK. Block insults, hate, threats and harassment. Return only ALLOW or BLOCK.',{text}); return result==='ALLOW'; }
    catch { return false; }
  }
  return true;
}
const server=http.createServer(async(req,res)=>{
  try {
    const url=new URL(req.url,'http://localhost'), path=url.pathname, method=req.method;
    if(path==='/api/health' && method==='GET') return send(res,200,{status:'ok'});
    if(path==='/api/real-matches' && method==='GET') return send(res,200,{enabled:providerEnabled,matches:providerEnabled?await realMatches():[],refreshMs});
    const real=/^\/api\/real-matches\/([^/]+)$/.exec(path);
    if(real && method==='GET') return send(res,200,{match:await realScorecard(real[1]),refreshMs});
    if(path==='/api/auth/signup' && method==='POST') {
      const b=await body(req), email=String(b.email||'').trim().toLowerCase(), name=String(b.name||'').trim(), password=b.password;
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)||email.length>254||!name||name.length>60||typeof password!=='string'||password.length<8||password.length>128) return send(res,400,{error:'Provide a valid email, name and password of 8–128 characters.'});
      if(get('SELECT id FROM users WHERE email=?',email)) return send(res,409,{error:'Email already registered.'});
      const id=run('INSERT INTO users(email,name,password) VALUES(?,?,?)',email,name,passwordHash(password)).lastInsertRowid;
      return send(res,201,session(get('SELECT * FROM users WHERE id=?',id)));
    }
    if(path==='/api/auth/login' && method==='POST') {
      const b=await body(req), u=get('SELECT * FROM users WHERE email=?',String(b.email||'').trim().toLowerCase());
      if(!u||typeof b.password!=='string'||b.password.length>128||!passwordOK(b.password,u.password)) return send(res,401,{error:'Invalid email or password.'});
      return send(res,200,session(u));
    }
    if(path==='/api/matches' && method==='GET') return send(res,200,{matches:all('SELECT id,state FROM matches').map(r=>snapshot(r.id,JSON.parse(r.state)))});
    if(path==='/api/fixtures' && method==='GET') {
      const s=state('demo'), ctx=matchContext(s);
      return send(res,200,{source:'simulated',current:{number:ctx.fixture.number,teams:ctx.fixture.teams.map(t=>t.name)},
        upcoming:[1,2,3].map(n=>{const f=fixtureAt(ctx.index+n);return {number:f.number,teams:f.teams.map(t=>t.name)};})});
    }
    const m=/^\/api\/matches\/([^/]+)(?:\/(balls|scorecard|predictions|leaderboard|chat|ask|simulate))?$/.exec(path);
    if(m) {
      const id=decodeURIComponent(m[1]), action=m[2], s=state(id);
      if(!s) return send(res,404,{error:'Match not found.'});
      if(!action && method==='GET') return send(res,200,{match:snapshot(id,s),completed:s.completed});
      if(action==='scorecard' && method==='GET') {
        const innings=Number(url.searchParams.get('innings')||s.innings);
        if(!Number.isSafeInteger(innings)||innings<1||innings>s.innings) return send(res,400,{error:'Invalid innings.'});
        return send(res,200,scorecard(id,innings));
      }
      if(action==='balls' && method==='GET') {
        const since=Number(url.searchParams.get('since')||0);
        if(!Number.isSafeInteger(since)||since<0) return send(res,400,{error:'Invalid sequence.'});
        return send(res,200,{balls:all('SELECT * FROM balls WHERE match_id=? AND seq>? ORDER BY seq',id,since).map(publicBall)});
      }
      if(action==='leaderboard' && method==='GET') return send(res,200,{leaderboard:leaderboard(id)});
      if(action==='predictions' && method==='GET') {
        const u=user(req); if(!u) return send(res,401,{error:'Sign in to continue.'});
        return send(res,200,{predictions:all('SELECT innings,over_num AS over,bucket,points FROM predictions WHERE match_id=? AND user_id=? ORDER BY innings DESC,over_num DESC LIMIT 50',id,u.id)});
      }
      if(action==='chat' && method==='GET') return send(res,200,{messages:chatRows(id)});
      if(action==='ask' && method==='POST') {
        const b=await body(req);
        if(typeof b.question!=='string'||!b.question.trim()||b.question.length>300) return send(res,400,{error:'Enter a question of up to 300 characters.'});
        return send(res,200,{answer:await askMatch(id,b.question)});
      }
      if(['predictions','chat','simulate'].includes(action)&&method==='POST') {
        const u=user(req); if(!u) return send(res,401,{error:'Sign in to continue.'});
        if(action==='simulate') {
          if(u.role!=='admin') return send(res,403,{error:'Administrator access required.'});
          return send(res,200,{ball:simulate(id)});
        }
        const b=await body(req);
        if(action==='predictions') {
          if(!Number.isInteger(b.innings)||!Number.isInteger(b.over)||!buckets.includes(b.bucket)) return send(res,400,{error:'Invalid prediction.'});
          // Re-read after receiving the request body to enforce the current lock.
          const target=predictionTarget(state(id));
          if(b.innings!==target.innings||b.over!==target.over) return send(res,409,{error:'This over is locked. Predict the next over.'});
          if(get('SELECT id FROM predictions WHERE match_id=? AND user_id=? AND innings=? AND over_num=?',id,u.id,b.innings,b.over)) return send(res,409,{error:'You already predicted this over.'});
          run('INSERT INTO predictions(match_id,user_id,innings,over_num,bucket) VALUES(?,?,?,?,?)',id,u.id,b.innings,b.over,b.bucket);
          return send(res,201,{ok:true});
        }
        const message=typeof b.text==='string'?b.text.trim():'';
        if(!message||message.length>300) return send(res,400,{error:'Message must contain 1–300 characters.'});
        const count=()=>get('SELECT COUNT(*) n FROM chat WHERE match_id=? AND user_id=? AND created>?',id,u.id,Date.now()-10000).n;
        if(count()>=5) return send(res,429,{error:'Please wait before sending another message.'});
        if(!await moderate(message)) return send(res,422,{error:'Message did not pass moderation.'});
        if(count()>=5) return send(res,429,{error:'Please wait before sending another message.'});
        const created=Date.now(), result=run('INSERT INTO chat(match_id,user_id,text,created) VALUES(?,?,?,?)',id,u.id,message,created);
        const msg={id:Number(result.lastInsertRowid),name:u.name,text:message,created};
        broadcast(id,{type:'chat',message:msg}); return send(res,201,{message:msg});
      }
    }
    if(method==='GET' && ['/', '/app.js','/style.css','/sw.js','/manifest.webmanifest','/icon.svg'].includes(path)) {
      const file=path==='/'?'index.html':path.slice(1);
      const types={'.html':'text/html','.js':'text/javascript','.css':'text/css','.webmanifest':'application/manifest+json','.svg':'image/svg+xml'};
      res.writeHead(200,{'content-type':types[extname(file)]||'application/octet-stream'}); return res.end(readFileSync(resolve(root,'public',file)));
    }
    send(res,404,{error:'Not found.'});
  } catch(e) { if(!res.headersSent) send(res,e.status||500,{error:e.status?e.message:'Request failed.'}); }
});
export { server };
server.on('upgrade',(req,socket,head)=>{
  const url=new URL(req.url,'http://localhost'), id=url.searchParams.get('matchId'), since=Number(url.searchParams.get('since')||0);
  const key=req.headers['sec-websocket-key'];
  if(url.pathname!=='/ws'||!id||!state(id)||!Number.isSafeInteger(since)||since<0||!key) { socket.destroy(); return; }
  const accept=createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
  // No await between replay and subscription. The event loop preserves their order.
  for(const b of all('SELECT * FROM balls WHERE match_id=? AND seq>? ORDER BY seq',id,since)) socket.write(frame(JSON.stringify({type:'ball',...publicBall(b)})));
  const current=state(id);
  socket.write(frame(JSON.stringify({type:'snapshot',score:snapshot(id,current),scorecard:scorecard(id,current.innings)})));
  if(!subscribers.has(id)) subscribers.set(id,new Set());
  subscribers.get(id).add(socket);
  const clean=()=>subscribers.get(id)?.delete(socket);
  socket.on('close',clean); socket.on('error',()=>{clean();socket.destroy();});
  // Clients do not send application data. Respond to standard close and ping frames.
  let pending=Buffer.from(head||[]);
  function consume(chunk) {
    pending=Buffer.concat([pending,chunk]);
    while(pending.length>=2) {
      const opcode=pending[0]&15, masked=!!(pending[1]&128), len=pending[1]&127;
      if(!masked||len>125) {socket.destroy();return;}
      if(pending.length<6+len) return;
      const mask=pending.subarray(2,6), payload=Buffer.from(pending.subarray(6,6+len));
      for(let i=0;i<len;i++) payload[i]^=mask[i%4];
      pending=pending.subarray(6+len);
      if(opcode===8) {socket.end(frame(payload,8));return;}
      if(opcode===9) socket.write(frame(payload,10));
      if(opcode===1) {
        try {
          const msg=JSON.parse(payload.toString());
          if(msg.type==='heartbeat')socket.write(frame(JSON.stringify({type:'heartbeat'})));
        } catch {}
      }
    }
  }
  socket.on('data',consume); if(pending.length) consume(Buffer.alloc(0));
});
const port=Number(process.env.PORT||3001);
server.on('error',error=>{
  console.error('Could not start Krikbuzz Live:',error.message);
  if(interval) clearInterval(interval);
  db.close();
  process.exitCode=1;
});
server.listen(port,()=>{
  const actualPort=server.address().port;
  console.log(`Krikbuzz Live listening on http://127.0.0.1:${actualPort}`);
  if(process.send) process.send({type:'ready',port:actualPort});
});
const interval=process.env.SIMULATOR_INTERVAL_MS=== 'off'?null:setInterval(()=>{try{simulate();}catch(e){console.error('Simulation failed',e.message);}},Math.min(3000,Math.max(100,Number(process.env.SIMULATOR_INTERVAL_MS)||2500)));
function shutdown() { if(interval) clearInterval(interval); for(const set of subscribers.values()) for(const socket of set) socket.destroy(); server.close(()=>{db.close();process.exit(0);}); }
process.on('SIGTERM',shutdown); process.on('SIGINT',shutdown);
