export const buckets=['0-5','6-10','11+'];
export function bucketIndex(runs) { return runs<=5?0:runs<=10?1:2; }
export function predictionPoints(bucket,runs) {
  const index=buckets.indexOf(bucket);
  if(index<0) throw Error('Unknown bucket');
  const distance=Math.abs(index-bucketIndex(runs));
  return distance===0?10:distance===1?3:0;
}
export function predictionTarget(state) {
  if (!state.overStarted) return {innings:state.innings,over:state.over};
  if (state.over>=19) return {innings:state.innings+1,over:0};
  return {innings:state.innings,over:state.over+1};
}
