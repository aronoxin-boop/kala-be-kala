import test from "node:test";
import assert from "node:assert/strict";
import { createSwapOfferInboxService } from "../src/services/swap-offer-inbox.js";
const user="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",other="bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",offer="cccccccc-cccc-4ccc-8ccc-cccccccccccc",version="dddddddd-dddd-4ddd-8ddd-dddddddddddd";
function makeClient({rowsByTable={},rpcResult={data:"awaiting_other_party",error:null},userValue={id:user,is_anonymous:false}}={}){
 const calls=[];
 function query(table){let data=rowsByTable[table]||[];return {select(cols){calls.push(["select",table,cols]);return this;},eq(k,v){data=data.filter(x=>x[k]===v);calls.push(["eq",table,k,v]);return this;},in(k,vs){data=data.filter(x=>vs.includes(x[k]));calls.push(["in",table,k,vs]);return this;},order(k,{ascending}){data=[...data].sort((a,b)=>ascending?String(a[k]).localeCompare(String(b[k])):String(b[k]).localeCompare(String(a[k])));return this;},limit(n){return Promise.resolve({data:data.slice(0,n),error:null});},then(resolve,reject){return Promise.resolve({data,error:null}).then(resolve,reject);}};}
 return {calls,auth:{async getUser(){return {data:{user:userValue},error:null};}},from:query,async rpc(name,args){calls.push(["rpc",name,args]);return rpcResult;}};
}
test("loads sent and received offers with current-version Trading Table details",async()=>{
 const c=makeClient({rowsByTable:{
  swap_offers:[{id:offer,target_listing_id:version,proposer_id:user,recipient_id:other,status:"pending",current_version_no:1,created_at:"2026-01-01"}],
  swap_offer_versions:[{id:version,offer_id:offer,version_no:1,created_by:user,status:"pending"}],
  swap_offer_items:[{id:"1",version_id:version,listing_id:offer,giver_id:user,snapshot_title:"موتور",position:1}],
  swap_offer_cash_terms:[{version_id:version,payer_id:user,payee_id:other,amount_minor:10000000,currency_code:"IRR"}],
  swap_offer_acceptances:[{version_id:version,user_id:user}],
  swap_offer_events:[{id:1,offer_id:offer,version_id:version,actor_id:user,event_type:"created",details:{version_no:1,item_count:2},created_at:"2026-01-01T10:00:00Z"}]
 }});
 const rows=await createSwapOfferInboxService(c).listMine();
 assert.equal(rows.length,1);assert.equal(rows[0].direction,"sent");assert.equal(rows[0].current_user_id,user);
 assert.equal(rows[0].currentVersion.items[0].snapshot_title,"موتور");assert.equal(rows[0].currentVersion.cash.amount_minor,10000000);assert.equal(rows[0].currentVersion.acceptances.length,1);
});
test("rejects anonymous accounts before querying offers",async()=>{
 const c=makeClient({userValue:{id:user,is_anonymous:true}});
 await assert.rejects(createSwapOfferInboxService(c).listMine(),e=>e.code==="AUTH_REQUIRED");assert.equal(c.calls.length,0);
});
test("accept, reject and withdraw call only their guarded server RPCs",async()=>{
 const c=makeClient();const s=createSwapOfferInboxService(c);
 assert.equal(await s.accept(offer),"awaiting_other_party");await s.reject(offer);await s.withdraw(offer);
 assert.deepEqual(c.calls.filter(x=>x[0]==="rpc").map(x=>x[1]),["accept_swap_offer","reject_swap_offer","withdraw_swap_offer"]);
});
test("malformed offer ID is rejected before an action RPC",async()=>{
 const c=makeClient();await assert.rejects(createSwapOfferInboxService(c).accept("bad"),TypeError);assert.equal(c.calls.length,0);
});
