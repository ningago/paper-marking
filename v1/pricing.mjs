import {requireThat as check} from './store.mjs';
import {instructions} from './model.mjs';

const scale=1000000n;
const count=n=>Number.isSafeInteger(n)&&n>=0;
const asInt=n=>{
  check(n>=0n&&n<=BigInt(Number.MAX_SAFE_INTEGER),'金额超出可记录范围');
  return Number(n);
};
const ceil=(n,d)=>asInt((n+d-1n)/d);

// Rates, caps and ledger entries use integer millionths. Multiply before rounding.
export function micros(value,optional=false){
  if(optional&&(value==null||value===''))return null;
  check((typeof value==='number'||typeof value==='string')&&/^\d{1,7}(\.\d{1,6})?$/.test(String(value)),'金额须为非负数，最多 6 位小数');
  const [a,b='']=String(value).split('.');
  return asInt(BigInt(a)*scale+BigInt(b.padEnd(6,'0')));
}
export function priceCard(b){
  const {currency,images,imageTokens,quality,assume=false}=b;
  check(typeof currency==='string'&&/^[A-Z]{3}$/.test(currency)&&typeof assume==='boolean','请填写三位币种代码并确认单位');
  check(['tokens','page'].includes(images)&&count(imageTokens)&&imageTokens>0&&imageTokens<=1000000,'图片计费方式或每页 Token 无效');
  check(count(quality)&&quality<=100,'模型质量评级应在 0 到 100 之间');
  const p={currency,images,imageTokens,quality,assume,fx:micros(b.fx),input:micros(b.input),
    output:micros(b.output),cached:micros(b.cached),image:micros(b.image),cap:micros(b.cap,true)};
  check(p.fx>0&&(currency!=='CNY'||p.fx===1e6),'汇率必须为正，人民币汇率固定为 1');
  check(p.cap===null||p.cap>0||[p.input,p.output,p.cached,p.image].every(x=>!x),'仅全免费模型可设零上界');
  check(p.cap===null||b.verified===true,'设置上界请先核实服务商的单次费用上限');
  // Ensure the largest supported page batch can be quoted without overflowing the ledger.
  calculate(p,{prompt:8*p.imageTokens+1000000,output:131072,images:8});
  return p;
}
export function policyFields(b){
  const {enabled,auto,failover,minQuality,warn}=b;
  check([enabled,auto,failover].every(x=>typeof x==='boolean')&&count(minQuality)&&minQuality<=100&&count(warn)&&warn>=1&&warn<=100,'请检查策略与预警比例');
  const p={enabled,auto,failover,minQuality,warn};
  for(const k of ['request','job','day','month'])p[k]=micros(b[k],true);
  check(!enabled||[p.request,p.day,p.month].every(x=>x!==null),'开启保护时请设置单次、每日和每月预算');
  check(enabled||!auto&&!failover,'自动策略必须启用预算保护');
  return p;
}
export function converted(cost,p,unit){
  if(!Number.isFinite(cost)||cost<0)return null;
  const fx=unit==='CNY'?1e6:p&&(unit===p.currency||!unit&&p.assume)?p.fx:null;
  if(!fx)return null;
  const [mantissa,exp='0']=String(cost).split('e');
  const [a,b='']=mantissa.split('.');
  const shift=Number(exp)-b.length;
  return ceil(BigInt(a+b)*BigInt(fx)*10n**BigInt(Math.max(shift,0)),10n**BigInt(Math.max(-shift,0)));
}
export function calculate(p,{prompt,output,images=0,cached=0,imageTokens}){
  if(!p||![prompt,output,images,cached].every(count)||cached>prompt)return null;
  const image=imageTokens??Math.min(images*p.imageTokens,prompt-cached);
  if(!count(image)||image+cached>prompt)return null;
  const units=BigInt(prompt-cached-image)*BigInt(p.input)+BigInt(output)*BigInt(p.output)+
    BigInt(cached)*BigInt(p.cached)+BigInt(p.image)*(p.images==='page'?BigInt(images)*scale:BigInt(image));
  return ceil(units*BigInt(p.fx),scale*scale);
}
export function estimate(m,p,req){
  const images=req.pages?.length??0;
  const text=(req.instructions??instructions)+(req.context??'');
  const output=Math.min(m.maxTokens,req.maxTokens??(req.mode==='quick'?4096:8192));
  // Approximation for mixed Chinese and mathematical notation, never a billing guarantee.
  const prompt=images&&!p?null:Math.ceil(Buffer.byteLength(text,'utf8')/2)+64+images*((p?.imageTokens??0)+24);
  return {prompt,output,images,amount:calculate(p,{prompt,output,images}),cap:p?.cap??null};
}
