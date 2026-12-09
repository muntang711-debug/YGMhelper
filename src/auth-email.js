// Account emails in the site's look: grey canvas, white card, quiet type, one blue action.
// Table layout and inline styles only, so they render the same in Gmail, Naver and Apple Mail.
const escapeHtml=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const FONT="-apple-system,BlinkMacSystemFont,'Apple SD Gothic Neo','Pretendard','Noto Sans KR','Malgun Gothic','Segoe UI',sans-serif";
const C={canvas:'#f2f4f6',card:'#ffffff',text:'#191f28',sub:'#4e5968',soft:'#5b6673',line:'#e5e8eb',muted:'#f2f4f6',blue:'#1c6ae0'};

const COPY={
 verify:{
  title:'인증 코드를 입력해 주세요',
  preview:()=>'가입 화면에 입력할 6자리 코드예요',
  description:'YGMhelper 가입 화면에 아래 6자리 코드를 입력하면 이메일 인증이 끝나요.',
  detail:'직접 가입을 요청하지 않았다면 이 메일을 무시해 주세요. 코드를 입력하지 않으면 계정은 24시간 뒤 삭제돼요.'
 },
 reset:{
  title:'비밀번호를 다시 설정해 주세요',
  preview:()=>'새 비밀번호 설정 링크',
  description:'아래 버튼을 눌러 새 비밀번호를 정해 주세요.',
  detail:'바꾸면 다른 기기의 로그인이 모두 풀려요. 직접 요청하지 않았다면 이 메일을 무시해 주세요.',
  button:'새 비밀번호 설정'
 },
 changed:{
  title:'비밀번호가 바뀌었어요',
  preview:()=>'비밀번호 변경 알림',
  description:'새 비밀번호가 저장됐고, 다른 기기의 로그인은 모두 풀렸어요.',
  detail:'직접 바꾸지 않았다면 바로 비밀번호 찾기를 진행하고 문의해 주세요.',
  button:'비밀번호 찾기'
 }
};

// One text run, so copying it gives "482916" (separate cells would copy with tabs between digits).
// The left padding offsets the trailing letter-spacing so the digits stay centred.
function codeBlock(code) {
 return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px auto 8px;"><tr><td align="center" style="padding:14px 16px 14px 26px;background:${C.muted};border-radius:14px;color:${C.text};font-family:${FONT};font-size:32px;font-weight:600;line-height:1.2;letter-spacing:10px;font-variant-numeric:tabular-nums;">${code}</td></tr></table>`;
}
function button(label,link) {
 return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:28px 0 8px;"><tr><td bgcolor="${C.blue}" style="border-radius:14px;"><a href="${link}" style="display:inline-block;padding:16px 28px;border-radius:14px;background:${C.blue};color:#ffffff;font-family:${FONT};font-size:16px;font-weight:600;line-height:1.25;text-decoration:none;">${label}</a></td></tr></table>`;
}

const kstDate=at=>new Intl.DateTimeFormat('ko-KR',{timeZone:'Asia/Seoul',year:'numeric',month:'long',day:'numeric'}).format(new Date(at));

function shell(title,preview,inner) {
 return `<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${title}</title></head>
<body style="margin:0;padding:0;background:${C.canvas};color:${C.text};font-family:${FONT};-webkit-font-smoothing:antialiased;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(preview)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.canvas};"><tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;">
<tr><td style="padding:0 8px 16px;"><a href="https://ygmhelper.xyz" style="color:${C.text};font-size:18px;font-weight:600;text-decoration:none;">YGMhelper</a></td></tr>
<tr><td style="padding:32px 28px;background:${C.card};border-radius:20px;">
<h1 style="margin:0 0 12px;color:${C.text};font-size:22px;line-height:1.4;font-weight:600;">${title}</h1>
${inner}
</td></tr>
<tr><td style="padding:16px 8px 0;color:${C.soft};font-size:12px;line-height:1.6;">이 메일은 발신 전용이에요. 문의는 <a href="mailto:support@ygmhelper.xyz" style="color:${C.soft};">support@ygmhelper.xyz</a>로 보내 주세요.<br>YGMhelper · 용곡중학교 급식과 시간표</td></tr>
</table>
</td></tr></table></body></html>`;
}

