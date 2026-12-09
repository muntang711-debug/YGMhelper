// Promotional email to members who agreed to it. Sending is admin-only, runs in small batches during the day
// (KST 08:00-20:59), and each member is claimed in campaign_sends before the mail goes out.
import {renderCampaignEmail} from './auth-email.js';

export const CAMPAIGN={
 id:'app-install-2026-12',
 subject:'(광고) YGMhelper를 이제 앱으로 쓸 수 있어요',
 preview:'홈 화면에서 바로 오늘 급식과 시간표를 열어 보세요',
 title:'YGMhelper를 이제 앱으로 쓸 수 있어요',
 image:'https://ygmhelper.xyz/img/app-poster.jpg',
 imageAlt:'YGMhelper 앱 설치 안내 포스터',
 paragraphs:['홈 화면에 YGMhelper를 설치하면 브라우저를 열고 주소를 입력하지 않아도 오늘 급식과 시간표를 바로 볼 수 있어요.','설치는 무료이고 몇 초면 끝나요. 휴대폰과 컴퓨터 모두 쓸 수 있어요.'],
 steps:['ygmhelper.xyz에 접속해요.','오른쪽 위 로그인 옆의 다운로드 아이콘을 눌러요.','안내에 따라 설치를 누르면 끝이에요.'],
 button:'앱 설치하러 가기',
 link:'https://ygmhelper.xyz/'
};
const BATCH=10;
const encoder=new TextEncoder();
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
const validKey=key=>typeof key==='string'&&key.length>=32;
async function sign(key,memberId){
 const k=await crypto.subtle.importKey('raw',encoder.encode(key),{name:'HMAC',hash:'SHA-256'},false,['sign']);
 return hex(await crypto.subtle.sign('HMAC',k,encoder.encode('unsubscribe:'+memberId)));
}
// Token "<member id>.<HMAC>": lets a mail link withdraw consent without a login, and nothing else.
export async function unsubscribeToken(env,memberId){
 if(!validKey(env.MARKETING_UNSUBSCRIBE_KEY))throw Error('UNSUBSCRIBE_KEY_MISSING');
 return memberId+'.'+await sign(env.MARKETING_UNSUBSCRIBE_KEY,memberId);
}
export async function unsubscribeMember(env,token){
 if(!validKey(env.MARKETING_UNSUBSCRIBE_KEY)||typeof token!=='string')return null;
 const match=/^([0-9a-f-]{36})\.([0-9a-f]{64})$/.exec(token);if(!match)return null;
 const expected=await sign(env.MARKETING_UNSUBSCRIBE_KEY,match[1]);let diff=0;
 for(let i=0;i<64;i++)diff|=expected.charCodeAt(i)^match[2].charCodeAt(i);
 return diff===0?match[1]:null;
}
const kstHour=now=>new Date(now+32400000).getUTCHours();
export const sendWindowOpen=(now=Date.now())=>kstHour(now)>=8&&kstHour(now)<21;
const RECIPIENTS="FROM members m WHERE m.email_verified=1 AND m.marketing_email=1 AND NOT EXISTS (SELECT 1 FROM campaign_sends c WHERE c.campaign=? AND c.member_id=m.id)";
export async function campaignStatus(env,db){
 const pending=await db.prepare('SELECT COUNT(*) AS n '+RECIPIENTS).bind(CAMPAIGN.id).first();
 const sent=await db.prepare('SELECT COUNT(*) AS n FROM campaign_sends WHERE campaign=?').bind(CAMPAIGN.id).first();
 return {id:CAMPAIGN.id,subject:CAMPAIGN.subject,pending:pending.n,sent:sent.n,ready:validKey(env.MARKETING_UNSUBSCRIBE_KEY)&&!!env.EMAIL?.send,windowOpen:sendWindowOpen()};
}
// Sends the next batch. A member whose mail fails is released so the next batch retries them.
export async function sendCampaignBatch(env,db){
 const origin=env.AUTH_ORIGIN||'https://ygmhelper.xyz';
 const rows=(await db.prepare('SELECT m.id,m.email,m.marketing_email_at '+RECIPIENTS+' ORDER BY m.id LIMIT ?').bind(CAMPAIGN.id,BATCH).all()).results||[];
 let sent=0,failed=0;
 for(const member of rows){
  const claimed=await db.prepare('INSERT OR IGNORE INTO campaign_sends (campaign,member_id,sent_at) VALUES (?,?,?) RETURNING member_id').bind(CAMPAIGN.id,member.id,Date.now()).first();
  if(!claimed)continue;
  const token=await unsubscribeToken(env,member.id);
  const mail=renderCampaignEmail(CAMPAIGN,{agreedAt:member.marketing_email_at,unsubscribeUrl:`${origin}/unsubscribe#t=${token}`});
  try{
   await env.EMAIL.send({from:{email:'noreply@ygmhelper.xyz',name:'YGMhelper'},to:member.email,replyTo:'support@ygmhelper.xyz',...mail,headers:{'List-Unsubscribe':`<${origin}/api/auth/unsubscribe?t=${token}>`,'List-Unsubscribe-Post':'List-Unsubscribe=One-Click'}});
   sent++;
  }catch{
   await db.prepare('DELETE FROM campaign_sends WHERE campaign=? AND member_id=?').bind(CAMPAIGN.id,member.id).run();failed++;break;
  }
 }
 return {sent,failed};
}
