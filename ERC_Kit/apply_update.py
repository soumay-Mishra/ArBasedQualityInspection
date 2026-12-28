"""Patch a local copy of the matching VisionInspect source. No network calls."""
import hashlib, json, shutil, sys
from pathlib import Path
from datetime import datetime
here = Path(__file__).resolve().parent
root = Path(sys.argv[1]).resolve() if len(sys.argv)>1 else here.parent
def digest(p):
    return hashlib.sha256((p.read_bytes() if p.suffix in {'.glb','.bin'} else p.read_bytes().replace(b'\r\n',b'\n'))).hexdigest() if p.is_file() else None
def apply():
    manifest=json.loads((here/'files.json').read_text())
    if not (root/'frontend/package.json').is_file() or root==here:
        sys.exit('Place the extracted ERC_Kit folder beside start_all.bat, then run again.')
    pending=[]
    for name, entry in manifest.items():
        src,dst=here/name,root/name
        if not dst.resolve().is_relative_to(root) or not src.resolve().is_relative_to(here) or digest(src)!=entry['after']:
            sys.exit('Invalid update file '+name)
        current=digest(dst)
        if current==entry['after']: continue
        if current not in entry['before']:
            sys.exit('Local edits or wrong version. No files changed. Merge manually: '+name)
        pending.append(name)
    if not pending:
        print('Already updated.')
        return
    backup=root/('ERC_backup_'+datetime.now().strftime('%Y%m%d_%H%M%S'))
    backup.mkdir()
    for name in pending:
        if (root/name).exists():
            (backup/name).parent.mkdir(parents=True,exist_ok=True)
            shutil.copy2(root/name,backup/name)
    changed=[]
    try:
        for name in pending:
            (root/name).parent.mkdir(parents=True,exist_ok=True)
            changed.append(name)
            shutil.copy2(here/name,root/name)
            if digest(root/name)!=manifest[name]['after']: raise IOError(name)
    except BaseException:
        for name in reversed(changed):
            if (backup/name).exists(): shutil.copy2(backup/name,root/name)
            else: (root/name).unlink(missing_ok=True)
        raise
    print('Updated',len(pending),'files. Backup:',backup)
if __name__=='__main__': apply()
