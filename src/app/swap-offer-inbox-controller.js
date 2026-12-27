const ACTIVE=new Set(["pending","countered"]);
const TEXT={idle:"",loading:"در حال دریافت پیشنهادها…",ready:"",empty:"هنوز پیشنهادی برای نمایش وجود ندارد.",auth:"برای مشاهده پیشنهادها باید وارد حساب کاربری واقعی شوی.",error:"دریافت پیشنهادها ناموفق بود. کمی بعد دوباره تلاش کن.",acting:"در حال ثبت تصمیم…"};
export function createSwapOfferInboxController({service,onState=()=>{}}={}){
 if(!service||typeof service.listMine!=="function"||typeof service.accept!=="function"||typeof service.reject!=="function"||typeof service.withdraw!=="function"||typeof onState!=="function")throw new TypeError("A swap offer inbox service is required.");
 let status="idle",filter="all",offers=[],busyId=null,message="",disposed=false,token=0;const listeners=new Set();
 function snapshot(){return Object.freeze({status,filter,offers:Object.freeze(offers.filter(o=>filter==="all"||o.direction===filter)),total:offers.length,busyId,message:message||TEXT[status]||"",busy:status==="loading"||status==="acting"});}
 function publish(next=status){status=next;if(disposed)return;const s=snapshot();onState(s);for(const l of listeners)l(s);}
 async function refresh(){if(disposed||status==="acting")return false;const current=++token;message="";publish("loading");try{offers=await service.listMine();if(disposed||current!==token)return false;publish(offers.length?"ready":"empty");return true;}catch(e){if(disposed||current!==token)return false;publish(e?.code==="AUTH_REQUIRED"?"auth":"error");return false;}}
 async function act(kind,id){if(disposed||busyId||!offers.some(o=>o.id===id))return false;const o=offers.find(x=>x.id===id),creator=o.currentVersion?.created_by,user=o.current_user_id;if(!ACTIVE.has(o.status))return false;if((kind==="accept"||kind==="reject")&&(!creator||creator===user))return false;if(kind==="withdraw"&&creator!==user)return false;
  busyId=id;message="";const current=++token;publish("acting");
  try{
   if(kind==="accept")await service.accept(id);else if(kind==="reject")await service.reject(id);else await service.withdraw(id);
  }catch(e){if(disposed||current!==token)return false;busyId=null;message="عملیات انجام نشد؛ وضعیت پیشنهاد را تازه‌سازی و دوباره بررسی کن.";publish("ready");return false;}
  if(disposed||current!==token)return false;
  try{offers=await service.listMine();if(disposed||current!==token)return false;busyId=null;publish(offers.length?"ready":"empty");return true;}
  catch(e){if(disposed||current!==token)return false;busyId=null;message="تصمیم ثبت شد، اما فهرست به‌روزرسانی نشد. برای دیدن وضعیت جدید، فهرست را تازه‌سازی کن.";publish("ready");return true;}
 }
 return Object.freeze({getState:snapshot,subscribe(l){if(disposed||typeof l!=="function")throw new TypeError("A live controller and listener are required.");listeners.add(l);return()=>listeners.delete(l);},refresh,setFilter(v){if(disposed||!["all","received","sent"].includes(v))return false;filter=v;publish();return true;},accept:id=>act("accept",id),reject:id=>act("reject",id),withdraw:id=>act("withdraw",id),dispose(){disposed=true;token++;listeners.clear();offers=[];busyId=null;}});
}
