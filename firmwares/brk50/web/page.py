from pathlib import Path
from base64 import b64encode
from html import escape
import sys
home=Path(__file__).resolve().parent
out=Path(sys.argv[1]) if len(sys.argv)>1 else home.parents[2]/'docs/gp50/lab.html'
page=(home/'lab.html').read_text().replace('@@WASM@@',b64encode((home.parents[2]/'build/brk50/brk50.wasm').read_bytes()).decode())
page=page.replace('@@LICENCE@@',escape((home.parent/'LICENSE').read_text()+'\n'+(home.parent/'vendor/frost/LICENSE').read_text()))
out.write_text(page)
print(f'Wrote {out.name} ({out.stat().st_size} bytes)')
