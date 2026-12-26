// Independently specified regression targets. Never derive these values from the engine or a baseline.
const target = (score, points, firstError) => ({score, points, firstError});
const blank = {score: 0};
export const expected = {
  Q01: [target(4,{A:2,B:2}), target(4,{A:2,B:2}), target(2,{A:0,B:2},'A'), target(0,{A:0,B:0},'A'), blank],
  Q02: [target(6,{A:2,B:1,C:1,D:2}), target(6,{A:2,B:1,C:1,D:2}),
    target(3,{A:2,B:0,C:1,D:0},'B'), target(3,{A:2,B:0,C:1,D:0},'B'), blank],
  Q03: [target(6,{A:2,B:2,C:2}), target(6,{A:2,B:2,C:2}), target(4,{A:2,B:0,C:2},'B'), target(2,{A:0,B:2,C:0},'A'), blank],
  Q04: [target(6,{A:2,B:2,C:2}), target(6,{A:2,B:2,C:2}), target(4,{A:2,B:0,C:2},'B'), target(2,{A:0,B:2,C:0},'A'), blank],
  Q05: [target(6,{A:2,B:2,C:2}), target(6,{A:2,B:2,C:2}), target(4,{A:2,B:0,C:2},'B'), target(2,{A:0,B:2,C:0},'A'), blank],
  Q06: [target(6,{A:2,B:2,C:2}), target(6,{A:2,B:2,C:2}), target(2,{A:2,B:0,C:0},'B'), target(2,{A:0,B:2,C:0},'A'), blank],
  Q07: [{score:5},{score:5},{score:0},{score:0},blank],
  Q08: [{score:5},{score:0},{score:0},{score:0},blank],
  Q09: [{score:5},{score:2},{score:0},{score:0},blank],
  Q10: [{score:5},{score:null,code:'NO_PARTIAL'},{score:0},{score:0},blank]
};

// Fixed observations for 1.1-A. Positive marks cite one or more entire answer lines.
const yes = (reason, ...lines) => ({level: 'full', reason, lines});
const no = (reason, ...lines) => ({level: 'none', reason, lines});
const path = (marks, firstError) => ({marks, firstError});
export const observations = {
  Q01: [
    path({A:yes('分解为两个正确的一次因式',1), B:yes('两根齐全',1)}),
    path({A:yes('判别式及求根公式正确',1), B:yes('两根齐全',2)}),
    path({A:no('未展示求根过程'), B:yes('两根正确',1)},'A'),
    path({A:no('一次项符号相反',1), B:no('两根均不满足原式',2)},'A')
  ],
  Q02: [
    path({A:yes('配方得顶点与最小值',1), B:yes('左端值正确',2), C:yes('右端值正确',2), D:yes('结合开口与端点确定最大值和位置',2,3)}),
    path({A:yes('平方下界可取',1,2), B:yes('左端达到上界',2), C:yes('右端平方不超过 4',1), D:yes('全区间上界在左端取到',1,2)}),
    path({A:yes('配方得最小值与位置',1,2), B:no('遗漏左端点'), C:yes('右端值正确',3), D:no('仅检查右端，最大值错误',3)},'B'),
    path({A:yes('最小值和位置正确',1), B:no('左端代入结果错误',2), C:yes('右端值正确',2), D:no('沿用错误端点，结论错误',3)},'B')
  ],
  Q03: [
    path({A:yes('由第五项确定公差',1), B:yes('按通项求和',2), C:yes('和正确',3)}),
    path({A:yes('每步增量正确',1), B:yes('首尾配对正确',2), C:yes('和正确',3)}),
    path({A:yes('公差正确',1), B:no('缺求和式'), C:yes('和正确',2)},'B'),
    path({A:no('8 除以 4 算错',1), B:yes('按所求公差正确列式',2), C:no('和错误',3)},'A')
  ],
  Q04: [
    path({A:yes('无序计数正确',1), B:yes('乘法原理计数正确',2), C:yes('概率正确',3)}),
    path({A:yes('每次可选数正确',1), B:yes('两种次序均列出',1), C:yes('小数值正确',2)}),
    path({A:yes('样本数正确',1), B:no('缺少有利情况计数'), C:yes('概率正确',2)},'B'),
    path({A:no('误用放回抽取',1), B:yes('两种次序计数独立正确',2), C:no('错误分母导致结果偏小',3)},'A')
  ],
  Q05: [
    path({A:yes('模长与数量积正确',1), B:yes('余弦关系正确',2), C:yes('弧度正确',3)}),
    path({A:yes('两方向定位正确',1), B:yes('由等腰直角三角形确定锐角',2), C:yes('角度正确',3)}),
    path({A:yes('模长与数量积正确',1), B:no('缺三角关系推导'), C:yes('角度正确',2)},'B'),
    path({A:no('模长遗漏平方根',1), B:yes('沿用该模长正确计算余弦',2), C:no('夹角错误',3)},'A')
  ],
  Q06: [
    path({A:yes('正确使用中位线定理',1), B:yes('交代两直线与平面的位置',2), C:yes('判定条件齐备',1,2,3)}),
    path({A:yes('向量成比例',1), B:yes('指出平面内直线与平面外点',2), C:yes('通过方向与位置证明平行',1,2,3)}),
    path({A:yes('得出线线平行',1), B:no('未说明位置条件'), C:no('直接跳到结论',2)},'B'),
    path({A:no('把平行写成垂直',1), B:yes('位置条件独立正确',2), C:no('推论与目标均错误',3)},'A')
  ]
};
