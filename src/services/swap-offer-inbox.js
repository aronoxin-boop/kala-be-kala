const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function assertUuid(value){if(typeof value!=="string"||!UUID_PATTERN.test(value))throw new TypeError("شناسه پیشنهاد معتبر نیست.");return value.toLowerCase();}
async function resultOf(query){const {data,error}=await query;if(error)throw error;if(!Array.isArray(data))throw new TypeError("پاسخ فهرست پیشنهادها معتبر نیست.");return data;}
export function createSwapOfferInboxService(client){
 if(!client||typeof client.from!=="function"||typeof client.rpc!=="function"||typeof client.auth?.getUser!=="function")throw new TypeError("An authenticated Supabase client is required.");
 async function requireUser(){const {data,error}=await client.auth.getUser();if(error)throw error;const user=data?.user;if(!user?.id||user.is_anonymous!==false){const e=new Error("برای مشاهده و مدیریت پیشنهادها باید وارد حساب واقعی شوی.");e.code="AUTH_REQUIRED";throw e;}return user;}
 async function rows(table,columns,ids,key,order){if(!ids.length)return[];let q=client.from(table).select(columns).in(key,ids);if(order)q=q.order(order.column,{ascending:order.ascending});return resultOf(q);}
 return Object.freeze({
  async listMine(){
   const user=await requireUser();const cols="id,target_listing_id,proposer_id,recipient_id,status,current_version_no,expires_at,created_at,updated_at";
   const [sent,received]=await Promise.all([
    resultOf(client.from("swap_offers").select(cols).eq("proposer_id",user.id).order("created_at",{ascending:false}).limit(100)),
    resultOf(client.from("swap_offers").select(cols).eq("recipient_id",user.id).order("created_at",{ascending:false}).limit(100))
   ]);
   const offers=[...new Map([...sent,...received].map(o=>[o.id,o])).values()].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at));
   if(!offers.length)return[];
   const versions=await rows("swap_offer_versions","id,offer_id,version_no,created_by,status,created_at,response_expires_at",offers.map(o=>o.id),"offer_id",{column:"version_no",ascending:false});
   const current=offers.map(o=>versions.find(v=>v.offer_id===o.id&&v.version_no===o.current_version_no)).filter(Boolean);
   const ids=current.map(v=>v.id);
   const [items,cash,acceptances,events]=await Promise.all([
    rows("swap_offer_items","id,version_id,listing_id,giver_id,snapshot_title,position",ids,"version_id",{column:"position",ascending:true}),
    rows("swap_offer_cash_terms","version_id,payer_id,payee_id,amount_minor,currency_code",ids,"version_id"),
    rows("swap_offer_acceptances","version_id,user_id,accepted_at",ids,"version_id"),
    rows("swap_offer_events","id,offer_id,version_id,actor_id,event_type,details,created_at",offers.map(o=>o.id),"offer_id",{column:"created_at",ascending:true})
   ]);
   return offers.map(o=>{const v=current.find(x=>x.offer_id===o.id)||null;const timeline=events.filter(e=>e.offer_id===o.id).map(e=>{const d=e.details&&typeof e.details==="object"?e.details:{};return Object.freeze({id:e.id,event_type:e.event_type,actor_is_me:e.actor_id===null?null:e.actor_id===user.id,created_at:e.created_at,version_no:Number.isSafeInteger(d.version_no)?d.version_no:null,item_count:Number.isSafeInteger(d.item_count)?d.item_count:null});});return Object.freeze({...o,current_user_id:user.id,direction:o.proposer_id===user.id?"sent":"received",timeline:Object.freeze(timeline),currentVersion:v?Object.freeze({...v,items:Object.freeze(items.filter(x=>x.version_id===v.id).sort((a,b)=>a.position-b.position)),cash:cash.find(x=>x.version_id===v.id)||null,acceptances:Object.freeze(acceptances.filter(x=>x.version_id===v.id))}):null});});
  },
  async accept(id){await requireUser();const {data,error}=await client.rpc("accept_swap_offer",{p_offer_id:assertUuid(id)});if(error)throw error;return data;},
  async reject(id){await requireUser();const {error}=await client.rpc("reject_swap_offer",{p_offer_id:assertUuid(id)});if(error)throw error;return true;},
  async withdraw(id){await requireUser();const {error}=await client.rpc("withdraw_swap_offer",{p_offer_id:assertUuid(id)});if(error)throw error;return true;}
 });
}
