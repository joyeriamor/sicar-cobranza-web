"""Build the GitHub Pages /docs site from an explicit public-file allowlist."""
from hashlib import sha256
from pathlib import Path
import re
import shutil

root = Path(__file__).resolve().parent.parent
files = ('index.html', 'styles.css', 'theme.js', 'config.js', 'business-rules.js',
         'workflow.js', 'management.js', 'operations.js', 'app.js', 'remote.js', 'import.js', 'reports.js', 'cut-export.js', 'commissions.js', 'admin.js', 'pending.js', 'auth.js', 'amor-color.webp')
output = root / 'docs'
output.mkdir(exist_ok=True)
source = root / 'web'
assets = files[1:]
versions = {name: sha256((source / name).read_bytes()).hexdigest()[:12] for name in assets}
html = (source / 'index.html').read_text(encoding='utf-8')
for name in assets:
    # Leave the source HTML and external CDN URLs intact.
    reference = rf'(\b(?:src|href)="){re.escape(name)}(")'
    html, replaced = re.subn(reference, lambda match: f'{match[1]}{name}?v={versions[name]}{match[2]}', html)
    if not replaced:
        raise ValueError(f'Falta la referencia a {name} en web/index.html')

for name in assets:
    shutil.copyfile(source / name, output / name)
(output / 'index.html').write_text(html, encoding='utf-8')
(output / '.nojekyll').write_text('', encoding='utf-8')
print(f'{len(files)} archivos públicos preparados en docs/.')
