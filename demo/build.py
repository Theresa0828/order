"""把試用版組到 demo/dist：試用入口 + 兩個頁面 + 假資料設定（不含任何真實資料）"""
import os, shutil
here = os.path.dirname(os.path.abspath(__file__))
docs = os.path.join(here, '..', 'docs')
dist = os.path.join(here, 'dist')
shutil.rmtree(dist, ignore_errors=True)
os.makedirs(os.path.join(dist, 'assets'))
shutil.copy(os.path.join(here, 'index.html'), os.path.join(dist, 'index.html'))
shutil.copy(os.path.join(here, 'config.js'), os.path.join(dist, 'config.js'))
shutil.copy(os.path.join(docs, 'index.html'), os.path.join(dist, 'consumer.html'))
shutil.copy(os.path.join(docs, 'admin.html'), os.path.join(dist, 'admin.html'))
# 試用版的查詢頁叫 consumer.html（index.html 是試用入口）
with open(os.path.join(docs, 'privacy.html'), encoding='utf-8') as f:
    page = f.read().replace('href="index.html"', 'href="consumer.html"')
with open(os.path.join(dist, 'privacy.html'), 'w', encoding='utf-8') as f:
    f.write(page)
for f in ['common.js', 'mock.js', 'consumer.js', 'admin.js', 'style.css', 'privacy.js']:
    shutil.copy(os.path.join(docs, 'assets', f), os.path.join(dist, 'assets', f))
shutil.copytree(os.path.join(docs, 'assets', 'vendor'), os.path.join(dist, 'assets', 'vendor'))
# 試用用的好賣+訂單檔範例（假資料）
shutil.copy(os.path.join(here, 'static', 'haomai-orders-sample.xlsx'), os.path.join(dist, 'haomai-orders-sample.xlsx'))
print('\n'.join(sorted(os.path.relpath(os.path.join(r, f), dist) for r, _, fs in os.walk(dist) for f in fs)))
