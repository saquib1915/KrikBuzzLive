import { chaseRate } from './match-data.js';

const cache=new Map();
const key=process.env.CRICKET_API_KEY;
const ttl=Math.max(15000,Number(process.env.CRICKET_REFRESH_MS)||60000);
async function request(endpoint,params={}) {
  if(!key) throw Object.assign(Error('Set CRICKET_API_KEY to enable real matches.'),{status:503});
  const cacheKey=endpoint+JSON.stringify(params), entry=cache.get(cacheKey);
  if(entry && Date.now()-entry.at<ttl) return entry.promise;
  const promise=(async()=>{
    const url=new URL('https://api.cricapi.com/v1/'+endpoint);
    url.searchParams.set('apikey',key);url.searchParams.set('offset','0');
    for(const [k,v] of Object.entries(params))url.searchParams.set(k,v);
    const response=await fetch(url,{signal:AbortSignal.timeout(10000)});
    if(!response.ok) throw Error('Provider request failed');
    const result=await response.json();
    if(result.status!=='success') throw Error('Provider request failed');
    return result.data;
  })();
  cache.set(cacheKey,{at:Date.now(),promise});
  try{return await promise;}catch{cache.delete(cacheKey);throw Object.assign(Error('Cricket data provider is unavailable or its quota has been reached.'),{status:502});}
}
function inningsScore(s) {
  return {label:s.inning||'',runs:Number(s.r)||0,wickets:Number(s.w)||0,overs:s.o??null};
}
export async function realMatches() {
  const rows=await request('currentMatches');
  if(!Array.isArray(rows))return [];
  return rows.map(m=>({id:m.id,name:m.name,teams:m.teams||[],type:m.matchType,status:m.status,
    startsAt:m.dateTimeGMT?m.dateTimeGMT.replace(/Z$/,'')+'Z':m.date||null,venue:m.venue,
    started:!!m.matchStarted,ended:!!m.matchEnded,scores:(m.score||[]).map(inningsScore)}));
}
export async function realScorecard(id) {
  if(!/^[a-zA-Z0-9-]{1,80}$/.test(id))throw Object.assign(Error('Invalid match ID.'),{status:400});
  const m=await request('match_scorecard',{id});
  if(!m || typeof m!=='object')throw Object.assign(Error('Scorecard unavailable.'),{status:404});
  const format=String(m.matchType||'').toLowerCase(), limit=format==='t20'?120:format==='odi'?300:null;
  const cards=(m.scorecard||[]).map((c,index)=>{
    const score=(m.score||[])[index]||{}, runs=Number(score.r)||0;
    const overs=String(score.o??''), parts=overs.split('.'), legal=parts[0]!==''&&/^\d+$/.test(parts[0])?
      Number(parts[0])*6+Number(parts[1]||0):null;
    const first=Number(m.score?.[0]?.r);
    const target=index===1&&limit&&Number.isFinite(first)&&!(/dls|duckworth|revised/i.test(m.status||''))?first+1:null;
    return {label:c.inning||score.inning||'Innings '+(index+1),runs,wickets:Number(score.w)||0,overs:score.o??null,
      runRate:legal?Number((runs*6/legal).toFixed(2)):null,target,requiredRunRate:legal==null?null:chaseRate(runs,target,legal,limit||0),
      batters:(c.batting||[]).map(b=>({name:b.batsman?.name||b.name||'Unknown',runs:b.r??null,balls:b.b??null,dismissal:b.dismissal??null})),
      bowlers:(c.bowling||[]).map(b=>({name:b.bowler?.name||b.name||'Unknown',overs:b.o??null,runs:b.r??null,wickets:b.w??null,economy:b.eco??null}))};
  });
  return {id,name:m.name,venue:m.venue,status:m.status,teams:m.teams||[],cards,
    currentBowler:m.currentBowler?.name||null,currentStriker:m.currentStriker?.name||null,updatedAt:new Date().toISOString()};
}
export const refreshMs=ttl;
export const providerEnabled=!!key;
