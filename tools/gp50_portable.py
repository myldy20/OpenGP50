#!/usr/bin/env python3
"""Build the portable GP-50 checker from the Pages sources using only the standard library."""
import argparse
import base64
import hashlib
import re
from html import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SITE = ROOT / "docs/gp50"
DEST = ROOT / "OpenGP50.html"


def inline_code(filename):
    source = (SITE / filename).read_text(encoding="utf-8")
    # The source modules use named imports and have no overlapping top-level declarations.
    source = re.sub(r"^import \{[^\n]+\} from '\./(?:container|protocol|backup|recovery)\.mjs';\n", "", source, flags=re.M)
    source = re.sub(r"^export (?=(?:async )?function |const )", "", source, flags=re.M)
    if re.search(r"^(import|export) ", source, re.M) or "</script" in source.lower():
        raise ValueError(f"unsupported dependency in {filename}")
    return source


def b64(data):
    return base64.b64encode(data).decode("ascii")


def csp_hash(text):
    return "'sha256-" + b64(hashlib.sha256(text.encode()).digest()) + "'"


def make_page():
    page = (SITE / "index.html").read_text(encoding="utf-8")
    css = (SITE / "style.css").read_text(encoding="utf-8")
    css += "#lab-frame{position:fixed;inset:0;width:100%;height:100%;border:0;background:#0d1218;z-index:1}"
    lab = (SITE / "lab.html").read_text(encoding="utf-8")
    lab = lab.replace('href="./"', 'href="#back" id="back"')
    lab = lab.replace('scene(0);testSignal();', """document.getElementById('back').onclick=e=>{
  e.preventDefault(); parent.postMessage('close-lab','*');
};
scene(0);testSignal();""")
    lab_script = lab.split("<script>")[1].split("</script>")[0]
    lab_style = lab.split("<style>")[1].split("</style>")[0]
    example = b64((SITE / "brk50.fixture.gz").read_bytes())
    app = "\n".join(inline_code(n) for n in ("container.mjs", "protocol.mjs", "backup.mjs", "recovery.mjs", "app.mjs"))
    script = """'use strict';
const audioFrame=document.getElementById('lab-frame');
for(const link of document.querySelectorAll('a[href="lab.html"]')) {
  link.onclick=e=>{
    e.preventDefault();
    audioFrame.hidden=false;
    audioFrame.srcdoc=document.getElementById('lab-source').textContent;
    audioFrame.focus();
  };
}
window.addEventListener('message',event=>{
  if(event.source===audioFrame.contentWindow && event.data==='close-lab'){
    audioFrame.hidden=true;
    audioFrame.removeAttribute('srcdoc');
    document.querySelector('a.sound').focus();
  }
});
""" + app
    # No network requests, including for the local test fixture. Allow only the bundled scripts.
    policy = ("default-src 'none'; base-uri 'none'; form-action 'none'; img-src data:; frame-src 'self'; "
              f"script-src 'wasm-unsafe-eval' {csp_hash(script)} {csp_hash(lab_script)}; "
              f"style-src {csp_hash(css)} {csp_hash(lab_style)} 'unsafe-hashes' {csp_hash('display:inline-block;margin-bottom:14px')}")
    page = re.sub(r'content="default-src [^"]+"', 'content="'+policy+'"', page)
    page = page.replace('<link rel="stylesheet" href="style.css">','<style>'+css+'</style>')
    page = page.replace('<script type="module" src="app.mjs"></script>', '')
    page = page.replace('src="pedal.svg"', 'src="data:image/svg+xml;base64,'+b64((SITE/"pedal.svg").read_bytes())+'"')
    page = page.replace('href="./" class="logo"', 'href="#top" class="logo"')
    blocks = (f'<div hidden id="embedded-example">{example}</div>\n'
              f'<div hidden id="lab-source">{escape(lab, quote=False)}</div>\n'
              '<iframe hidden id="lab-frame" title="BRK50" sandbox="allow-scripts allow-downloads"></iframe>\n'
              f'<script>{script}</script>')
    return page.replace('</body>',blocks+'\n</body>').encode()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check",action="store_true")
    args = parser.parse_args()
    result = make_page()
    if args.check:
        if result != DEST.read_bytes():
            raise SystemExit("Regenerate OpenGP50.html with python3 tools/gp50_portable.py")
    else:
        DEST.write_bytes(result)
    print(f"OK {DEST.name} ({len(result)} bytes)")
