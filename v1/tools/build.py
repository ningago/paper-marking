"""Offline national math corpus compiler. Never invokes Word or external links."""
from pathlib import Path
import csv, hashlib, json, re, struct, sys, zipfile, math
from collections import Counter, defaultdict
from xml.etree import ElementTree as ET
import olefile

BASE = Path(__file__).resolve().parents[1]
# A full-name allowlist. Regional annotations (including province-specific versions) fail closed.
NAME = re.compile(r'(20(?:0[89]|1\d|2[0-5]))年高考数学试卷(?:（([文理])）)?（(全国卷[ⅠⅡ]|全国[ⅠⅡ甲乙]卷|大纲版[ⅠⅡ]，全国(?:Ⅰ卷|卷Ⅱ)|新课标[ⅠⅡⅢ]?卷?|新高考[ⅠⅡ]卷)）(?:（新课标Ⅰ）)?（解析卷）\.docx?')
NEW = re.compile(r'精品解析：2026年高考全国([12])卷数学高考真题（网络\s*收集版）（解析版）\.docx')

def identity(name):
    if m := NEW.fullmatch(name):
        return 2026, '全国' + 'ⅠⅡ'[int(m[1])-1] + '卷'
    if m := NAME.fullmatch(name):
        return int(m[1]), m[3].split('，')[-1] + (' · '+m[2]+'科' if m[2] else '')

def binary_doc(path):
    # Word 97-2003 FIB / CLX piece table. Read just the main story, excluding metadata.
    with olefile.OleFileIO(str(path)) as ole:
        doc = ole.openstream('WordDocument').read()
        if doc[11] & 1:
            raise ValueError('加密文件')
        table = ole.openstream('1Table' if doc[11]&2 else '0Table').read()
        offset, size = struct.unpack_from('<II',doc,0x1a2)
        c = table[offset:offset+size]
        i = 0
        while c[i] == 1:
            i += 3 + struct.unpack_from('<H',c,i+1)[0]
        if c[i]!=2:
            raise ValueError('不支持的 DOC 结构')
        n = (struct.unpack_from('<I',c,i+1)[0]-4)//12
        cp = struct.unpack_from(f'<{n+1}I',c,i+5)
        out = []
        for j in range(n):
            a = struct.unpack_from('<I',c,i+5+(n+1)*4+8*j+2)[0]
            compressed = a & 0x40000000
            start = (a&0x3fffffff)//(2 if compressed else 1)
            end = start + (cp[j+1]-cp[j])*(1 if compressed else 2)
            out.append(doc[start:end].decode('cp1252' if compressed else 'utf-16-le','replace'))
        s = ''.join(out)[:struct.unpack_from('<I',doc,76)[0]]
        return re.sub(r'\x13[^\x13\x14\x15]*\x14','',s).replace('\x15','').replace('\x01','□').split('\r')

def xml_doc(path):
    with zipfile.ZipFile(path) as z:
        if z.getinfo('word/document.xml').file_size > 50_000_000:
            raise ValueError('文档过大')
        doc = ET.fromstring(z.read('word/document.xml'))
        for p in doc.findall('./{*}body/{*}p'):
            yield ''.join((x.text or '') if x.tag.endswith('}t') else '□' if x.tag.endswith(('}imagedata','}blip')) else '' for x in p.iter())

TOPICS = {
 '集合与逻辑':'集合|交集|并集|补集|子集|命题|充要|充分条件|必要条件|逻辑',
 '复数':'复数|虚数|复平面', '向量':'向量|数量积',
 '概率统计':'概率|统计|分布列|抽样|样本|频率|分布|期望|方差|排列|组合|随机|相关|回归|二项式|计数原理|古典概型|几何概型',
 '数列':'数列|等比|等差|递推|通项|前n项',
 '立体几何':'空间|平面与平面|直线与平面|几何体|三视图|二面角|线面|面面|球的|棱柱|棱锥|体积|异面|圆锥的|圆柱|多面体|直线与直线|垂直于平面',
 '解析几何':'椭圆|抛物线|双曲线|圆锥曲线|直线|圆的|方程的曲线|轨迹|坐标|参数方程|斜率|圆与',
 '三角函数与解三角形':'三角|正弦|余弦|正切|诱导公式|两角|倍角|角平分',
 '函数与导数':'函数|导数|导函数|对数|指数|单调|奇偶|零点|切线|极值|幂的',
 '不等式与规划':'不等式|线性规划|可行域|绝对值|约束条件',
 '算法':'算法|程序|循环|流程图|进位制|框图'}
