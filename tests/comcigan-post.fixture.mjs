// Excerpt of the Comcigan /st script layout seen on 2026-12-02: POST bodies, a numeric
// version tag and randomized function and field names. Only the structure matters here.
export const POST_LAYOUT_TOKEN = 'C0FFEE'.repeat(10) + 'C0FE';

export const POST_LAYOUT_PAGE = `<script>window.__HourRequestToken='${POST_LAYOUT_TOKEN}';</script><script>
var Q웹보호안내중 = false,Qa='POST';
function Kf3U(sc, success) {var s7='52857l'+encodeURIComponent(sc);    return $.ajax({        url:'./542529', method:Qa, contentType:'text/plain; charset=UTF-8',        data:encodeURIComponent(btoa(s7+'_7105')),        headers:{'X-Hour-Token':window.__HourRequestToken || ''},        dataType:'text', success:success    });}
function t351(sc, sc2, da1, r, success) {    var s7=sc+sc2,s8=s7+'_'+da1;    return $.ajax({        url:'./542529', method:Qa, contentType:'text/plain; charset=UTF-8',        data:btoa(s8+'_'+r+'_7105'),        headers:{'X-Hour-Token':window.__HourRequestToken || ''},        dataType:'text', success:success    });}
function BQP483(자료,학년,반) {X7ZV=UEx7(자료.WCN531[학년][반][요일][교시]);Y684=UEx7(자료.KLQ315[학년][반][요일][교시]);if(자료.강의실==1) {var m3=자료.UTV485[학년][반][요일][교시];}var ma=baSplit(Y684,X7ZV,자료.변경알림);성명=B2lc(자료.PRO727[th]);과목명=lau2(자료.MYH433[sb]);}
function 학교명단_출력하기(data){var k=5572;var r=Math.floor(data[i][0]/k)+2;}
function 화면구성하기(r) {$('#수정일').text('수정일: '+uNS9(MI3K.XMM890));}
zCI1('75018_',storage.sc,1,'1');
</script>`;
