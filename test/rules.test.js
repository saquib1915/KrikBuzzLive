import test from 'node:test';
import assert from 'node:assert/strict';
import { bucketIndex, predictionPoints, predictionTarget } from '../rules.js';

test('bucket boundaries and prediction points',()=>{
  assert.deepEqual([0,5,6,10,11,36].map(bucketIndex),[0,0,1,1,2,2]);
  assert.equal(predictionPoints('0-5',5),10);
  assert.equal(predictionPoints('0-5',6),3);
  assert.equal(predictionPoints('0-5',11),0);
  assert.equal(predictionPoints('11+',10),3);
  assert.equal(predictionPoints('11+',11),10);
  assert.throws(()=>predictionPoints('unknown',5));
});
test('prediction target rolls into the next innings',()=>{
  assert.deepEqual(predictionTarget({innings:1,over:0,overStarted:false}),{innings:1,over:0});
  assert.deepEqual(predictionTarget({innings:1,over:0,overStarted:true}),{innings:1,over:1});
  assert.deepEqual(predictionTarget({innings:1,over:19,overStarted:true}),{innings:2,over:0});
});
