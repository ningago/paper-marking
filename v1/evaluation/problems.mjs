// Public, original development material. A question owns its split, never an individual answer.
function point(id, max, target, condition, after) {
  return {id, max, target, levels: [
    {id: 'none', score: 0, condition: '缺失或不满足给分条件'},
    {id: 'full', score: max, condition}
  ], ...(after && {requires: [after], followThrough: true})};
}

function problem(id, topic, stem, max, reference, methods, criteria, responses) {
  const written = Array.isArray(criteria);
  const {kind = 'written', ...objective} = written ? {} : criteria;
  const label = String(Number(id.slice(1)));
  const question = {id, version: 'q1', label, kind, max, stem, source: '知卷自拟练习'};
  const rule = {questionId: id, questionVersion: 'q1', version: 'r1', max, blankIsZero: true,
    source: written ? 'simulated' : 'key', ref: `自拟题 ${id} 的练习细则`,
    ...(written ? {points: criteria, paths: [{id: 'common', points: criteria.map(p => p.id)}]} : objective)};
  return {question, rule, topic, reference, methods, group: id, split: 'dev', rights: '自拟，允许公开回归测试', responses};
}

// Each array contains the verbatim lines of a confirmed answer. [] means confirmed blank.
export const problems = [
  problem('Q01', '方程', '解方程 x²−5x+6=0，写出所有实数解。', 4, 'x=2 或 x=3', ['因式分解','求根公式'], [
    point('A', 2, '化简方程', '正确分解为 (x−2)(x−3)=0 或给出等价的有效求根推导'),
    point('B', 2, '全部实根', '恰好写出两个根 2 和 3')
  ], [
    ['(x−2)(x−3)=0，故 x=2 或 x=3。'],
    ['Δ=25−24=1，x=(5±1)/2。','所以 x=3 或 x=2。'],
    ['x=2 或 x=3。'],
    ['(x+2)(x+3)=0。','所以 x=−2 或 x=−3。'], []
  ]),
  problem('Q02', '函数与导数', '求函数 f(x)=x²−4x+5 在 [0,3] 上的最大值与最小值。', 6,
    '最小值 1（x=2），最大值 5（x=0）', ['配方后检查端点','平方界估计'], [
      point('A', 2, '最小值', '推导最小值 1 并给出位置 x=2，配方不另计分'),
      point('B', 1, '左端点', '算出 f(0)=5 或等价证明左端取 5'),
      point('C', 1, '右端点', '算出 f(3)=2 或用整体不等式排除右端更大'),
      point('D', 2, '最大值', '完整比较或等价论证，并指出最大值 5 在 x=0 取得')
    ], [
      ['f(x)=(x−2)²+1，在 x=2 取最小值 1。','f(0)=5，f(3)=2。','抛物线开口向上，比较得 x=0 时最大值为 5。'],
      ['−2≤x−2≤1，故 0≤(x−2)²≤4。','f(x)=(x−2)²+1，故 x=2 时最小值为 1，x=0 时最大值为 5。'],
      ['f(x)=(x−2)²+1，','x=2 时，最小值是 1。','f(3)=2，所以最大值是 2。'],
      ['f(x)=(x−2)²+1，在 x=2 取最小值 1。','f(0)=1，f(3)=2。','比较得 x=3 时最大值为 2。'], []
    ]),
  problem('Q03', '数列', '等差数列首项为 3，第 5 项为 11。求前 10 项和。', 6, '120', ['通项求和','首尾配对'], [
    point('A', 2, '确定公差', '由已知项推出 d=2 或等价关系'),
    point('B', 2, '列求和式', '正确代入求和公式或配对，允许沿用错误公差', 'A'),
    point('C', 2, '结果', '写出 S₁₀=120')
  ], [
    ['d=(11−3)/4=2。','S₁₀=10×3+45×2。','所以 S₁₀=120。'],
    ['从 3 到 11 共 4 步，每步加 2。','末项 21，首尾配成 5 对，每对为 24。','总和 5×24=120。'],
    ['d=(11−3)/4=2。','S₁₀=120。'],
    ['d=(11−3)/4=3。','S₁₀=10×3+45×3。','S₁₀=165。'], []
  ]),
  problem('Q04', '概率统计', '袋中有 3 个红球、2 个白球。等可能不放回取两球，求恰好一红一白的概率。', 6,
    '3/5', ['组合计数','分次抽取'], [
      point('A', 2, '样本空间', '不放回的分母为 10（无序）或 5×4（有序）'),
      point('B', 2, '有利情况', '按相同计数口径列举两色各一个，分次抽取须覆盖两种顺序，允许沿用错误分母', 'A'),
      point('C', 2, '概率', '写出 3/5 或等值结果')
    ], [
      ['共 C(5,2)=10 种。','一红一白有 3×2=6 种。','P=6/10=3/5。'],
      ['红白为 3/5×2/4，白红为 2/5×3/4。','相加得 P=0.6。'],
      ['共 10 种。','P=3/5。'],
      ['两次分母都取 5，共 25 个有序对。','红白或白红共 3×2+2×3=12 个。','P=12/25。'], []
    ]),
  problem('Q05', '三角与向量', '向量 a=(1,1)，b=(1,0)，求两向量的夹角。', 6, 'π/4', ['数量积','坐标几何'], [
    point('A', 2, '方向依据', '正确求出数量积和模长，或指出射线在坐标系中的位置'),
    point('B', 2, '确定三角关系', '列出余弦计算式，或由等腰直角三角形推角，允许沿用错误模长', 'A'),
    point('C', 2, '夹角', '写出 π/4 或 45°')
  ], [
    ['a·b=1，|a|=√2，|b|=1。','cosθ=1/(√2×1)=√2/2。','θ=π/4。'],
    ['b 沿 x 轴正向，a 指向第一象限的 (1,1)。','横纵增量相等，得到等腰直角三角形，两个锐角相等。','夹角为 45°。'],
    ['a·b=1，|a|=√2，|b|=1。','θ=π/4。'],
    ['a·b=1，|a|=2，|b|=1。','cosθ=1/(2×1)=1/2。','θ=π/3。'], []
  ]),
  problem('Q06', '立体几何', '在四面体 ABCD 中，M、N 分别为 AB、AC 的中点。证明 MN 平行于平面 BCD。', 6,
    'MN∥BC 且 MN 不在平面 BCD 内，故 MN∥平面 BCD。', ['中位线定理','向量法'], [
      point('A', 2, '平行线', '由中点证明 MN∥BC 或等价方向关系'),
      point('B', 2, '位置条件', '指出 BC 在平面 BCD 内且 MN 不在该平面内'),
      point('C', 2, '线面平行判定', '基于两个已证条件正确应用判定定理并得出结论')
    ], [
      ['由中位线定理 MN∥BC。','BC 在平面 BCD 内，M 在平面外，故 MN 不在该平面内。','由线面平行判定得 MN∥平面 BCD。'],
      ['向量 MN=(向量 AC−向量 AB)/2=向量 BC/2。','BC 在平面 BCD 内，M 不在平面 BCD 上。','所以 MN 方向平行于平面且无交点，即 MN∥平面 BCD。'],
      ['由中位线定理 MN∥BC。','故 MN∥平面 BCD。'],
      ['由中位线定理 MN⊥BC。','BC 在平面 BCD 内，M 在平面外，故 MN 不在该平面内。','因此 MN⊥平面 BCD。'], []
    ]),
  problem('Q07', '解析几何', '用集合表示圆 (x−3)²+y²=4 与直线 y=0 的交点的全部横坐标。', 5,
    '{1,5}', ['代入求交'], {kind: 'fill', key: '{1,5}', compare: 'set'},
    [['{1,5}'],['{10/2,1.0}'],['{-1,5}'],['{5}'],[]]),
  problem('Q08', '三角与向量', 'sin(π/6) 等于哪一项？A. 0  B. 1/2  C. √3/2  D. 1', 5,
    'B', ['特殊角'], {kind: 'single', key: 'B', multipleIsWrong: true}, [['B'],['C'],['D'],['BC'],[]]),
  problem('Q09', '函数与导数', '设 f(x)=x³。选出正确项。A. 奇函数  B. 偶函数  C. 在 R 上递增  D. f′(0)=0', 5,
    'ACD', ['定义与求导'], {kind: 'multi', key: 'ACD', partial: 2}, [['DCA'],['AC'],['AB'],['B'],[]]),
  problem('Q10', '概率统计', '数据 1,2,3 的哪些描述正确？A. 平均数为 2  B. 极差为 3  C. 中位数为 2  D. 方差为 0。漏选得部分分。', 5,
    'AC', ['统计量定义'], {kind: 'multi', key: 'AC', partial: null}, [['AC'],['C'],['CD'],['BD'],[]])
];
