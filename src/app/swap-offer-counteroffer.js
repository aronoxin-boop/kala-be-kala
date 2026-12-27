const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function node(d,t,c,v){const n=d.createElement(t);if(c)n.className=c;if(v!==undefined)n.textContent=v;return n;}
export function buildCounterofferSubmission(o,selected,cashChoice=null){
 if(!o||!UUID.test(o.id)||!UUID.test(o.current_user_id)||!["pending","countered"].includes(o.status)||!o.currentVersion||o.currentVersion.created_by===o.current_user_id)throw new TypeError("این نسخه برای پیشنهاد متقابل در دسترس نیست.");
 const u=o.current_user_id,p=o.proposer_id,r=o.recipient_id;if(u!==p&&u!==r)throw new TypeError("کاربر عضو این پیشنهاد نیست.");
 if(!Array.isArray(selected))throw new TypeError("فهرست آگهی‌ها معتبر نیست.");
 const own=[...new Set(selected.map(id=>{if(typeof id!=="string"||!UUID.test(id))throw new TypeError("شناسه آگهی معتبر نیست.");return id.toLowerCase();}))];
 if(u===r&&!own.includes(o.target_listing_id))own.push(o.target_listing_id);
 const other=[...new Set((o.currentVersion.items||[]).filter(x=>x.giver_id!==u).map(x=>x.listing_id))];
 const proposerListingIds=u===p?own:other,recipientListingIds=u===r?own:other;
 if(!proposerListingIds.length||!recipientListingIds.length||!recipientListingIds.includes(o.target_listing_id))throw new TypeError("هر دو طرف باید آگهی داشته باشند و آگهی مقصد باید در سمت دریافت‌کننده باقی بماند.");
 let cash=null;if(cashChoice&&cashChoice.direction!=="none"){if(!["me","other"].includes(cashChoice.direction)||!Number.isSafeInteger(cashChoice.amountToman)||cashChoice.amountToman<1)throw new TypeError("مبلغ مابه‌التفاوت معتبر نیست.");const payer=cashChoice.direction==="me"?u:(u===p?r:p);cash={payerSide:payer===p?"proposer":"recipient",amountToman:cashChoice.amountToman};}
 return Object.freeze({offerId:o.id,proposerListingIds:Object.freeze(proposerListingIds),recipientListingIds:Object.freeze(recipientListingIds),cash});
}
export function mountSwapOfferCounteroffer({root,myListingsService,offersService,documentRef=root?.ownerDocument,onSubmitted=()=>{}}={}){
 if(!root||!documentRef?.createElement||!myListingsService?.listActive||!offersService?.submit||typeof onSubmitted!=="function")throw new TypeError("Counteroffer dependencies are required.");
 let current=null,rows=[],busy=false,dead=false;
 function close(){current=null;rows=[];root.hidden=true;root.replaceChildren();}
 function render(message=""){
  if(dead)return;root.hidden=!current;const f=documentRef.createDocumentFragment();f.append(node(documentRef,"h3","","ثبت پیشنهاد متقابل"));const status=node(documentRef,"p","swap-offer-status",message||"اقلامی را که از سمت خودت پیشنهاد می‌کنی انتخاب کن. اقلام طرف مقابل حفظ می‌شوند و سرور مالکیت و فعال‌بودن همه آگهی‌ها را دوباره بررسی می‌کند.");status.setAttribute("role","status");status.setAttribute("aria-live","polite");f.append(status);
  if(current&&rows.length){const form=node(documentRef,"form","swap-offer-form");form.append(node(documentRef,"h4","","آگهی‌های فعال خودت"));const selected=new Set();
   for(const item of rows){const label=node(documentRef,"label","swap-offer-listing"),input=node(documentRef,"input");input.type="checkbox";input.value=item.id;if(item.id===current.target_listing_id&&current.current_user_id===current.recipient_id)input.checked=true;input.addEventListener("change",()=>input.checked?selected.add(item.id):selected.delete(item.id));if(input.checked)selected.add(item.id);label.append(input,node(documentRef,"span","",item.title||item.offeredItem||"آگهی بدون عنوان"));form.append(label);}
   form.append(node(documentRef,"h4","","مابه‌التفاوت نقدی (اختیاری)"));const direction=node(documentRef,"select","swap-offer-cash-direction");for(const [v,t]of [["none","بدون مابه‌التفاوت"],["me","من پرداخت می‌کنم"],["other","طرف مقابل پرداخت می‌کند"]]){const x=node(documentRef,"option","",t);x.value=v;direction.append(x);}
   const amount=node(documentRef,"input","swap-offer-cash-amount");amount.type="number";amount.min="1";amount.step="1";amount.inputMode="numeric";amount.placeholder="مبلغ به تومان";amount.disabled=true;direction.addEventListener("change",()=>{amount.disabled=direction.value==="none";if(amount.disabled)amount.value="";});
   form.append(direction,amount,node(documentRef,"p","swap-offer-safety","پلتفرم وجه یا کالا را نگهداری نمی‌کند. پرداخت نقدی خارج از پلتفرم و پس از بررسی و توافق امن انجام می‌شود."));
   const actions=node(documentRef,"div","swap-offer-actions"),send=node(documentRef,"button","primary","ارسال پیشنهاد متقابل"),cancel=node(documentRef,"button","secondary","انصراف");send.type="submit";cancel.type="button";send.disabled=busy;cancel.addEventListener("click",close);actions.append(send,cancel);form.append(actions);
   form.addEventListener("submit",async e=>{e.preventDefault();if(busy)return;let payload;try{payload=buildCounterofferSubmission(current,[...selected],direction.value==="none"?null:{direction:direction.value,amountToman:Number(amount.value)});}catch(err){status.textContent=err.message;return;}
    busy=true;send.disabled=true;status.textContent="در حال ثبت پیشنهاد متقابل…";try{await offersService.submit(payload);status.textContent="پیشنهاد متقابل ثبت شد؛ نسخه جدید برای پاسخ طرف مقابل ارسال شد.";form.replaceChildren(status,node(documentRef,"button","secondary","بستن"));form.lastChild.type="button";form.lastChild.addEventListener("click",close);await onSubmitted();}
    catch{status.textContent="ثبت پیشنهاد متقابل انجام نشد؛ ممکن است آگهی‌ها دیگر فعال یا در دسترس نباشند. فهرست را تازه‌سازی کن.";send.disabled=false;}finally{busy=false;}
   });f.append(form);
  }root.replaceChildren(f);
 }
 return Object.freeze({async open(o){if(dead||busy||!o||!UUID.test(o.id)||!["pending","countered"].includes(o.status)||!o.currentVersion||o.currentVersion.created_by===o.current_user_id)return false;current=o;rows=[];root.hidden=false;render("در حال دریافت آگهی‌های فعال خودت…");try{rows=await myListingsService.listActive();if(dead||!current||current.id!==o.id)return false;if(o.current_user_id===o.recipient_id&&!rows.some(x=>x.id===o.target_listing_id))rows.push({id:o.target_listing_id,title:"آگهی مقصد (در سمت دریافت‌کننده)"});if(!rows.length){render("برای ثبت پیشنهاد متقابل، ابتدا یک آگهی فعال و منتشرشده لازم است.");return false;}render();return true;}catch(e){render(e?.code==="AUTH_REQUIRED"?"برای ثبت پیشنهاد متقابل باید وارد حساب کاربری واقعی شوی.":"دریافت آگهی‌های خودت ناموفق بود.");return false;}},close,destroy(){dead=true;close();}});
}
