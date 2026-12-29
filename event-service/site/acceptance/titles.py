"""检查官网标题。传入 MaShanZheng-Regular.ttf 时重建书法子集和前端字表。"""
import json
import re
import sys
from pathlib import Path
from fontTools import subset
from fontTools.ttLib import TTFont

here = Path(__file__).resolve().parent
public = here.parent / 'public'
js = public / 'js'
art = (js / 'art.mjs').read_text()
content = (js / 'content.mjs').read_text()
views = '\n'.join(p.read_text() for p in js.glob('*.mjs'))
brush, latin = [], []
for cls, body in re.findall(r'<\w+[^>]*?class="([bd](?: [\w-]+)?)"[^>]*>(.*?)</\w+>', views):
    if cls.startswith('b'):
        if '${' in body:
            brush.extend(re.findall(r"'([^']+)'", body))
        else:
            brush.append(body.replace('<br>', ''))
    elif '${' not in body:
        latin.append(re.sub('<[^>]+>', '', body))
brush.extend(re.findall(r"cardColumn\('([^']+)'", views))
brush.extend(re.findall(r"'([^']+)'", re.search(r'EDIT_DIRS = \[(.*?)\]', content)[1]))
brush.extend(['待公布', '正式议程待公布', '嘉宾名单待公布', '资料暂不可看', '服务暂不可用，请稍后重试。', '登录状态已失效，请重新登录。'])
latin.extend(['Connect Share Build', '0123456789:?', '13:30'])
dots = re.findall(r"dot\('([^']+)'", views)
dots.extend(re.findall(r"\w+: \['\w*', '([^']+)', '[^']+', [\d.]+, 'data-", views))
dates = re.findall(r"(?:dateLine|timeLine): '([^']+)'", content)
errors = re.findall(r"'([^'\n]*[一-鿿][^'\n]*。)'", (js / 'state.mjs').read_text().split('export function friendlyError')[1].split('export function completedTasks')[0])
extra = (here / 'title-characters.txt').read_text().replace('\n', '')
needed = ''.join(brush + errors) + extra + ''.join(map(chr, range(32, 127)))
bang = public / 'fonts/bangshu.woff'
if len(sys.argv) > 1:
    font = TTFont(sys.argv[1], recalcTimestamp=False)
    for table in font['cmap'].tables:
        if table.isUnicode():
            table.cmap[ord('·')] = table.cmap[ord('•')]
    sub = subset.Subsetter()
    sub.populate(text=needed)
    sub.subset(font)
    font.flavor = 'woff'
    font.save(bang)

def coverage(path):
    return ''.join(map(chr, sorted(TTFont(path).getBestCmap())))

def check(face, titles, have):
    missing = sorted(set(''.join(titles)) - set(have))
    if missing:
        sys.exit(face + ' 缺字 ' + ''.join(missing))

def bitmap(key):
    block = art.split('const ' + key + ' = {')[1].split('};')[0]
    return re.findall(r"'(.)': \[", block)

faces = dict(b=coverage(bang), d=coverage(public / 'fonts/doto.woff'))
check('书法', needed, faces['b'])
check('Doto', latin, faces['d'])
check('点阵招牌', dots, bitmap('Z') + ['/'])
check('日期', dates, bitmap('D13') + [' '])
module = js / 'font-coverage.mjs'
source = '// 由 acceptance/titles.py 从实际字体生成。\nexport const glyphs = ' + json.dumps(faces, ensure_ascii=False) + ';\n'
if len(sys.argv) > 1:
    module.write_text(source)
if module.read_text() != source:
    sys.exit('前端字表与字体不一致')
print(json.dumps({k:list(dict.fromkeys(v)) for k,v in dict(brush=brush, latin=latin, dots=dots, dates=dates, errors=errors).items()}, ensure_ascii=False))
