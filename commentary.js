export function validCommentary(text,b) {
  if(typeof text!=='string'||!text.trim()||text.length>180||/[\r\n\x00-\x1f]/.test(text))return false;
  const numbers=text.match(/\d+(?:\.\d+)?/g)||[];
  const permitted=new Set([b.runs,b.extra,b.over+1,b.seq].map(String));
  if(numbers.some(n=>!permitted.has(n)))return false;
  const dismissal=/\b(wicket|out|dismissed|caught|bowled|run[- ]out|stumped)\b/i.test(text);
  if(dismissal&&!b.wicket)return false;
  if(/\b(wide|no[- ]?ball|extras?)\b/i.test(text)&&!b.extra)return false;
  if(/\b(four|boundary|six)\b/i.test(text)&&![4,6].includes(b.runs))return false;
  if(/\bsix\b/i.test(text)&&b.runs!==6)return false;
  if(/\bfour\b/i.test(text)&&b.runs!==4)return false;
  return typeof b.striker==='string'&&text.toLowerCase().includes(b.striker.toLowerCase());
}
