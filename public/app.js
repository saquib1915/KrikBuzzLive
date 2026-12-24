const $=s=>document.querySelector(s);
const tokenKey='krikbuzz-token';
let token=localStorage.getItem(tokenKey), score=null, last=0, balls=[], bucket=null, signup=false, socket, retry=1000;
let myPredictions=new Map();
try { score=JSON.parse(localStorage.getItem('krikbuzz-score')); } catch {}
const node=(tag,cls,txt)=>{const e=document.createElement(tag);if(cls)e.className=cls;if(txt!==undefined)e.textContent=txt;return e;};
async function api(path,data) {
  const r=await fetch('/api/'+path,{method:data===undefined?'GET':'POST',headers:{...(data===undefined?{}:{'content-type':'application/json'}),...(token?{authorization:'Bearer '+token}:{})},...(data===undefined?{}:{body:JSON.stringify(data)})});
  const result=await r.json();
  if(r.status===401 && token && !path.startsWith('auth/')) {token=null;localStorage.removeItem(tokenKey);myPredictions.clear();$('#account').textContent='Sign in';}
  if(!r.ok) throw Error(result.error||'Request failed'); return result;
}
const matchApi=(action,data)=>api('matches/demo/'+action,data);
function dot(b) {const d=node('span','ball-dot'+(b.wicket?' wicket':b.runs>=4?' boundary':''),b.wicket?'W':b.extra?'Wd':String(b.runs));return d;}
function renderScore() {
  if(!score)return;
  $('#score').textContent=score.runs+'/'+score.wickets;
  $('#overs').textContent=score.overs+' overs';
  $('#rate').textContent=Number(score.runRate).toFixed(2);
  $('#innings').textContent='Innings '+(score.inningsInMatch??score.innings);
  if(score.teams){$('#team1').textContent=score.teams[0];$('#team2').textContent=score.teams[1];}
  $('#match-title').textContent='MATCH '+(score.matchNumber??1)+' · T20 EXHIBITION';
  $('#required-rate').textContent=score.requiredRunRate==null?'—':Number(score.requiredRunRate).toFixed(2);
  $('#chase').textContent=score.target==null?'First innings':'Target '+score.target+' · '+Math.max(0,score.target-score.runs)+' needed';
  for(const [key,prefix] of [['striker','striker'],['nonStriker','partner']]) {
    const p=score[key];$('#'+prefix+'-name').textContent=p?.name??'—';
    $('#'+prefix+'-stats').textContent=p?p.runs+' runs · '+p.balls+' balls':'—';
  }
  const bowler=score.bowler;
  $('#bowler-name').textContent=bowler?.name??'—';
  $('#bowler-stats').textContent=bowler?(Math.floor(bowler.balls/6)+'.'+bowler.balls%6)+' ov · '+bowler.runs+' runs · '+bowler.wickets+' wkts':'—';
  if(score.nextMatch) {
    const next=score.nextMatch, mins=next.estimatedSeconds==null?null:Math.ceil(next.estimatedSeconds/60);
    $('#next-match').textContent=next.teams.join(' vs ')+' · Match '+next.number+(mins==null?'':' · Est. '+mins+' min');
  }
  const first=score.innings%2===1;
  $('#team1label').textContent=first?'Batting':'Fielding'; $('#team2label').textContent=first?'Fielding':'Batting';
  const current=balls.filter(b=>b.innings===score.innings&&b.over===score.over);
  const target=$('#over-balls');target.replaceChildren(...current.map(dot));
  if(!current.length) target.textContent='—';
  const next=score.predictOver, innings=score.predictInnings??score.innings;
  const saved=myPredictions.get(innings+':'+next);
  $('#predict-label').textContent='Innings '+innings+' · Over '+(next+1)+' · Runs to score';
  $('#predict-submit').disabled=!bucket||!!saved;
  $('#predict-status').textContent=saved?'Prediction locked: '+saved.bucket+'.':'10 points for a hit · 3 for the next bucket';
  localStorage.setItem('krikbuzz-score',JSON.stringify(score));
}
function renderFeed() {
  const list=$('#feed-list');list.replaceChildren();
  for(const b of balls.slice(-40).reverse()) {
    const row=node('div','feed-item');
    // Count legal deliveries in the over, including this ball if legal.
    const legal=balls.filter(x=>x.innings===b.innings&&x.over===b.over&&x.seq<=b.seq&&x.legal).length;
    row.append(node('time','',b.over+'.'+(b.legal?legal:legal+1)),dot(b),node('p','',b.commentary));list.append(row);
  }
  if(!balls.length) list.append(node('p','empty','Waiting for the first delivery…'));
}
function addBall(b) { if(b.seq<=last)return; last=b.seq;balls.push(b);if(balls.length>200) balls.shift();renderFeed(); }
function renderChat(messages) {
  const list=$('#chat-list');list.replaceChildren();
  for(const m of messages) {const row=node('div','chat-msg');row.append(node('strong','',m.name),document.createTextNode(m.text));list.append(row);}
  if(!messages.length) list.append(node('p','empty','Be the first to join the conversation.'));
  list.scrollTop=list.scrollHeight;
}
let messages=[];
async function loadChat() {try {messages=(await matchApi('chat')).messages;renderChat(messages);}catch(e){$('#chat-list').textContent=e.message;}}
async function loadPredictions() {
  if(!token)return;
  try {const result=await matchApi('predictions');myPredictions=new Map(result.predictions.map(p=>[p.innings+':'+p.over,p]));renderScore();}
  catch(e){$('#predict-status').textContent=e.message;}
}
async function leaders() {
  try {const rows=(await matchApi('leaderboard')).leaderboard, el=$('#leaderboard');el.replaceChildren();
    if(!rows.length) el.append(node('p','empty','Predictions will appear here.'));
    rows.slice(0,10).forEach((r,i)=>{const row=node('div','leader-row');row.append(node('span','',String(i+1).padStart(2,'0')),node('strong','',r.name),node('b','',r.points+' pts'));el.append(row);});
  }catch(e){$('#leaderboard').textContent=e.message;}
}
let cardRequest=0, renderedCardSeq=-1;
function renderCard(card) {
    if(!card||Number(card.seq??0)<renderedCardSeq)return;
    renderedCardSeq=Number(card.seq??0);
    localStorage.setItem('krikbuzz-card',JSON.stringify(card));
    const el=$('#scorecard-table');el.replaceChildren();
    if(!card.batters.length){el.append(node('p','empty','No batters recorded yet.'));return;}
    const table=node('table','batting-table'), head=node('thead'), hr=node('tr');
    for(const label of ['Batter','R','B','4s','6s']) {const th=node('th','',label);th.scope='col';hr.append(th);}
    head.append(hr);table.append(head);
    const body=node('tbody');
    for(const b of card.batters) {const row=node('tr'), name=node('th','',b.name+(b.dismissed?'':' *'));name.scope='row';row.append(name);
      for(const n of [b.runs,b.balls,b.fours,b.sixes])row.append(node('td','',n));body.append(row);}
    table.append(body);el.append(table,node('p','hint','Extras: '+card.extras+' · * Not out'));
    if(card.bowlers?.length) {
      const title=node('h3','','Bowling figures'), bt=node('table','batting-table'), bh=node('thead'), br=node('tr');
      for(const label of ['Bowler','O','R','W','Econ']) {const th=node('th','',label);th.scope='col';br.append(th);}
      bh.append(br);bt.append(bh);const bd=node('tbody');
      for(const b of card.bowlers){const row=node('tr'),th=node('th','',b.name);th.scope='row';row.append(th);
        for(const value of [b.overs,b.runs,b.wickets,b.economy??'—'])row.append(node('td','',value));bd.append(row);}
      bt.append(bd);el.append(title,bt);
    }
}
async function loadCard() {
  const request=++cardRequest;
  try {
    const card=await matchApi('scorecard');
    if(request===cardRequest)renderCard(card);
  }catch(e){
    if(request!==cardRequest)return;
    const cached=JSON.parse(localStorage.getItem('krikbuzz-card')||'null');
    if(cached)renderCard(cached);else $('#scorecard-table').textContent=e.message;
  }
}
function connection(label,offline=false) {const c=$('#connection');c.classList.toggle('offline',offline);c.replaceChildren(node('i'),document.createTextNode(' '+label));}
function connect() {
  const proto=location.protocol==='https:'?'wss:':'ws:';
  socket=new WebSocket(proto+'//'+location.host+'/ws?matchId=demo&since='+last);
  let heartbeat;
  socket.onopen=()=>{retry=1000;connection('Connected');void loadChat();void loadPredictions();clearInterval(heartbeat);heartbeat=setInterval(()=>{if(socket.readyState===WebSocket.OPEN)socket.send(JSON.stringify({type:'heartbeat'}));},30000);};
  socket.onmessage=event=>{
    const m=JSON.parse(event.data);
    if(m.type==='ball') {addBall(m);if(m.score) score=m.score;renderScore();if(m.scorecard)renderCard(m.scorecard);if(m.score&&m.score.legalBalls%6===0) void leaders();}
    if(m.type==='snapshot') {score=m.score;renderScore();if(m.scorecard)renderCard(m.scorecard);}
    if(m.type==='commentary') {const b=balls.find(b=>b.seq===m.seq);if(b){b.commentary=m.commentary;renderFeed();}}
    if(m.type==='chat'&&!messages.some(x=>x.id===m.message.id)) {messages.push(m.message);messages=messages.slice(-50);renderChat(messages);}
  };
  socket.onclose=()=>{clearInterval(heartbeat);connection('Reconnecting',true);setTimeout(connect,retry);retry=Math.min(15000,retry*2);};
  socket.onerror=()=>socket.close();
}
async function init() {
  if(score) renderScore();
  try {
    const {match}=await api('matches/demo'); score=match;
    // Load a recent window for a new page, then subscribe from its final sequence.
    const since=Math.max(0,match.seq-60);
    balls=(await matchApi('balls?since='+since)).balls;
    last=balls.at(-1)?.seq||0;renderFeed();renderScore();
  } catch(e) {connection('Offline',true);$('#feed-list').textContent='Unable to load the live feed. Reconnecting…';}
  connect();void leaders();void loadCard();
}
function authOpen() {$('#auth-error').textContent='';$('#auth-dialog').showModal();}
$('#account').onclick=()=>{
  if(token) {token=null;localStorage.removeItem(tokenKey);myPredictions.clear();$('#account').textContent='Sign in';renderScore();return;}
  authOpen();
};
if(token) $('#account').textContent='Sign out';
$('#close-auth').onclick=()=>$('#auth-dialog').close();
$('#toggle-auth').onclick=()=>{
  signup=!signup;$('#name-label').hidden=!signup;$('#auth-name').required=signup;
  $('#auth-title').textContent=signup?'Create account':'Sign in';$('#auth-submit').textContent=signup?'Create account':'Sign in';
  $('#toggle-auth').textContent=signup?'Already have an account? Sign in':'Create an account';
  $('#auth-password').autocomplete=signup?'new-password':'current-password';$('#auth-error').textContent='';
};
$('#auth-form').onsubmit=async e=>{
  e.preventDefault();try {
    const r=await api('auth/'+(signup?'signup':'login'),{email:$('#auth-email').value,password:$('#auth-password').value,name:$('#auth-name').value});
    token=r.token;localStorage.setItem(tokenKey,token);$('#account').textContent='Sign out';$('#auth-dialog').close();$('#auth-password').value='';void loadPredictions();
  }catch(e){$('#auth-error').textContent=e.message;}
};
document.querySelectorAll('[data-bucket]').forEach(btn=>{
  btn.setAttribute('aria-pressed','false');
  btn.onclick=()=>{bucket=btn.dataset.bucket;document.querySelectorAll('[data-bucket]').forEach(b=>b.setAttribute('aria-pressed',String(b===btn)));renderScore();};
});
$('#predict-submit').onclick=async()=>{
  if(!token)return authOpen();
  if(!score||!bucket)return;
  const over=score.predictOver, innings=score.predictInnings??score.innings, selected=bucket;
  try {await matchApi('predictions',{innings,over,bucket:selected});myPredictions.set(innings+':'+over,{bucket:selected});bucket=null;document.querySelectorAll('[data-bucket]').forEach(b=>b.setAttribute('aria-pressed','false'));renderScore();void leaders();}
  catch(e){$('#predict-status').textContent=e.message;}
};
$('#chat-form').onsubmit=async e=>{
  e.preventDefault();if(!token)return authOpen();
  try {await matchApi('chat',{text:$('#chat-text').value});$('#chat-text').value='';}
  catch(e){$('#chat-list').append(node('p','response',e.message));}
};
async function ask(question) {
  $('#answer').textContent='Checking match data…';
  try {$('#answer').textContent=(await matchApi('ask',{question})).answer;}catch(e){$('#answer').textContent=e.message;}
}
$('#ask-form').onsubmit=e=>{e.preventDefault();void ask($('#question').value);};
document.querySelectorAll('[data-question]').forEach(b=>b.onclick=()=>{void ask(b.dataset.question);});
if('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(()=>{});
let realRefresh=60000, realTimer, realBusy=false;
async function refreshReal() {
  if(realBusy)return;
  realBusy=true;
  try {
    const result=await api('real-matches'), select=$('#real-select'), selected=select.value;
    realRefresh=Math.max(15000,result.refreshMs||60000);
    if(!result.enabled) {
      $('#real-status').textContent='Set CRICKET_API_KEY on the server to enable real fixtures and scores.';
      select.disabled=true;$('#real-overview').replaceChildren();return;
    }
    select.disabled=false;
    const rows=result.matches.filter(m=>!m.ended).sort((a,b)=>Number(b.started)-Number(a.started)||String(a.startsAt).localeCompare(String(b.startsAt)));
    const overview=$('#real-overview');overview.replaceChildren();
    for(const [label,list] of [['Live now',rows.filter(m=>m.started)],['Upcoming',rows.filter(m=>!m.started)]]) {
      if(!list.length)continue;
      overview.append(node('h3','',label));
      for(const m of list.slice(0,5)) {
        const button=node('button','fixture-link',m.name+(m.started?' · '+m.scores.map(s=>s.runs+'/'+s.wickets+' ('+(s.overs??'—')+' ov)').join(' | '):' · '+(m.startsAt?new Date(m.startsAt).toLocaleString():'Time TBD')));
        button.onclick=()=>{select.value=m.id;select.dispatchEvent(new Event('change'));};
        overview.append(button);
      }
    }
    select.replaceChildren(new Option('Choose a match',''));
    for(const m of rows) select.add(new Option((m.started?'Live · ':'Upcoming · ')+m.name,m.id));
    if(rows.some(m=>m.id===selected))select.value=selected;
    $('#real-status').textContent=rows.length?'Provider feed · refreshes every '+Math.round(realRefresh/1000)+' seconds.':'No current or upcoming matches returned.';
    if(select.value) await loadRealDetail(select.value);
    else $('#real-detail').replaceChildren();
  } catch(e) {$('#real-status').textContent=e.message;}
  finally {realBusy=false;clearTimeout(realTimer);realTimer=setTimeout(refreshReal,realRefresh);}
}
async function loadRealDetail(id) {
  const el=$('#real-detail');
  try {
    const {match}=await api('real-matches/'+encodeURIComponent(id));
    if($('#real-select').value!==id)return;
    el.replaceChildren(node('h3','',match.name),node('p','muted',[match.status,match.venue].filter(Boolean).join(' · ')));
    if(match.currentStriker||match.currentBowler) el.append(node('p','', 'Striker: '+(match.currentStriker||'Unavailable')+' · Bowler: '+(match.currentBowler||'Unavailable')));
    else el.append(node('p','hint','The provider has not supplied the current striker or bowler.'));
    if(!match.cards.length)el.append(node('p','empty','Scorecard not available yet.'));
    for(const c of match.cards) {
      el.append(node('h3','',c.label),node('p','',c.runs+'/'+c.wickets+' ('+(c.overs??'—')+' ov) · RR '+(c.runRate??'—')+' · RRR '+(c.requiredRunRate??'—')+(c.target==null?'':' · Target '+c.target)));
      for(const b of c.batters) el.append(node('div','leader-row',b.name+' · '+(b.runs??'—')+' runs / '+(b.balls??'—')+' balls'));
      for(const b of c.bowlers) el.append(node('div','leader-row',b.name+' · '+(b.overs??'—')+' ov · '+(b.runs??'—')+' runs · '+(b.wickets??'—')+' wkts'));
    }
    el.append(node('p','hint','Fetched '+new Date(match.updatedAt).toLocaleTimeString()));
  } catch(e){if($('#real-select').value===id)el.textContent=e.message;}
}
$('#real-select').onchange=()=>{const id=$('#real-select').value;if(id){$('#real-detail').textContent='Loading scorecard…';void loadRealDetail(id);}else $('#real-detail').replaceChildren();};
void refreshReal();
void init();