// Result notice after a member agrees to or withdraws from promotional email.
export function renderMarketingEmail(agreed,at) {
 const date=kstDate(at);
 const title=agreed?'광고성 정보 수신에 동의했어요':'광고성 정보 수신 동의를 철회했어요';
 const result=agreed?'수신 동의':'수신 거부(동의 철회)';
 const next=agreed?'새 기능과 이벤트 소식을 이메일로 보내 드릴게요. 원하지 않으면 계정 관리에서 언제든 끌 수 있어요.':'앞으로 광고성 이메일을 보내지 않아요. 인증 코드와 비밀번호 안내처럼 계정에 꼭 필요한 메일은 계속 받아요.';
 const rows=[['전송자','YGMhelper'],['처리 일자',date],['처리 결과',result]];
 const text=`YGMhelper\n\n${title}\n\n${rows.map(([k,v])=>`${k}: ${v}`).join('\n')}\n\n${next}\n\n문의: support@ygmhelper.xyz`;
 const table=`<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:20px 0 0;border-top:1px solid ${C.line};">${rows.map(([k,v])=>`<tr><td style="padding:12px 0;border-bottom:1px solid ${C.line};color:${C.soft};font-size:14px;width:96px;">${k}</td><td style="padding:12px 0;border-bottom:1px solid ${C.line};color:${C.text};font-size:14px;font-weight:600;">${escapeHtml(v)}</td></tr>`).join('')}</table>`;
 const html=shell(title,`${date} ${result}`,`${table}<p style="margin:20px 0 0;color:${C.sub};font-size:15px;line-height:1.6;">${next}</p>`);
 return {html,text};
}

// Promotional email (정보통신망법 제50조): the subject starts with "(광고)", and the body names the sender,
// its contact, the consent date and a way to refuse in Korean and English that needs no login.
// campaign: {subject, preview, title, image, imageAlt, paragraphs, steps, button, link}
export function renderCampaignEmail(campaign,{agreedAt,unsubscribeUrl}) {
 if(!campaign.subject.startsWith('(광고)'))throw Error('Promotional subject must start with (광고)');
 const url=escapeHtml(unsubscribeUrl),link=escapeHtml(campaign.link),agreed=kstDate(agreedAt);
 const notice=[`${agreed}에 광고성 정보 수신에 동의해 주셔서 보내 드리는 메일이에요.`,'전송자: YGMhelper (운영자 이상혁) · 연락처 support@ygmhelper.xyz'];
 const refuse='더 받고 싶지 않다면 아래 링크를 눌러 주세요. 로그인하지 않아도 바로 수신 거부돼요.';
 const text=`YGMhelper\n\n${campaign.title}\n\n${campaign.paragraphs.join('\n\n')}\n\n${campaign.steps.map((s,i)=>`${i+1}. ${s}`).join('\n')}\n\n${campaign.button}: ${campaign.link}\n\n${notice.join('\n')}\n${refuse}\n수신 거부(Unsubscribe): ${unsubscribeUrl}`;
 const p=t=>`<p style="margin:0 0 12px;color:${C.sub};font-size:15px;line-height:1.6;">${escapeHtml(t)}</p>`;
 const steps=`<table role="presentation" cellpadding="0" cellspacing="0" width="100%" style="margin:8px 0 0;background:${C.muted};border-radius:14px;"><tr><td style="padding:16px 20px;">${campaign.steps.map((s,i)=>`<p style="margin:${i?'8px':'0'} 0 0;color:${C.text};font-size:14px;line-height:1.6;"><b style="color:${C.blue};">${i+1}</b>&nbsp;&nbsp;${escapeHtml(s)}</p>`).join('')}</td></tr></table>`;
 const image=`<img src="${escapeHtml(campaign.image)}" width="424" alt="${escapeHtml(campaign.imageAlt)}" style="display:block;width:100%;max-width:424px;height:auto;margin:0 0 24px;border:0;border-radius:14px;">`;
 const footer=`<p style="margin:28px 0 0;padding-top:20px;border-top:1px solid ${C.line};color:${C.soft};font-size:13px;line-height:1.6;">${notice.map(escapeHtml).join('<br>')}<br>${refuse}<br><a href="${url}" style="color:${C.soft};">수신 거부(Unsubscribe)</a></p>`;
 const html=shell(escapeHtml(campaign.title),campaign.preview,`${image}${campaign.paragraphs.map(p).join('')}${steps}${button(escapeHtml(campaign.button),link)}${footer}`);
 return {subject:campaign.subject,html,text};
}

