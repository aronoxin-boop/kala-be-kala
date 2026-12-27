import test from "node:test";
import assert from "node:assert/strict";
import { mountPhoneOtpView } from "../src/app/phone-otp-view.js";

class FakeElement {
  constructor() { this.disabled=false; this.value=""; this.textContent=""; this.listeners=new Map(); this.attributes=new Map(); }
  addEventListener(type, fn) { this.listeners.set(type, fn); }
  removeEventListener(type, fn) { if(this.listeners.get(type)===fn)this.listeners.delete(type); }
  setAttribute(name,value) { this.attributes.set(name,value); }
  click() { if(!this.disabled)this.listeners.get("click")?.(); }
}

function setup(controller) {
  const elements=Object.fromEntries(["phoneInput","otpInput","requestButton","verifyButton","status"].map(k=>[k,new FakeElement()]));
  const view=mountPhoneOtpView({...elements,controller});
  return {...elements,view};
}

test("unconfigured view disables both actions and input fields", () => {
  let requests=0, verifications=0;
  const {phoneInput,otpInput,requestButton,verifyButton,status,view}=setup({
    getState:()=>({status:"unconfigured",message:"پیامک هنوز فعال نیست"}),
    async requestCode(){requests++;}, async verifyCode(){verifications++;},
  });
  assert.equal(phoneInput.disabled,true);
  assert.equal(otpInput.disabled,true);
  assert.equal(requestButton.disabled,true);
  assert.equal(verifyButton.disabled,true);
  assert.match(status.textContent,/فعال نیست/);
  requestButton.click(); verifyButton.click();
  assert.equal(requests,0); assert.equal(verifications,0);
  view.destroy();
});

test("code-sent state enables only OTP verification", () => {
  const {phoneInput,otpInput,requestButton,verifyButton,view}=setup({
    getState:()=>({status:"unconfigured",message:"disabled"}),
    async requestCode(){}, async verifyCode(){},
  });
  view.update({status:"code-sent",message:"کد ارسال شد"});
  assert.equal(phoneInput.disabled,true);
  assert.equal(otpInput.disabled,false);
  assert.equal(requestButton.disabled,true);
  assert.equal(verifyButton.disabled,false);
  view.destroy();
});

test("click handlers pass values to controller and are detached on destroy", () => {
  const calls=[];
  const {phoneInput,otpInput,requestButton,verifyButton,view}=setup({
    getState:()=>({status:"unconfigured",message:"disabled"}),
    async requestCode(value){calls.push(["request",value]);},
    async verifyCode(value){calls.push(["verify",value]);},
  });
  view.update({status:"phone-entry",message:"شماره را وارد کن"});
  phoneInput.value="09123456789";
  requestButton.click();
  view.update({status:"code-sent",message:"کد"});
  otpInput.value="123456";
  verifyButton.click();
  assert.deepEqual(calls,[["request","09123456789"],["verify","123456"]]);
  view.destroy();
  assert.equal(requestButton.listeners.has("click"),false);
  assert.equal(verifyButton.listeners.has("click"),false);
});

test("validates dependencies", () => {
  assert.throws(()=>mountPhoneOtpView({}),TypeError);
});
