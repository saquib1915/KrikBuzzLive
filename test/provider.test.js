import test from 'node:test';
import assert from 'node:assert/strict';

test('provider normalizes scorecards and caches requests',async()=>{
  process.env.CRICKET_API_KEY='test-key';
  let calls=0;
  const original=globalThis.fetch;
  globalThis.fetch=async url=>{
    calls++;
    assert.equal(url.searchParams.get('apikey'),'test-key');
    const data=url.pathname.endsWith('currentMatches')?
      [{id:'abc',name:'A vs B',teams:['A','B'],matchStarted:true,score:[{r:150,w:5,o:20,inning:'A Inning 1'}]}]:
      {name:'A vs B',matchType:'t20',teams:['A','B'],score:[{r:150,w:5,o:20},{r:80,w:2,o:10}],
        scorecard:[{inning:'A',batting:[],bowling:[]},{inning:'B',batting:[{batsman:{name:'Batter'},r:40,b:30}],bowling:[]}]};
    return {ok:true,json:async()=>({status:'success',data})};
  };
  try {
    const provider=await import('../cricket-provider.js');
    assert.equal((await provider.realMatches())[0].name,'A vs B');
    const match=await provider.realScorecard('abc');
    assert.equal(match.cards[1].target,151);
    assert.equal(match.cards[1].requiredRunRate,7.1);
    assert.equal(match.cards[1].batters[0].name,'Batter');
    assert.equal(match.currentBowler,null);
    await provider.realScorecard('abc');assert.equal(calls,2);
    await assert.rejects(provider.realScorecard('../bad'));
  } finally {globalThis.fetch=original;}
});
