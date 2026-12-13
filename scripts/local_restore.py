"""Explicit loopback-only recovery console for a stopped disposable Wrangler D1."""
import argparse
import hashlib
import hmac
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import secrets
import sqlite3
import subprocess
import tempfile
import time

import activate_workspace_restore
import restore_workspace

ROOT = Path(__file__).resolve().parents[1]


class Console(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(5)

    def log_message(self, *args):
        pass

    def send(self, status, content, mime='application/json'):
        body = content if isinstance(content, bytes) else json.dumps(content).encode()
        self.send_response(status)
        self.send_header('Content-Type', mime)
        self.send_header('Content-Length', str(len(body)))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.send_header('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.end_headers()
        self.wfile.write(body)

    def owner(self, conn):
        raw = SimpleCookie(self.headers.get('Cookie','')).get('br_session')
        self.digest = hashlib.sha256((raw.value if raw else '').encode()).hexdigest()
        row = conn.execute("""SELECT u.id,u.password_hash FROM users u JOIN sessions s ON s.user_id=u.id
            JOIN organization_members m ON m.user_id=u.id JOIN organizations o ON m.organization_id=o.id
            WHERE u.handle=? AND s.digest=? AND s.security_version=u.security_version
            AND s.expires>unixepoch() AND julianday(s.last_seen)>julianday('now','-30 minutes')
            AND m.role='Owner' AND o.archived_at IS NULL AND o.kind='personal' AND o.id='personal:'||u.id""",
            (self.server.args.owner_handle, self.digest)).fetchone()
        if not row or time.monotonic() >= self.server.deadline:
            raise PermissionError()
        return tuple(row)

    def status(self, conn, owner):
        rows = conn.execute("""SELECT o.id,o.archived_at FROM organizations o JOIN audit_events a
            ON a.organization_id=o.id
            WHERE a.action='restore.staged' AND a.actor=?
            AND json_extract(a.detail,'$.manifest_hash')=?""", (owner,self.server.checksum)).fetchall()
        if len(rows)>1:
            raise ValueError('Ambiguous staging job')
        if not rows:
            return 'ready', None
        return ('staged' if rows[0][1] is not None else 'active'), rows[0][0]

    def do_GET(self):
        if self.headers.get('Host')!=self.server.host:
            return self.send(403,{})
        if self.path=='/':
            return self.send(200,b'<!doctype html><meta charset=utf-8><meta name="viewport" content="width=device-width,initial-scale=1"><title>BriefReady recovery</title><link rel="stylesheet" href="/console.css"><main></main><script src="/console.js"></script>', 'text/html')
        if self.path=='/console.css':
            return self.send(200,(ROOT/'Godson/restore.css').read_bytes(),'text/css')
        if self.path=='/console.js':
            return self.send(200,self.server.bundle,'text/javascript')
        self.send(404,{})

    def do_POST(self):
        srv=self.server
        if (self.headers.get('Host')!=srv.host or self.headers.get('Origin')!='http://'+srv.host or
                self.headers.get('Content-Type')!='application/json' or self.headers.get('Transfer-Encoding')):
            return self.send(403,{})
        try:
            length=int(self.headers.get('Content-Length','0'))
            if not 0<length<=2048:
                raise ValueError()
            data=json.loads(self.rfile.read(length))
            if not isinstance(data,dict):
                raise ValueError()
            conn=sqlite3.connect(restore_workspace.find_d1(srv.args.persist_to))
            try:
                owner,stored=self.owner(conn)
                state,org=self.status(conn,owner)
            finally:
                conn.close()
            csrf=hmac.new(srv.secret,(self.digest+srv.checksum).encode(),'sha256').hexdigest()
            if self.path=='/status':
                return self.send(200,dict(state=state,organization=org,csrf=csrf,**srv.summary))
            if (self.path not in ('/stage','/activate') or data.get('csrf')!=csrf or
                    data.get('checksum')!=srv.checksum or data.get('organization')!=org or
                    data.get('confirm') is not True or srv.failures>=5):
                raise PermissionError()
            password=data.get('password')
            if not isinstance(password,str) or not 12<=len(password)<=128:
                raise PermissionError()
            version,salt,digest=stored.rsplit('$',2)
            if version!='scrypt$v1$32768$8$1':
                raise PermissionError()
            srv.failures+=1
            actual=hashlib.scrypt(password.encode(),salt=bytes.fromhex(salt),n=32768,r=8,p=1,maxmem=64*1024*1024)
            if not hmac.compare_digest(actual.hex(),digest):
                raise PermissionError()
            srv.failures=0

            def guard(db):
                if self.owner(db)!=(owner,stored) or self.status(db,owner)!=(state,org):
                    raise PermissionError()

            if self.path=='/stage' and state=='ready':
                result=restore_workspace.execute(srv.args,guard)
            elif self.path=='/activate' and state=='staged':
                srv.args.organization_id=org
                result=activate_workspace_restore.execute(srv.args,guard)
            else:
                return self.send(409,{'detail':'Job changed. Refresh to review its state.'})
        except PermissionError:
            return self.send(403,{'detail':'Check the owner session, password and recovery window. Five failed attempts lock this console.'})
        except (ValueError,TypeError,KeyError,sqlite3.Error,OSError):
            return self.send(409,{'detail':'Recovery rejected. Check the archive, destination and staging integrity.'})
        self.send(200,result)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive',type=Path,required=True)
    parser.add_argument('--persist-to',type=Path,required=True)
    parser.add_argument('--owner-handle',required=True)
    args=parser.parse_args()
    restore_workspace.find_d1(args.persist_to)
    with tempfile.TemporaryDirectory() as tmp, HTTPServer(('127.0.0.1',0),Console) as srv:
        archive=Path(tmp)/'archive'
        with args.archive.open('rb') as f:
            archive.write_bytes(f.read(restore_workspace.MAX_ARCHIVE_FILE+1))
        args.archive=archive
        args.identity_map=Path(tmp)/'mapping'
        args.identity_map.write_text('{}')
        args.workspace_name=None
        args.new_ids=True
        manifest,rows=restore_workspace.load_archive(archive)
        restore_workspace.validate_relations(rows,manifest['organizationId'])
        if rows['notices']:
            raise ValueError('Notices require explicit identity mapping. Use the operator CLI.')
        srv.args=args
        srv.checksum=manifest['manifestSha256']
        srv.summary=dict(owner=args.owner_handle,checksum=srv.checksum,projects=len(rows['projects']),
                         records=manifest['entryCount'],created=manifest['createdAt'],size=manifest['totalBytes'])
        srv.bundle=subprocess.check_output([ROOT/'node_modules/.bin/esbuild',ROOT/'Godson/RestoreConsole.tsx',
            '--bundle','--minify','--define:process.env.NODE_ENV="production"'])
        srv.secret=secrets.token_bytes(32)
        srv.host='127.0.0.1:'+str(srv.server_port)
        srv.failures=0
        srv.timeout=1
        srv.deadline=time.monotonic()+900
        print('http://'+srv.host+'/',flush=True)
        while time.monotonic()<srv.deadline:
            srv.handle_request()


if __name__=='__main__':
    main()
