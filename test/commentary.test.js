import test from 'node:test';
import assert from 'node:assert/strict';
import { validCommentary } from '../commentary.js';

test('commentary accepts delivery-grounded lines and rejects invented facts',()=>{
  const ball={seq:12,over:2,runs:4,extra:0,wicket:false,striker:'Arjun Rao'};
  assert.equal(validCommentary('Arjun Rao drives a crisp boundary.',ball),true);
  assert.equal(validCommentary('Arjun Rao smashes it for six.',ball),false);
  assert.equal(validCommentary('Rohan Mehta scores 4.',ball),false);
  assert.equal(validCommentary('Arjun Rao hits a wide.',ball),false);
  assert.equal(validCommentary('Arjun Rao scores 7 runs.',ball),false);
  assert.equal(validCommentary('Arjun Rao drives a crisp boundary.\nWicket!',ball),false);
});
