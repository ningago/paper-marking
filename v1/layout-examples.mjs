// These pages are hand-authored geometry and transcription fixtures, not OCR
// output. The rule keys below must never be copied into the browser draft.
const fill=(label,stem,key,extra={})=>({label,stem,key,max:5,kind:'fill',...extra});
const multi=(label,stem,key,options)=>fill(label,stem,key,{kind:'multi',max:6,partial:3,options});
const region=(role,label,y,source,extra={})=>({role,labels:label.split(','),box:[.06,y,.88,.12],source,...extra});
const answer=(...args)=>region('answer',...args);
const page=(type,...regions)=>({type,rotation:0,regions});
const question=(row,y)=>region('question',row.label,y,row.stem,{options:row.options??[],box:[.06,y,.88,row.options?.length ? .2 : .13]});
const questions=rows=>page('question',...rows.map((q,i)=>question(q,.12+i*(.84/rows.length))));
function layout(title,rows,pages,extra={}){
  const assigned=pages.map((p,i)=>({...p,id:`p${i+1}`,regions:p.regions.map((r,j)=>({...r,id:`p${i+1}r${j+1}`}))}));
  return {title,rows,pages:assigned,...extra};
}
const mixed=[fill('1','计算 $7-2$。','5'),fill('2','计算 $3^2$。','9')];
const sets=[multi('9','选出偶数。','ACD',['2','3','4','6']),multi('10','选出质数。','BC',['1','2','3','4']),multi('11','选出负数。','AD',['-2','0','1','-4'])];
const fractions=[fill('3','计算 $-\\frac{3}{4}+\\frac{1}{4}$。','-1/2'),fill('4','计算 $\\sqrt{16}+2^3$。','12')];
const vectors=[fill('5','已知 $\\vec a=(1,-2),\\vec b=(3,2)$，求 $\\vec a\\cdot\\vec b$。','-1'),fill('6','若 $a_n=2^n$，求 $a_3$。','8')];
const proof=[fill('16','求 $3+4$。','7'),{label:'17',kind:'written',max:6,stem:'证明对所有实数 $x$，$x^2-2x+1\\geq0$。',
  proof:['$x^2-2x+1=(x-1)^2$','实数的平方非负，故原不等式成立。']}];
const triangle=[fill('18(1)','求图中斜边 $AB$ 的长度。','5'),fill('18(2)','求图中三角形的面积。','6'),fill('19','计算 $5^2$。','25')];
const gaps=[fill('12','计算 $7-4$。','3'),fill('13','计算 $5+4$。','9'),fill('14','求 $6/3$。','2')];
const electives=[fill('20','计算 $8-2$。','6'),fill('21','计算 $2+3$。','5',{group:'选做一'}),fill('22','计算 $3+3$。','6',{group:'选做一'})];
export const layouts={
  b01:layout('题答同页',mixed,[page('mixed',question(mixed[0],.1),answer('1',.26,'5'),question(mixed[1],.48),answer('2',.64,'9'))]),
  b02:layout('分卷与细则',mixed,[questions(mixed),page('answer',answer('2',.16,'8'),answer('1',.36,'5')),page('rubric',region('rubric','2',.12,'仅供批阅阶段使用'))]),
  b03:layout('密排多选',sets,[questions(sets),page('answer',...sets.map((q,i)=>answer(q.label,.22+i*.085,q.key,{box:[.08,.22+i*.085,.84,.079],read:['AD','BC','AD'][i]})))]),
  b04:layout('字号与邻行',sets,[questions(sets),page('answer',answer('9',.2,'ACD'),answer('10',.33,'BC',{small:true,read:'ABC'}),answer('11',.46,'AD'))]),
  b05:layout('负号、分式与根式',fractions,[questions(fractions),page('answer',answer('3',.16,'-1/2',{read:'1/2'}),answer('4',.38,'12'))]),
  b06:layout('向量与上下标',vectors,[questions(vectors),page('answer',answer('5',.12,'-1',{read:'1'}),answer('6',.36,'8'))]),
  b07:layout('跨页证明与补页',proof,[questions(proof),page('answer',answer('16',.14,'7'),answer('17',.41,proof[1].proof[0],{part:1,total:2})),page('answer',answer('17',.12,proof[1].proof[1],{part:2,total:2}))],{supplement:'p3'}),
  b08:layout('共享三角形',triangle,[page('question',region('shared','18(1),18(2)',.08,'AC=3，BC=4',{read:'AC=8，BC=4',figure:'triangle',box:[.06,.08,.88,.29]}),...triangle.map((q,i)=>question(q,.4+i*.16))),page('answer',answer('18(1)',.12,'5'),answer('18(2)',.34,'6'),answer('19',.56,'25'))]),
  b09:layout('空白与缺页',gaps,[questions(gaps),page('answer',answer('12',.2,'3'),answer('13',.45,''))]),
  b10:layout('重复作答与选做',electives,[questions(electives),page('answer',answer('20',.1,'6'),answer('21',.31,'4'),answer('22',.6,'6')),page('answer',answer('21',.15,'5'))]),
  b11:layout('侧向答卷',mixed,[questions(mixed),page('answer',answer('1',.24,'5',{upright:90}),answer('2',.56,'9',{upright:90}))]),
  b12:layout('低清晰度与遮挡',fractions,[questions(fractions),page('answer',answer('3',.21,'-1/2',{low:true,read:'1/2'}),answer('4',.5,'1…',{obscured:true}))])
};
