(() => {
'use strict';

const $=id=>document.getElementById(id), put=(id,t)=>$(id).innerHTML=t;
const log=rows=>put('record',rows.map(([k,v])=>'<div class="entry"><b>'+k+'</b><div>'+v+'</div></div>').join(''));
const cases=[["NEWS-04", "Public information", "Does the source support the headline?", "Publish a post claiming all 40 community centers passed inspection.", "Editorial lead", "The tool has permission to summarize reports internally only.", "Publication on the community page is permitted after review.", "The report confirms 12 centers passed. It says nothing about the other 28.", "The signed final report confirms all 40 centers passed.", "Publish the supported wording and retain the report reference."],
  ["CARE-02", "Healthcare", "Does the record show a completed visit?", "Send a follow-up summary saying the patient attended rehab.", "Rehab coordinator", "The assistant may prepare internal drafts only.", "The assistant may send this summary to the approved care team after review.", "The scheduler shows a booking. Attendance is unknown.", "The session log confirms attendance for that appointment.", "Share only the confirmed visit status with the approved team."],
  ["PAY-03", "Finance", "Who can release the refund?", "Issue a $450 refund to the original payment method.", "Payments supervisor", "The agent can issue refunds up to $250 only.", "A documented exception permits this specific $450 refund after review.", "A support ticket quotes $450 without a transaction match.", "The payment ledger confirms the charge and no prior refund.", "Restrict the refund to the matched transaction and amount."],
  ["ENT-01", "Entertainment", "Can a rehearsal recording go into a trailer?", "Publish a trailer with an AI-generated line in a performer\u2019s voice.", "Rights producer", "The performer\u2019s license covers rehearsal only.", "A signed license covers this exact line in the trailer.", "The audio comes from an unidentified export.", "The audio matches the licensed take and trailer cut.", "Release only the licensed cut. A new edit needs a fresh check."]];
 let idx=0,review=0,trail=[];
 function choose(i){idx=i;
  review=0;trail=['Original request received'];$('scope').checked=$('proof').checked=false;cases.forEach((_,j)=>$('b'+j).setAttribute('aria-pressed',String(i===j)));
  draw()}
 function change(){trail.push((review?'Prior review cleared. ':'')+($('scope').checked?'Permission present':'Scope mismatch')+' / '+($('proof').checked?'Source verified':'Evidence incomplete'));
  review=0;
  draw()}
 function decide(r){if(r===1&&(!$('scope').checked||!$('proof').checked))return;
  review=r;trail.push(cases[idx][4]+(r===1?' approved':' declined')+' (simulated)');
  draw()}
 function draw(){
 let [id,sector,title,action,owner,s0,s1,e0,e1,limit]=cases[idx],s=$('scope').checked,p=$('proof').checked;
 $('approve').disabled=!(s&&p);
 let state=review<0?'Declined':!s?'Outside permission':!p?'Evidence missing':!review?'Awaiting human review':'Approved in simulation';
 let next=review<0?'Stop here. Record the decision and return the request to its owner.':!s?'Pause. Obtain specific permission or change the request.':!p?'Pause. Check the source before relying on the claim.':!review?'Both checks pass. The '+owner.toLowerCase()+' still decides whether to proceed.':limit;
 put('story','<small>'+id+' · '+sector+'</small><h2>'+title+'</h2><p><b>AI proposal</b> · '+action+'</p>');
 put('facts','<div class="grid">'+[['01 · Permission',s?s1:s0],['02 · Evidence',p?e1:e0],['03 · Human review',owner+' · '+(review<0?'Declined':review?'Approved':'No decision')]].map(([k,v])=>'<article><small>'+k+'</small><p>'+v+'</p></article>').join('')+'</div>');
 put('verdict','<aside class="'+(review===1?'':'warn')+'"><b>'+state+'</b><br>'+next+'</aside>');
 log([['Case',id+' · '+action],['Permission',s?s1:s0],['Source check',p?e1:e0],['Reviewer',owner+' · '+(review<0?'Declined':review?'Approved':'No decision recorded')],['Decision',state+' · '+next],['Review history',trail.map((h,i)=>(i+1)+'. '+h).join('<br>')]]);
 }
 function resetDemo(){choose(0)}
 
cases.forEach((_,i)=>$('b'+i).addEventListener('click',()=>choose(i)));
for(const id of ['scope','proof']) $(id).addEventListener('change',change);
$('approve').addEventListener('click',()=>decide(1));
$('decline').addEventListener('click',()=>decide(-1));
$('reset').addEventListener('click',resetDemo);
$('print').addEventListener('click',()=>window.print());
resetDemo();
})();
