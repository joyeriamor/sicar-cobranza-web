"""Build the GitHub Pages /docs site from an explicit public-file allowlist."""
from pathlib import Path
import shutil

root = Path(__file__).resolve().parent.parent
files = ('index.html', 'styles.css', 'theme.js', 'config.js', 'business-rules.js',
         'workflow.js', 'management.js', 'operations.js', 'app.js', 'auth.js')
output = root / 'docs'
output.mkdir(exist_ok=True)
for name in files:
    shutil.copyfile(root / 'web' / name, output / name)
(output / '.nojekyll').write_text('', encoding='utf-8')
print(f'{len(files)} archivos públicos preparados en docs/.')
