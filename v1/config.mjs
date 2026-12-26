import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {resolve,dirname} from 'node:path';
const base=dirname(fileURLToPath(import.meta.url));
export const relay='https://www.airelay.pro';
export function settings(env,listed){
  if(!env.GPT_CONFIG)return env;
  if(env.MARK_URL||env.MARK_KEY)throw Error('请仅配置一种模型接入方式');
  const lines=readFileSync(resolve(base,env.GPT_CONFIG),'utf8').split(/\r?\n/).map(s=>s.trim());
  const urls=lines.filter(s=>/^BASE_URL\s*=/i.test(s));
  const keys=lines.filter(s=>/^sk-\S+$/.test(s));
  const model=env.MARK_MODEL||'gpt-5.6-sol';
  if(urls.length!==1||urls[0]!==`BASE_URL=${relay}`||keys.length!==1||!/^gpt-[a-z0-9.-]+$/.test(model)||!lines.some(s=>s.split(/[\s,，;；]+/).includes(model)))throw Error('GPT 配置文件格式、域名或模型不匹配');
  if(listed)listed.push(...lines.flatMap(s=>s.split(/[\s,，;；]+/)).filter(s=>/^gpt-[a-z0-9.-]+$/.test(s)));
  return {MARK_URL:relay+'/v1/chat/completions',MARK_MODEL:model,MARK_KEY:keys[0]};
}
