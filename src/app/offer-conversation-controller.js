const ACTIVE=new Set(["pending","countered","accepted","disputed"]);
export function createOfferConversationController({service,onState=()=>{}}={}){
 if(!service||!["open","listMessages","send","getCurrentUserId"].every(k=>typeof service[k]==="function")||typeof onState!=="function")throw new TypeError("Conversation service is required.");
 let status="idle",offer=null,conversationId=null,userId=null,messages=[],busy=false,message="",disposed=false,token=0;const listeners=new Set();
 const snapshot=()=>Object.freeze({status,offer,conversationId,userId,messages:Object.freeze([...messages]),busy,message,readOnly:!offer||!ACTIVE.has(offer.status)});
 function publish(next=status){status=next;if(disposed)return;const s=snapshot();onState(s);for(const l of listeners)l(s);}
 async function load(current){const rows=await service.listMessages(conversationId);if(disposed||current!==token)return false;messages=rows;publish(rows.length?"ready":"empty");return true;}
 async function open(next){if(disposed||busy||!next||typeof next.id!=="string"||!ACTIVE.has(next.status))return false;const current=++token;offer=next;conversationId=null;messages=[];userId=null;message="در حال بازکردن گفتگوی امن معامله…";publish("loading");try{userId=await service.getCurrentUserId();conversationId=await service.open(next.id);if(disposed||current!==token)return false;return await load(current);}catch(e){if(disposed||current!==token)return false;message=e?.code==="AUTH_REQUIRED"?"برای گفتگو باید وارد حساب کاربری واقعی شوی.":"گفتگو در دسترس نیست؛ ممکن است دسترسی یا وضعیت پیشنهاد تغییر کرده باشد.";publish(e?.code==="AUTH_REQUIRED"?"auth":"error");return false;}}
 async function refresh(){if(disposed||!conversationId||busy)return false;const current=++token;try{return await load(current);}catch{if(disposed||current!==token)return false;message="دریافت پیام‌های جدید ناموفق بود.";publish("ready");return false;}}
 async function send(body){if(disposed||busy||!conversationId||!offer||!ACTIVE.has(offer.status)||typeof body!=="string"||!body.trim()||body.trim().length>2000)return false;busy=true;message="در حال ارسال پیام…";const current=++token;publish("sending");
  try{await service.send(conversationId,body);}catch(e){if(disposed||current!==token)return false;busy=false;message=e?.code==="42501"||e?.code==="22023"?"ارسال پیام ممکن نیست؛ وضعیت معامله یا دسترسی گفتگو تغییر کرده است.":"پیام ارسال نشد؛ اتصال را بررسی کن و دوباره تلاش کن.";publish("ready");return false;}
  if(disposed||current!==token)return false;
  try{messages=await service.listMessages(conversationId);if(disposed||current!==token)return false;busy=false;message="";publish(messages.length?"ready":"empty");return true;}
  catch{if(disposed||current!==token)return false;busy=false;message="پیام ارسال شد، اما تازه‌سازی گفتگو انجام نشد. برای دیدن آن، دریافت پیام‌های جدید را بزن.";publish("ready");return true;}
 }
 function close(){if(disposed)return false;token++;offer=null;conversationId=null;userId=null;messages=[];busy=false;message="";publish("idle");return true;}
 return Object.freeze({getState:snapshot,subscribe(l){if(disposed||typeof l!=="function")throw new TypeError("A live controller and listener are required.");listeners.add(l);return()=>listeners.delete(l);},open,refresh,send,close,dispose(){disposed=true;token++;listeners.clear();offer=null;conversationId=null;messages=[];userId=null;busy=false;}});
}
