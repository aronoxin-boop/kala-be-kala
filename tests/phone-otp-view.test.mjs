import test from "node:test";
import assert from "node:assert/strict";
import { mountPhoneOtpView } from "../src/app/phone-otp-view.js";

class FakeElement {
  constructor() { this.disabled=false; this.value=""; this.textContent=""; this.listeners=new Map(); this.attributes=new Map(); }
  addEventListener(type, fn) { this.listeners.set(type, fn); }
  removeEventListener(type, fn) { if(this.listeners.get(type)===fn)this.listeners.delete(type); }
  setAttribute(name,value) { this.attributes.set(name,value); }
  click() { if(!this.disabled)return this.listeners.get("click")?.(); }
}

function setup(controller, getCaptchaToken) {
  const elements=Object.fromEntries(["phoneInput","otpInput","requestButton","verifyButton","status"].map(k=>[k,new FakeElement()]));
  const view=mountPhoneOtpView({...elements,controller,getCaptchaToken});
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

test("requests a CAPTCHA proof from the injected adapter and forwards it", async () => {
  const calls=[];
  const {phoneInput,requestButton,view}=setup({
    getState:()=>({status:"unconfigured",message:"disabled"}),
    async requestCode(phone,options){calls.push([phone,options]);},
    async verifyCode(){},
  }, async () => "  turnstile-proof  ");
  view.update({status:"phone-entry",message:"شماره را وارد کن"});
  phoneInput.value="09123456789";
  await requestButton.click();
  assert.deepEqual(calls,[["09123456789",{captchaToken:"turnstile-proof"}]]);
  view.destroy();
});

test("prevents duplicate clicks while CAPTCHA proof is loading", async () => {
  let resolveToken;
  let captchaCalls=0;
  let requests=0;
  const {phoneInput,requestButton,view}=setup({
    getState:()=>({status:"unconfigured",message:"disabled"}),
    async requestCode(){requests++;},
    async verifyCode(){},
  }, () => {
    captchaCalls++;
    return new Promise(resolve => { resolveToken=resolve; });
  });
  view.update({status:"phone-entry",message:"شماره را وارد کن"});
  phoneInput.value="09123456789";
  const first=requestButton.click();
  await requestButton.click();
  assert.equal(captchaCalls,1);
  resolveToken("proof");
  await first;
  assert.equal(requests,1);
  view.destroy();
});

test("does not call Auth when CAPTCHA token retrieval fails", async () => {
  let requests=0;
  const {phoneInput,requestButton,status,view}=setup({
    getState:()=>({status:"unconfigured",message:"disabled"}),
    async requestCode(){requests++;},
    async verifyCode(){},
  }, async () => { throw new Error("private captcha diagnostic"); });
  view.update({status:"phone-entry",message:"شماره را وارد کن"});
  phoneInput.value="09123456789";
  await requestButton.click();
  assert.equal(requests,0);
  assert.match(status.textContent,/تأیید ضدربات انجام نشد/);
  assert.equal(status.textContent.includes("private captcha diagnostic"),false);
  view.destroy();
});

test("validates dependencies", () => {
  assert.throws(()=>mountPhoneOtpView({}),TypeError);
});
