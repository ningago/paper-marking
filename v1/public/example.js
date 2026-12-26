export const example={title:'二次函数的最值',mode:'detail',result:{basis:'自拟示例',items:[
 {id:'01（1）',page:1,max:4,score:4,evidence:'$f(x)=(x-2)^2+1$，顶点 $(2,1)$。',reason:'配方正确，顶点坐标与配方结果一致。',steps:['写出配方形式，得 2 分。','读出顶点坐标，得 2 分。'],solution:'由 $x^2-4x+5=(x-2)^2+1$，可得顶点 $(2,1)$。'},
 {id:'01（2）',page:1,max:6,score:3,evidence:'$x=2$ 时最小值为 $1$。$f(3)=2$，所以最大值为 $2$。',reason:'只计算了右端点。左端点离对称轴更远，函数值更大。',steps:['顶点位于区间内，最小值及位置正确，得 2 分。','右端点代入正确，得 1 分。未比较左端点，少 1 分。','最大值和依据均不成立，该项未得 2 分。'],solution:'当 $0\\le x\\le3$ 时，$-2\\le x-2\\le1$，于是 $0\\le (x-2)^2\\le4$。故 $f_{\\min}=1$，此时 $x=2$。$f_{\\max}=5$，此时 $x=0$。'}],tips:['把 $x=0$ 代回原式，比较两个端点与顶点的函数值。','把区间换成 $[0,4]$，试着找出所有取得最大值的位置。']}};
// Public, self-authored demonstration. Keep the legacy sample for compatibility tests.
export const pointExample=structuredClone(example);
function demoPoint(id,target,score,max,reason,quote){
  return {id,target,score,max,reason,source:'simulated',evidence:quote?[{line:'L1',page:1,quote}]:[]};
}
const [vertex,extrema]=pointExample.result.items;
vertex.points=[demoPoint('A','配方',2,2,'正确化为顶点式。','$f(x)=(x-2)^2+1$'),demoPoint('B','顶点坐标',2,2,'横纵坐标均正确。','顶点 $(2,1)$')];
vertex.equivalent='也可以先求对称轴，再代入求顶点的纵坐标。';
extrema.points=[demoPoint('A','确定最小值',2,2,'结合上一问的配方，最小值及位置正确。','$x=2$ 时最小值为 $1$'),demoPoint('B','左端点',0,1,'遗漏左端点 $f(0)$。'),demoPoint('C','右端控制',1,1,'右端点计算正确。','$f(3)=2$'),demoPoint('D','最大值',0,2,'没有覆盖整个区间，结论错误。','最大值为 $2$')];
extrema.firstError='B';
extrema.equivalent='可以比较顶点和两端点的函数值，也可以直接确定 $(x-2)^2$ 在区间内的取值范围。';
extrema.advice=pointExample.result.tips[0];
