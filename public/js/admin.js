const $=selector=>document.querySelector(selector);
let csrf=null,method='key',section='members',cursor='',nextCursor=null,busy=false,otpEnabled=false;
// Members who joined with a service show it, since their username was made up by the server.
const who=member=>member.provider?`${member.provider} 회원`:member.username;
function status(message='',error=false,login=false){const el=$(login?'#admin-login-status':'#admin-status');el.textContent=message;el.classList.toggle('is-error',error);}
async function api(path,body){
 const response=await fetch('/api/admin/'+path,{method:body?'POST':'GET',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'application/json',...(csrf?{'X-CSRF-Token':csrf}:{})},...(body?{body:JSON.stringify(body)}:{})});
 const data=await response.json();if(!response.ok||!data.ok){if(response.status===401&&csrf){csrf=null;showLogin();}throw new Error(data.error||'요청을 처리하지 못했어요.');}return data;
}
function clearEnrollment(){$('#otp-qr').replaceChildren();$('#otp-seed').value='';$('#otp-confirm-code').value='';$('#otp-enrollment').hidden=true;}
function renderOtpQr(qr){
 const {size,bits}=qr||{};
 if(!Number.isInteger(size)||size<21||size>177||(size-21)%4!==0||
    typeof bits!=='string'||bits.length!==size*size||/[^01]/.test(bits)){
  throw new Error('OTP 등록 QR 코드를 표시할 수 없어요.');
 }
 const namespace='http://www.w3.org/2000/svg';
 const svg=document.createElementNS(namespace,'svg');
 svg.setAttribute('viewBox',`0 0 ${size+8} ${size+8}`);
 svg.setAttribute('role','img');
 svg.setAttribute('aria-label','OTP 등록 QR 코드');
 svg.setAttribute('shape-rendering','crispEdges');
 const background=document.createElementNS(namespace,'rect');
 background.setAttribute('width','100%');
 background.setAttribute('height','100%');
 background.setAttribute('fill','white');
 const modules=document.createElementNS(namespace,'path');
 let path='';
 for(let index=0;index<bits.length;index++){
  if(bits[index]==='1')path+=`M${index%size+4} ${Math.floor(index/size)+4}h1v1h-1z`;
 }
 modules.setAttribute('d',path);
 modules.setAttribute('fill','black');
 svg.append(background,modules);
 $('#otp-qr').replaceChildren(svg);
}
function chooseMethod(value){method=value;$('#admin-key-field').hidden=method!=='key';$('#admin-otp-field').hidden=method!=='otp';document.querySelectorAll('[data-method]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.method===method)));$('#admin-key').value='';$('#admin-otp').value='';status('',false,true);}
function invalid(input){const field=input.closest('.auth-field');field.classList.add('is-invalid');field.classList.remove('auth-shake');void field.offsetWidth;field.classList.add('auth-shake');}
function showLogin(){$('#admin-login').hidden=false;$('#admin-workspace').hidden=true;$('#admin-logout').hidden=true;clearEnrollment();}
async function showWorkspace(){$('#admin-login').hidden=true;$('#admin-workspace').hidden=false;$('#admin-logout').hidden=false;$('#admin-key').value='';$('#admin-otp').value='';await load();}
document.querySelectorAll('[data-method]').forEach(button=>button.addEventListener('click',()=>{if(!busy)chooseMethod(button.dataset.method);}));
$('#admin-login-form').addEventListener('submit',async event=>{
 event.preventDefault();if(busy)return;status('',false,true);const input=$(method==='key'?'#admin-key':'#admin-otp');input.closest('.auth-field').classList.remove('is-invalid');
 const value=input.value.trim();if(!(method==='key'?/^[a-f0-9]{64}$/:/^\d{6}$/).test(value)){invalid(input);status(method==='key'?'일회용 키를 확인해 주세요.':'OTP 6자리를 입력해 주세요.',true,true);input.focus();return;}
 busy=true;const button=event.target.querySelector('[type="submit"]');button.disabled=true;button.setAttribute('aria-busy','true');
 try{const data=await api('login',method==='key'?{method,key:value}:{method,code:value});csrf=data.csrf;busy=false;await showWorkspace();}
 catch(error){invalid(input);status(error.message,true,true);}
 finally{input.value='';busy=false;button.disabled=false;button.removeAttribute('aria-busy');}
});
function node(tag,text,className){const el=document.createElement(tag);if(text!==undefined)el.textContent=text;if(className)el.className=className;return el;}
function time(value){return new Intl.DateTimeFormat('ko-KR',{dateStyle:'short',timeStyle:'short',timeZone:'Asia/Seoul'}).format(new Date(Number(value)));}
function day(value){return new Intl.DateTimeFormat('ko-KR',{dateStyle:'short',timeZone:'Asia/Seoul'}).format(new Date(Number(value)));}
function table(headers){const wrap=node('div',undefined,'admin-table-wrap'),table=node('table'),head=node('thead'),row=node('tr');headers.forEach(text=>{const th=node('th',text);th.scope='col';row.append(th);});head.append(row);table.append(head);const body=node('tbody');table.append(body);wrap.append(table);$('#admin-list').replaceChildren(wrap);return body;}
// Narrow screens show each row as a card, so every cell carries its column name.
function label(body){const names=[...body.parentNode.tHead.rows[0].cells].map(th=>th.textContent);for(const row of body.rows)for(const cell of row.cells)if(cell.colSpan===1&&!cell.querySelector('.admin-row-actions'))cell.dataset.label=names[cell.cellIndex];}
function button(label,task){const el=node('button',label);el.type='button';el.addEventListener('click',()=>{void perform(el,task);});return el;}
async function perform(button,task){
 if(busy)return;busy=true;button.disabled=true;button.setAttribute('aria-busy','true');status('');
 try{await task();busy=false;await load();status('처리했어요.');}catch(error){status(error.message,true);}finally{busy=false;if(button.isConnected){button.disabled=false;button.removeAttribute('aria-busy');}}
}
function profile(member){return [[member.student_grade,'학년'],[member.student_class,'반'],[member.student_number,'번']].filter(([value])=>value!=null).map(([value,unit])=>value+unit).join(' ');}
// On phones a member is one line; tapping the name opens the rest of the row in place.
function toggle(member,row){
 const el=node('button',undefined,'admin-row-toggle');el.type='button';el.setAttribute('aria-expanded','false');
 el.append(node('strong',who(member)),node('span',(profile(member)||'학년·반·번호 미입력')+', 학생 '+(member.student_verified_at?'인증':'미인증'),'admin-sub'),node('span',member.email||'','admin-sub admin-toggle-email'));
 el.addEventListener('click',()=>{const open=!row.classList.contains('is-open');row.classList.toggle('is-open',open);el.setAttribute('aria-expanded',String(open));});
 return el;
}
function marketing(member){
 const cell=node('td');cell.append(node('span',member.marketing_email?'동의':'미동의',member.marketing_email?undefined:'admin-empty'));
 if(member.marketing_email_at!=null)cell.append(node('span',(member.marketing_email?'동의일 ':'철회일 ')+day(member.marketing_email_at),'admin-sub'));
 return cell;
}
// Promotional mail: the first press arms the button, the second sends batch after batch until no one is left.
function renderCampaign(c){
 const box=node('div',undefined,'admin-campaign');
 const count=node('p',`보낼 사람 ${c.pending}명, 보낸 사람 ${c.sent}명`);box.append(node('strong',c.subject),count,node('p',!c.ready?'수신 거부 키나 메일 발송 설정이 없어 보낼 수 없어요.':!c.windowOpen?'광고 메일은 오전 8시부터 오후 9시 전까지만 보낼 수 있어요.':'마케팅 수신에 동의한 회원에게만 보내요.','admin-note'));
 if(c.ready&&c.windowOpen&&c.pending>0){
  const send=node('button',`${c.pending}명에게 보내기`);send.type='button';
  send.addEventListener('click',()=>{
   if(!send.dataset.armed){send.dataset.armed='1';send.textContent=`한 번 더 누르면 ${c.pending}명에게 보내요`;return;}
   void perform(send,async()=>{let left;do{const r=await api('campaign',{campaign:c.id});if(r.failed)throw new Error(`${r.sent}명에게 보낸 뒤 발송이 실패했어요. 잠시 후 다시 시도해 주세요.`);left=r.remaining;count.textContent=`보낼 사람 ${left}명, 보낸 사람 ${c.sent+c.pending-left}명`;}while(left>0);});
  });
  box.append(send);
 }
 $('#admin-list').replaceChildren(box);
}
function renderMembers(data){
 const body=table(['아이디 / 이메일','가입일','이메일 인증','학생 인증','학년·반·번호','마케팅 수신','인증 시도','관리']);
 for(const member of data.members){const row=node('tr'),identity=node('td'),about=node('div',undefined,'admin-identity'),grade=profile(member);about.append(node('strong',who(member)),node('span',member.email||'','admin-sub'));identity.append(about,toggle(member,row));row.append(identity,node('td',time(member.created_at)),node('td',member.email_verified?'완료':'미인증'),node('td',member.student_verified_at?'완료':'미인증'),grade?node('td',grade):node('td','미입력','admin-empty'),marketing(member),node('td',`${member.student_quiz_attempts} / 5`));const actions=node('div',undefined,'admin-row-actions');
  for(const [label,action] of [['시도 초기화','reset-attempts'],[member.student_verified_at?'학생 인증 해제':'학생 인증 처리',member.student_verified_at?'revoke-student':'verify-student'],['세션 종료','revoke-sessions']])actions.append(button(label,()=>api('member',{id:member.id,action})));
  const cell=node('td');cell.append(actions);row.append(cell);body.append(row);
 }
 if(!data.members.length){const row=node('tr'),cell=node('td','회원이 없어요.');cell.colSpan=8;row.append(cell);body.append(row);}
 label(body);
}
function renderBlocks(data){
 const body=table(['차단 식별자','관련 회원','차단 시각','관리']);
 for(const block of data.blocks){const row=node('tr'),actions=node('td'),wrap=node('div',undefined,'admin-row-actions');wrap.append(button('차단 해제',()=>api('unblock-ip',{ipHash:block.ip_hash})));actions.append(wrap);row.append(node('td',block.ip_hash.slice(0,12)),node('td',block.username||'기록이 없어요'),node('td',time(block.blocked_at)),actions);body.append(row);}
 const note=node('p','IP 원문은 저장하지 않아요. 회원의 인증 기회도 복구하려면 회원 탭에서 시도를 초기화해 주세요.','admin-note');$('#admin-list').append(note);
 if(!data.blocks.length){const row=node('tr'),cell=node('td','차단된 IP가 없어요.');cell.colSpan=4;row.append(cell);body.append(row);}
 label(body);
}
const actionNames={login:'관리자 로그인','reset-attempts':'인증 시도 초기화','verify-student':'학생 인증 처리','revoke-student':'학생 인증 해제','revoke-sessions':'회원 세션 종료','unblock-ip':'IP 차단 해제','otp-enabled':'OTP 등록'};
function renderAudit(data){const body=table(['작업','대상','시각']);for(const item of data.events){const row=node('tr');row.append(node('td',actionNames[item.action]||item.action),node('td',item.target),node('td',time(item.created_at)));body.append(row);}label(body);}
async function load(trigger){
 if(busy||!csrf)return;busy=true;trigger?.setAttribute('aria-busy','true');status('');clearEnrollment();$('#admin-list').replaceChildren();$('#admin-otp-setup').hidden=section!=='otp';$('.admin-pagination').hidden=section==='otp'||section==='campaign';
 try{if(section==='otp'){const data=await api('session');otpEnabled=data.otpEnabled;$('#admin-otp-state').textContent=otpEnabled?'OTP가 등록되어 있어요.':'인증 앱에 QR 코드를 등록한 뒤 6자리 번호로 확인해 주세요.';$('#otp-reveal').hidden=otpEnabled;}
 else{const data=await api(section+(cursor?'?cursor='+encodeURIComponent(cursor):''));nextCursor=data.nextCursor;$('#admin-next').hidden=!nextCursor;if(section==='members')renderMembers(data);else if(section==='campaign')renderCampaign(data.campaign);else if(section==='ip-blocks')renderBlocks(data);else renderAudit(data);}status('');}
 catch(error){status(error.message,true);}finally{busy=false;trigger?.removeAttribute('aria-busy');}
}
document.querySelectorAll('[data-section]').forEach(button=>button.addEventListener('click',()=>{if(busy)return;section=button.dataset.section;cursor='';document.querySelectorAll('[data-section]').forEach(el=>el.setAttribute('aria-pressed',String(el===button)));void load();}));
$('#admin-refresh').addEventListener('click',event=>{cursor='';void load(event.currentTarget);});$('#admin-next').addEventListener('click',event=>{if(nextCursor&&!busy){cursor=nextCursor;void load(event.currentTarget);}});
$('#admin-logout').addEventListener('click',async()=>{if(busy)return;try{await api('logout',{});csrf=null;showLogin();}catch(error){status(error.message,true);}});
$('#otp-reveal').addEventListener('click',async event=>{if(busy)return;busy=true;const button=event.currentTarget;button.setAttribute('aria-busy','true');try{const data=await api('otp-setup',{});renderOtpQr(data.qr);$('#otp-seed').value=data.secret;$('#otp-enrollment').hidden=false;status('');}catch(error){clearEnrollment();status(error.message,true);}finally{busy=false;button.removeAttribute('aria-busy');}});
$('#otp-confirm-form').addEventListener('submit',async event=>{event.preventDefault();if(busy)return;const code=$('#otp-confirm-code').value.trim();if(!/^\d{6}$/.test(code)){status('OTP 6자리를 입력해 주세요.',true);return;}busy=true;const button=event.target.querySelector('[type="submit"]');button.setAttribute('aria-busy','true');try{await api('otp-confirm',{code});busy=false;await load();status('OTP를 등록했어요.');}catch(error){status(error.message,true);}finally{busy=false;button.removeAttribute('aria-busy');$('#otp-confirm-code').value='';}});
document.addEventListener('visibilitychange',()=>{if(document.hidden)clearEnrollment();});
try{const data=await api('session');csrf=data.csrf;otpEnabled=data.otpEnabled;$('#admin-loading').hidden=true;if(data.authenticated)await showWorkspace();else{chooseMethod(otpEnabled?'otp':'key');showLogin();}}
catch{$('#admin-loading').textContent='관리자 인증 상태를 불러오지 못했어요. 새로고침해 주세요.';}