// kind 'verify' takes the 6-digit code; 'reset' and 'changed' take a link.
// options.marketingAt: on the sign-up mail, notes that the member agreed to promotional email on that date.
export function renderAuthEmail(kind,value,minutes,options={}) {
 const copy=COPY[kind];
 if(!copy)throw Error('Unknown auth email kind');
 const isCode=kind==='verify';
 if(isCode&&!/^\d{6}$/.test(String(value)))throw Error('Verification code must be 6 digits');
 const safe=escapeHtml(value);
 const expiry=kind==='changed'?'':isCode?`이 코드는 ${minutes}분 동안 쓸 수 있어요.`:`이 링크는 ${minutes}분 동안 한 번만 쓸 수 있어요.`;

 const textAction=isCode?`인증 코드: ${value}`:`${copy.button}: ${value}`;
 const marketing=isCode&&options.marketingAt?`${kstDate(options.marketingAt)}에 광고성 정보 이메일 수신에 동의했어요. 계정 관리에서 언제든 끌 수 있어요.`:'';
 const text=`YGMhelper\n\n${copy.title}\n\n${copy.description}\n\n${textAction}\n${expiry?expiry+'\n':''}\n${copy.detail}${marketing?'\n\n'+marketing:''}\n\n문의: support@ygmhelper.xyz`;

 const action=isCode
  ? `${codeBlock(safe)}<p style="margin:0;text-align:center;color:${C.soft};font-size:13px;line-height:1.6;">${expiry}</p>`
  : `${button(copy.button,safe)}${expiry?`<p style="margin:0;color:${C.soft};font-size:13px;line-height:1.6;">${expiry}</p>`:''}`;
 const fallback=isCode?'':`<p style="margin:20px 0 0;color:${C.soft};font-size:12px;line-height:1.6;">버튼이 열리지 않으면 아래 주소를 브라우저에 붙여 넣어 주세요.<br><a href="${safe}" style="color:${C.soft};word-break:break-all;">${safe}</a></p>`;

 const html=`<!doctype html><html lang="ko"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${copy.title}</title></head>
<body style="margin:0;padding:0;background:${C.canvas};color:${C.text};font-family:${FONT};-webkit-font-smoothing:antialiased;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${escapeHtml(copy.preview(value))}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${C.canvas};"><tr><td align="center" style="padding:40px 16px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;">
<tr><td style="padding:0 8px 16px;"><a href="https://ygmhelper.xyz" style="color:${C.text};font-size:18px;font-weight:600;text-decoration:none;">YGMhelper</a></td></tr>
<tr><td style="padding:32px 28px;background:${C.card};border-radius:20px;">
<h1 style="margin:0 0 12px;color:${C.text};font-size:22px;line-height:1.4;font-weight:600;">${copy.title}</h1>
<p style="margin:0;color:${C.sub};font-size:15px;line-height:1.6;">${copy.description}</p>
${action}${fallback}
<p style="margin:28px 0 0;padding-top:20px;border-top:1px solid ${C.line};color:${C.soft};font-size:13px;line-height:1.6;">${copy.detail}</p>${marketing?`<p style="margin:12px 0 0;color:${C.soft};font-size:13px;line-height:1.6;">${marketing}</p>`:''}
</td></tr>
<tr><td style="padding:16px 8px 0;color:${C.soft};font-size:12px;line-height:1.6;">이 메일은 발신 전용이에요. 문의는 <a href="mailto:support@ygmhelper.xyz" style="color:${C.soft};">support@ygmhelper.xyz</a>로 보내 주세요.<br>YGMhelper · 용곡중학교 급식과 시간표</td></tr>
</table>
</td></tr></table></body></html>`;
 return {html,text};
}
