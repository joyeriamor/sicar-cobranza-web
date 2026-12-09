"""Build the standalone preview from the current web source; no client data."""
from base64 import b64encode
from pathlib import Path

root = Path(__file__).resolve().parent
source = (root / 'index.html').read_text(encoding='utf-8')
source = source.replace('<link rel="stylesheet" href="styles.css">', '<style>' + (root / 'styles.css').read_text(encoding='utf-8') + '</style>')
for name in ('config.js', 'theme.js', 'business-rules.js', 'workflow.js', 'management.js', 'operations.js', 'app.js', 'remote.js', 'import.js', 'reports.js', 'cut-export.js', 'commissions.js', 'admin.js', 'auth.js'):
    source = source.replace('<script src="' + name + '" defer></script>', '<script src="' + name + '"></script>')
    source = source.replace('<script src="' + name + '"></script>', '<script>\n' + (root / name).read_text(encoding='utf-8') + '\n</script>')
logo = b64encode((root / 'amor-color.webp').read_bytes()).decode('ascii')
source = source.replace('"amor-color.webp"', f'"data:image/webp;base64,{logo}"')
for output in (root / 'vista-previa.html', root.parent / 'amor-preview.html'):
    output.write_text(source, encoding='utf-8')
    print(output.name)
