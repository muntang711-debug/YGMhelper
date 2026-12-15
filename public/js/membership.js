import "./overscroll.js";
import {readSession} from './session.js';
const link=document.querySelector('#member-link');
try{const {ok,body:b}=await readSession();if(ok){window.dispatchEvent(new CustomEvent('membership-state',{detail:{signedIn:!!b.user,studentVerified:!!b.user?.studentVerified,studentProfile:b.user?.studentProfile||null}}));link.hidden=false;link.textContent=b.user?'내 계정':'로그인';link.href=b.user?'/account.html':'/login.html';}}catch{}
