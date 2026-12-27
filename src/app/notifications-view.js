const LABELS={new_offer:"پیشنهاد معاوضه جدید",counteroffer:"پیشنهاد متقابل جدید",offer_accepted:"پیشنهاد پذیرفته شد",offer_rejected:"پیشنهاد رد شد",offer_withdrawn:"پیشنهاد پس گرفته شد",offer_expired:"مهلت پیشنهاد پایان یافت",offer_cancelled:"لغو معامله ثبت شد",offer_disputed:"برای معامله اختلاف ثبت شد",offer_completed:"معامله تکمیل شد",new_message:"پیام جدید در گفتگوی معامله"};
function el(doc,tag,cls,value){const n=doc.createElement(tag);if(cls)n.className=cls;if(value!==undefined)n.textContent=value;return n;}
export function mountNotificationsView({root,button,controller,onOpen=()=>{},documentRef=root?.ownerDocument}={}){
 if(!root||!button||!controller||!documentRef?.createElement||typeof controller.subscribe!=="function")throw new TypeError("A notifications root, button and controller are required.");
 let dead=false,expanded=false;
 function render(s){if(dead)return;button.textContent=s.unreadCount>0?"اعلان‌ها ("+s.unreadCount+")":"اعلان‌ها";button.setAttribute("aria-expanded",String(expanded));root.hidden=!expanded;root.replaceChildren();if(!expanded)return;
 const head=el(documentRef,"div","notifications-heading");head.append(el(documentRef,"h2","","اعلان‌های شما"));
 const refresh=el(documentRef,"button","secondary","به‌روزرسانی");refresh.type="button";refresh.disabled=s.busy;refresh.addEventListener("click",()=>controller.refresh());head.append(refresh);
 const all=el(documentRef,"button","secondary","خواندن همه");all.type="button";all.disabled=s.busy||s.unreadCount===0;all.addEventListener("click",()=>controller.markAllRead());head.append(all);root.append(head);
 const status=el(documentRef,"p","notifications-status",s.message||(s.status==="loading"?"در حال دریافت اعلان‌ها…":s.status==="empty"?"هنوز اعلانی نداری.":""));status.setAttribute("role",s.status==="error"||s.status==="auth"?"alert":"status");status.setAttribute("aria-live","polite");root.append(status);
 for(const n of s.items){const item=el(documentRef,"article",n.readAt?"notification-item":"notification-item unread"),row=el(documentRef,"div","notification-row");row.append(el(documentRef,"strong","",""+(LABELS[n.kind]||"اعلان جدید")),el(documentRef,"span","notification-date",new Date(n.createdAt).toLocaleString("fa-IR")));item.append(row);
 const actions=el(documentRef,"div","notification-actions");const open=el(documentRef,"button","secondary","مشاهده معامله");open.type="button";open.disabled=s.busy;open.addEventListener("click",async()=>{if(!n.readAt)await controller.markRead(n.id);if(!dead)onOpen({kind:n.kind,offerId:n.offerId});});actions.append(open);
 if(!n.readAt){const read=el(documentRef,"button","secondary","خوانده شد");read.type="button";read.disabled=s.busy;read.addEventListener("click",()=>controller.markRead(n.id));actions.append(read);}item.append(actions);root.append(item);}
 }
 const off=controller.subscribe(render);button.addEventListener("click",()=>{expanded=!expanded;if(expanded)void controller.refresh();render(controller.getState());});
 render(controller.getState());return Object.freeze({destroy(){if(dead)return;dead=true;off();root.replaceChildren();root.hidden=true;button.disabled=true;}});
}