METHODS = '分类讨论 数形结合 换元法 配方法 构造函数 单调性 奇偶性 定义域 值域 导数 零点 基本不等式 交集 并集 补集 等差数列 等比数列 裂项 相消 错位相减 数学归纳法 递推关系 等价转化 空间向量 法向量 线面垂直 线面平行 面面垂直 勾股定理 正弦定理 余弦定理 二倍角公式 诱导公式 数量积 轨迹方程 判别式 韦达定理 根与系数 离心率 点到直线的距离 极坐标 参数方程 对称性 频率分布直方图 古典概型 几何概型 条件概率 全概率公式 概率分布 分布列 数学期望 方差 二项分布 独立性检验 二项式定理 共轭复数 复数的模 反证法 待定系数 消元 放缩 辅助角公式'.split()

def split_paper(p):
    ps = [re.sub(r'[\x00-\x1f]+',' ',t).strip() for t in (binary_doc(p) if p.suffix=='.doc' else xml_doc(p))]
    start = next(i for i,t in enumerate(ps) if re.match(r'^□*一.{0,6}选择题|^□*一.{0,5}单选题',t))
    if re.search(r'原\d+题略',''.join(ps)):
        raise ValueError('存在删题及重编号')
    blocks = []
    for t in ps[start:]:
        m = re.match(r'^(\d{1,2})(?:[.．、]|□\s)',t)
        if m and int(m[1]) == len(blocks)+1:
            blocks.append([])
        if blocks:
            blocks[-1].append(t)
    size = sum(t.count('【考点】')+t.count('【答案】') for t in ps)
    if not 19 <= len(blocks) <= 24 or (size and size!=len(blocks)):
        raise ValueError(f'题号与解析数需核对 {len(blocks)}/{size}')
    section = re.sub(r'\s','',ps[start])
    count = re.search('共(8|12)小题',section)
    multi = next((re.sub(r'\s','',t) for t in ps if re.match(r'^二.{1,7}(选择题|多选题)',t)), '')
    rule = re.search(r'共([34])小题，每小题([56])分',multi)
    boundary = next((i+1 for i,lines in enumerate(blocks) if multi and any(re.sub(r'\s','',line)==multi for line in lines)),None)
    answers = []
    for no, lines in enumerate(blocks,1):
        chunk = '\n'.join(lines)
        if size and chunk.count('【考点】')+chunk.count('【答案】')!=1:
            raise ValueError('解析边界不清')
        topic = re.search('【考点】([^\n]+)',chunk)
        label = next((k for k,v in TOPICS.items() if re.search(v,topic[1].split('；')[0])),None) if topic else None
        stem = re.split(r'【|\n答案|\nA[.．]',chunk)[0]
        body = re.split(r'【分析】|【详解】|【解答】|\n解析',chunk,1)
        analysis = body[-1].split('【点评】')[0] if len(body)>1 else ''
        row = dict(n=no,stem=stem,analysis=analysis,label=label,methods=[k for k in METHODS if k in analysis][:5])
        # Only use explicit single-choice points. A conflicting answer disables the key.
        points = re.match(r'^\d+[.．]（5分）',chunk) or '每小题5分' in section
        if count and no<=int(count[1]) and (not boundary or no<=boundary) and points:
            keys = re.findall(r'(?:【答案】|故选[：:]?)\s*([A-D]+)(?=[。．.\s，,、]|$)',chunk)
            if len(set(keys))==1 and len(keys[0])==1:
                row.update(answer=keys[0],max=5)
        if (boundary==8 and rule and 8<no<=8+int(rule[1])
                and '有选错的得0分' in multi and re.search('全部选对的?得'+rule[2]+'分',multi)):
            key = re.search(r'【答案】\s*([A-D]{2,4})\s*(?:\n|$)',chunk)
            if key and len(key[1])==len(set(key[1])):
                row.update(answer=''.join(sorted(key[1])),max=int(rule[2]),multi=True,
                           partial=2 if '部分选对的得2分' in multi else None)
        answers.append(row)
    return answers

def tokens(s):
    return [w[i:i+n] for w in re.findall('[一-鿿]+',s) for n in (2,3) for i in range(len(w)-n+1)]

def norm(vec):
    d = math.sqrt(sum(v*v for v in vec.values())) or 1
    return {k:v/d for k,v in vec.items()}

def vector(s,idf):
    return norm({k:(1+math.log(v))*idf[k] for k,v in Counter(tokens(s)).items() if k in idf})

def train(rows):
    df = Counter(k for row in rows for k in sorted(set(tokens(row['stem']))))
    idf = {k:round(math.log((len(rows)+1)/(v+1))+1,6) for k,v in df.items() if 2<=v<len(rows)*.5}
    centers = defaultdict(Counter)
    for r in rows:
        centers[r['label']].update(vector(r['stem'],idf))
    return dict(idf=idf, centers={k:{t:round(w,6) for t,w in norm(c).items()} for k,c in centers.items()})

