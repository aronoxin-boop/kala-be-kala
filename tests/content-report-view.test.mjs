import test from "node:test";
import assert from "node:assert/strict";
import { mountContentReportView } from "../src/app/content-report-view.js";

class FakeElement {
  constructor(tag, ownerDocument) { this.tagName=tag;this.ownerDocument=ownerDocument;this.children=[];this.listeners=new Map();this.attributes=new Map();this.textContent="";this.value="";this.hidden=false;this.disabled=false; }
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=[...nodes];}
  setAttribute(name,value){this.attributes.set(name,String(value));}
  addEventListener(type,fn){this.listeners.set(type,fn);}
  removeEventListener(type,fn){if(this.listeners.get(type)===fn)this.listeners.delete(type);}
  focus(){this.focused=true;}
  dispatch(type){return this.listeners.get(type)?.({preventDefault(){}});}
  get innerHTML(){throw new Error("innerHTML must never be read");}
  set innerHTML(_){throw new Error("innerHTML must never be written");}
}
class FakeDocument { createElement(tag){return new FakeElement(tag,this);} createDocumentFragment(){return new FakeElement("#fragment",this);} }
function flatten(node){return [node,...(node.children??[]).flatMap(flatten)];}
function setup(status="open"){
  const documentRef=new FakeDocument(),root=new FakeElement("section",documentRef),calls=[],listeners=new Set();
  let state={status,message:"پیام وضعیت",busy:false};
  const controller={getState:()=>state,subscribe(fn){listeners.add(fn);return()=>listeners.delete(fn);},async submit(input){calls.push(input);return true;},close(){calls.push("close");}};
  const view=mountContentReportView({root,controller});
  return {root,controller,calls,view,emit(next){state=next;for(const fn of listeners)fn(state);}};
}
test("renders a safe, accessible report form and never parses HTML",()=>{
  const {root,view}=setup();
  const nodes=flatten(root);
  assert.equal(root.attributes.get("dir"),"rtl");
  assert.equal(root.hidden,false);
  assert.ok(nodes.some(n=>n.textContent==="گزارش تخلف"));
  assert.equal(nodes.some(n=>n.tagName==="script"),false);
  view.destroy();
});
test("submits selected reason and details",()=>{
  const {root,calls,view}=setup();
  const nodes=flatten(root),form=nodes.find(n=>n.tagName==="form"),reason=nodes.find(n=>n.tagName==="select"),details=nodes.find(n=>n.tagName==="textarea");
  reason.value="other";details.value="توضیح";
  form.dispatch("submit");
  assert.deepEqual(calls,[{reasonCode:"other",details:"توضیح"}]);
  view.destroy();
});
test("shows permanent-account requirement and disables duplicate submission",()=>{
  const {root,emit,view}=setup();
  emit({status:"auth",message:"برای ثبت گزارش باید ابتدا وارد یک حساب کاربری واقعی شوی.",busy:false});
  assert.ok(flatten(root).some(n=>n.textContent.includes("حساب کاربری واقعی")));
  emit({status:"submitting",message:"در حال ثبت گزارش…",busy:true});
  assert.equal(flatten(root).find(n=>n.tagName==="button"&&n.textContent==="در حال ثبت…").disabled,true);
  view.destroy();
});
test("success view offers a close action",()=>{
  const {root,emit,calls,view}=setup();
  emit({status:"success",message:"گزارش ثبت شد.",busy:false});
  flatten(root).find(n=>n.tagName==="button").dispatch("click");
  assert.deepEqual(calls,["close"]);
  view.destroy();
});
