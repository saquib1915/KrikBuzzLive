// Fictional exhibition fixtures for the always-live demo.
const teams=[
  {name:'Falcons',squad:['Arjun Rao','Dev Sharma','Rohan Mehta','Kabir Singh','Ishaan Patel','Vijay Nair','Neel Das','Aman Shah','Ravi Kumar','Sahil Joshi','Manav Rao']},
  {name:'Tigers',squad:['Aditya Sen','Viren Kapoor','Rahul Iyer','Karan Sethi','Nikhil Verma','Anil Menon','Parth Jain','Om Reddy','Ajay Roy','Jay Gill','Rahul Bose']},
  {name:'Hawks',squad:['Aarav Sinha','Vihaan Rao','Dhruv Shah','Ritvik Das','Yash Mehta','Krish Nair','Harsh Gill','Samar Jain','Varun Roy','Pranav Joshi','Akash Sen']},
  {name:'Strikers',squad:['Ishan Roy','Rishi Gill','Arnav Sen','Vivaan Jain','Reyansh Rao','Adil Shah','Kunal Das','Farhan Nair','Rajat Mehta','Sameer Reddy','Yuvraj Bose']},
  {name:'Royals',squad:['Naman Shah','Rudra Roy','Ved Kapoor','Siddharth Rao','Ayaan Gill','Darsh Das','Laksh Sen','Punit Jain','Mohit Nair','Ritesh Mehta','Gagan Reddy']},
  {name:'Warriors',squad:['Rahaan Jain','Adit Mehta','Shaurya Nair','Pranay Roy','Tanish Sen','Zain Rao','Suresh Gill','Imran Shah','Naveen Das','Keshav Bose','Deepak Reddy']}
];
export function fixtureAt(index) {
  const i=((index%3)+3)%3;
  return {number:index+1,teams:[teams[i*2],teams[i*2+1]]};
}
export function fixtureIndex(innings,base=3) {
  return innings<base?0:1+Math.floor((innings-base)/2);
}
export function matchContext(s) {
  const index=fixtureIndex(s.innings,s.fixtureBase??3);
  const fixture=fixtureAt(index);
  const side=(s.innings%2===1)?0:1;
  const batting=fixture.teams[side], fielding=fixture.teams[1-side];
  const bowler=fielding.squad[6+s.over%5];
  return {index,fixture,batting,fielding,bowler,next:fixtureAt(index+1)};
}
export function chaseRate(runs,target,legal,maxBalls=120) {
  if(target==null) return null;
  const needed=Math.max(0,target-runs), remaining=Math.max(0,maxBalls-legal);
  if(!needed) return 0;
  return remaining?Number((needed*6/remaining).toFixed(2)):null;
}