def predict(s,model):
    vec = vector(s,model['idf'])
    scores = sorted(((sum(v*c.get(t,0) for t,v in vec.items()),k) for k,c in model['centers'].items()),reverse=True)
    return scores[0][1] if scores[0][0]>=.12 and scores[0][0]-scores[1][0]>=.035 else None

def build(root, dest, audit):
    if not root.is_dir() or root.name!='2.数学科目':
        raise ValueError('请指定 2.数学科目 目录')
    papers,log,rows = [],[],[]
    for p in sorted(root.rglob('*')):
        if p.suffix.lower() not in ['.doc','.docx'] or p.is_symlink() or not p.resolve().is_relative_to(root.resolve()):
            continue
        entry = [str(p.relative_to(root)),'未匹配全国卷解析白名单',0,0,'']
        log.append(entry)
        ident = identity(p.name)
        if not ident or any(re.search('地方|自主命题|北京|天津|河北|山西|内蒙古|辽宁|吉林|黑龙江|上海|江苏|浙江|安徽|福建|江西|山东|河南|湖北|湖南|广东|广西|海南|重庆|四川|贵州|云南|西藏|陕西|甘肃|青海|宁夏|新疆',folder) for folder in p.relative_to(root).parts[:-1]): continue
        year, name = ident
        digest = hashlib.sha256(p.read_bytes()).hexdigest()
        entry[4] = digest
        try:
            questions = split_paper(p)
        except (ValueError,StopIteration,KeyError,struct.error) as e:
            entry[1]='隔离 '+(str(e) or '缺少选择题标题')
            continue
        title = f'{year} · {name}'
        if any(t['title']==title for t in papers): raise ValueError('重复卷别 '+title)
        entry[1:4]=['入库',len(questions),sum('answer' in q for q in questions)]
        papers.append(dict(id=digest[:16],title=title,year=year,questions=questions))
        for q in questions:
            q['year']=year
            rows.append(q)
    # Hold out entire years. Deduplicate normalized stems before evaluating the classifier.
    unique = {}
    for r in sorted(rows,key=lambda x:x['year']):
        key = re.sub(r'^[0-9]+[.．、](（\d+分）)?','',r['stem'])
        key = re.sub(r'\s+','',key)
        if r['label'] and tokens(key): unique.setdefault(key,r)
    trainset = [r for r in unique.values() if r['year']<=2016]
    test = [r for r in unique.values() if 2017<=r['year']<=2018]
    if not trainset or not test: raise ValueError('缺少可训练或留出样本，保留原库')
    model = train(trainset)
    preds = [predict(r['stem'],model) for r in test]
    metrics = dict(train=len(trainset),test=len(test),classified=sum(bool(k) for k in preds),correct=sum(k==r['label'] for k,r in zip(preds,test)))
    model = train(list(unique.values()))
    for r in rows:
        r['topic'] = r['label'] or predict(r['stem'],model)
        r['predicted'] = bool(r['topic'] and not r['label'])
        for k in ['stem','label','analysis','year']: del r[k]
    stats = dict(papers=len(papers),questions=len(rows),keys=sum('answer' in r for r in rows),multi=sum(bool(r.get('multi')) for r in rows),usable=sum(bool(r.get('answer') or r['topic'] or r['methods']) for r in rows),methods=sum(bool(r['methods']) for r in rows),topics=sum(bool(r['topic']) for r in rows),quarantined=sum(r[1].startswith('隔离') for r in log),fit=len(unique),evaluation=metrics)
    dest.mkdir(exist_ok=True,parents=True)
    audit.mkdir(exist_ok=True,parents=True)
    with (audit/'manifest.csv').open('w',encoding='utf-8-sig',newline='') as f:
        w=csv.writer(f);w.writerow(['数学目录相对路径','状态','题目数','选择题核对数','解析文件 SHA256']);w.writerows(log)
    (audit/'metrics.json').write_text(json.dumps(stats,ensure_ascii=False,indent=2),encoding='utf-8')
    target=dest/'national.json'
    tmp=target.with_suffix('.building')
    tmp.write_text(json.dumps(dict(schema=1,scope='national-math',stats=stats,model=model,papers=sorted(papers,key=lambda p:-p['year'])),ensure_ascii=False,separators=(',',':')),encoding='utf-8')
    tmp.replace(target)
    print(stats)
    for entry in log:
        if entry[1].startswith('隔离'): print(Path(entry[0]).name,entry[1])

if __name__=='__main__':
    build(Path(sys.argv[1]) if len(sys.argv)>1 else BASE.parent/'docs/2.数学科目', BASE/'data', BASE.parent/'output/national')
