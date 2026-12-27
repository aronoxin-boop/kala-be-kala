const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function assertUuid(value){if(typeof value!=="string"||!UUID.test(value))throw new TypeError("شناسه اعلان معتبر نیست.");}
export function createNotificationsService(client){
 if(!client||typeof client.rpc!=="function"||typeof client.auth?.getUser!=="function")throw new TypeError("An authenticated Supabase client is required.");
 async function requireUser(){const {data,error}=await client.auth.getUser();if(error)throw error;const user=data?.user;if(!user?.id||user.is_anonymous!==false){const e=new Error("برای مشاهده اعلان‌ها باید وارد حساب کاربری واقعی شوی.");e.code="AUTH_REQUIRED";throw e;}return user;}
 return Object.freeze({
  async list(limit=30){if(!Number.isInteger(limit)||limit<1||limit>50)throw new TypeError("تعداد اعلان‌ها باید بین ۱ تا ۵۰ باشد.");await requireUser();const {data,error}=await client.rpc("list_my_notifications",{p_limit:limit});if(error)throw error;if(!Array.isArray(data))throw new TypeError("فهرست اعلان‌ها معتبر نیست.");return data.map(n=>{assertUuid(n.notification_id);assertUuid(n.offer_id);if(typeof n.kind!=="string"||typeof n.created_at!=="string")throw new TypeError("ساختار اعلان معتبر نیست.");return Object.freeze({id:n.notification_id,kind:n.kind,offerId:n.offer_id,createdAt:n.created_at,readAt:n.read_at||null});});},
  async unreadCount(){await requireUser();const {data,error}=await client.rpc("count_my_unread_notifications");if(error)throw error;if(!Number.isSafeInteger(data)||data<0)throw new TypeError("شمارنده اعلان معتبر نیست.");return data;},
  async markRead(id){assertUuid(id);await requireUser();const {data,error}=await client.rpc("mark_my_notification_read",{p_notification_id:id});if(error)throw error;return data===true;},
  async markAllRead(){await requireUser();const {data,error}=await client.rpc("mark_all_my_notifications_read");if(error)throw error;if(!Number.isSafeInteger(data)||data<0)throw new TypeError("پاسخ به‌روزرسانی اعلان‌ها معتبر نیست.");return data;}
 });
}
