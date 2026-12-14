"""Offline regression fixtures. Every test gets its own disposable migrated database."""
import base64
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
import tempfile
import unittest

from scripts.restore_workspace import canonical, sha256

ROOT = Path(__file__).resolve().parents[1]
NOW = '2026-12-13T00:00:00Z'


class RestoreTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory(dir='/tmp', prefix='briefready-audit-local-d1-')
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        db = self.root / 'v3/d1/miniflare-D1DatabaseObject/fixture.sqlite'
        db.parent.mkdir(parents=True)
        self.conn = sqlite3.connect(db)
        self.addCleanup(self.conn.close)
        self.conn.execute('CREATE TABLE d1_migrations(name TEXT)')
        for migration in sorted((ROOT / 'migrations').glob('*.sql')):
            self.conn.executescript(migration.read_text())
            self.conn.execute('INSERT INTO d1_migrations VALUES (?)', (migration.name,))
        self.conn.execute("INSERT INTO users(id,handle,password_hash,created) VALUES('dest','owner','unused',?)", (NOW,))
        self.conn.execute("INSERT INTO organizations(id,name,kind,created) VALUES('existing','Existing','team',?)", (NOW,))
        self.conn.commit()
        self.rows = {
            'organizations': [dict(id='old', name='Original', kind='team', created=NOW, archived_at=None)],
            'organization_members': [dict(organization_id='old', user_id='historical', role='Owner', created=NOW)],
            'projects': [dict(token='sample', organization_id='old', name='Project', type='website',
                              source='request', ai=0, draft='{}', revision=1, updated=NOW, evidence_generation=0)],
            'analysis_runs': [dict(id='run', project='sample', revision=1, engine_version='1', prompt_version=None,
                                   status='succeeded', mode='local', stats='{}', error=None, started=NOW, finished=NOW)]
        }

    def archive(self, missing=False, oversized=False):
        pages, entries = [], []
        for table, rows in self.rows.items():
            for i in range(0,len(rows),40):
                page=rows[i:i+40]
                data = ''.join(canonical(dict(table=table, row=row)) + '\n' for row in page).encode()
                descriptor = dict(path=f'{table}/{len(entries)+1:06}.jsonl', bytes=len(data), count=len(page), sha256=sha256(data))
                entries.append(descriptor)
                pages.append(dict(type='entry', **descriptor, data=base64.urlsafe_b64encode(data).decode().rstrip('=')))
        manifest = dict(format='briefready.workspace.v1', schemaVersion=getattr(self,'schema',16), organizationId='old',
                        createdAt=NOW, generation=1, entries=entries, entryCount=sum(e['count'] for e in entries),
                        totalBytes=8388609 if oversized else sum(e['bytes'] for e in entries),
                        tableCounts={k:len(v) for k,v in self.rows.items()})
        if manifest['schemaVersion']==18:manifest['deliveryHistory']='disconnected-mappings'
        if manifest['schemaVersion']==17:manifest['deliveryHistory']='audit-only'
        manifest['manifestSha256'] = sha256(canonical(manifest).encode())
        lines = [dict(type='manifest', manifest=manifest), *(pages[:-1] if missing else pages)]
        (self.root / 'archive').write_text(''.join(canonical(line)+'\n' for line in lines))

    def restore(self, error=None, mapping=None, new_ids=False):
        (self.root / 'map').write_text(json.dumps(mapping or {}))
        self.conn.commit()
        before = list(self.conn.iterdump())
        result = subprocess.run([sys.executable, '-B', ROOT/'scripts/restore_workspace.py',
            *(['--new-ids'] if new_ids else []), '--archive', self.root/'archive', '--persist-to', self.root, '--owner-handle', 'owner',
            '--identity-map', self.root/'map', '--confirm', 'CREATE-NEW-WORKSPACE'], capture_output=True, text=True)
        if error:
            self.assertEqual(result.returncode, 2, result.stdout)
            self.assertIn(error, result.stderr)
            self.assertEqual(before, list(self.conn.iterdump()))
        else:
            self.assertEqual(result.returncode, 0, result.stderr)
            return json.loads(result.stdout)['organization_id']

    def delivery_records(self):
        self.schema=18
        self.rows['entities']=[dict(project='sample',kind='rows',id=x,body=json.dumps({'id':x})) for x in ('one','two')]
        self.rows['delivery_restore_intents']=[dict(id=x,organization_id='old',project='sample',provider='github',
            external_site='github.com',destination_id='52',requirement_id=x,approved_hash='e'*64,
            operation_id=op*32,external_id='45' if i==0 else None,external_key='3' if i==0 else None,
            external_status='open' if i==0 else None,verified=99 if i==0 else None,provenance='sample',
            state='unverified' if i==0 else 'uncertain') for i,(x,op) in enumerate([('one','a'),('two','b')])]

    def test_disconnected_mappings(self):
        self.delivery_records()
        self.archive()
        org=self.restore(new_ids=True)
        self.activate(org)
        rows=self.conn.execute('SELECT r.operation_id,r.state,r.project FROM delivery_restore_intents r JOIN entities e ON e.project=r.project AND e.id=r.requirement_id ORDER BY r.operation_id').fetchall()
        self.assertEqual([(op,state) for op,state,_ in rows],[('a'*32,'unverified'),('b'*32,'uncertain')])
        self.assertNotEqual(rows[0][2],'sample')
        for name in ('credentials','connections','jobs','grants','hooks','receipts'):
            self.assertEqual(self.conn.execute('SELECT count(*) FROM delivery_'+name).fetchone()[0],0)
        self.assertEqual(self.conn.execute('PRAGMA foreign_key_check').fetchall(),[])

    def test_invalid_delivery_mapping(self):
        for field,value,error in [('requirement_id','foreign','Foreign delivery'),('project','foreign','Foreign project'),
             ('operation_id','oops','Invalid delivery identity'),('external_id','http://bad','Invalid external'),
             ('state','verified','Invalid delivery state'),('external_site','foreign','Invalid delivery provider')]:
            self.delivery_records()
            self.rows['delivery_restore_intents'][0][field]=value
            self.archive()
            self.restore(error)

    def test_delivery_staging_seal(self):
        self.delivery_records()
        self.archive()
        org=self.restore(new_ids=True)
        self.conn.execute("UPDATE delivery_restore_intents SET external_id='78' WHERE external_id='45'")
        self.conn.execute("UPDATE organizations SET generation=generation-1 WHERE id=?",(org,))
        self.activate(org,'changed')

    def test_inert_delivery_history(self):
        self.schema=17
        self.rows['audit_events']=[dict(id='event',organization_id='old',project='sample',actor=None,
            action='integration.linked',resource_type='integration',resource_id='historical-link',
            outcome='success',request_id='request',detail='{"external":"123","provider":"jira"}',at=NOW)]
        self.archive()
        self.restore(new_ids=True)
        detail=json.loads(self.conn.execute("SELECT detail FROM audit_events WHERE action='imported.integration.linked'").fetchone()[0])
        self.assertEqual(detail['connection_state'],'disconnected')
        self.assertEqual(detail['external'],'123')
        for name in ('connections','credentials','oauth','jobs','receipts','links'):
            self.assertEqual(self.conn.execute('SELECT count(*) FROM delivery_'+name).fetchone()[0],0)

    def test_terminal_state_and_collision(self):
        self.archive()
        org = self.restore()
        self.assertEqual(self.conn.execute('SELECT status,error FROM analysis_runs').fetchone(), ('succeeded', None))
        self.assertEqual(self.conn.execute('SELECT organization_id,user_id FROM organization_members').fetchall(), [(org,'dest')])
        self.restore('project ID already exists')

    def test_rollback_when_final_audit_fails(self):
        self.conn.execute("""CREATE TRIGGER fail_stage BEFORE INSERT ON audit_events
          WHEN NEW.action='restore.staged' BEGIN SELECT RAISE(ABORT,'injected stage failure'); END""")
        self.archive()
        self.restore('injected stage failure')

    def test_ignored_insert_is_detected_before_commit(self):
        self.conn.execute("""CREATE TRIGGER omit_analysis BEFORE INSERT ON analysis_runs
          BEGIN SELECT RAISE(IGNORE); END""")
        self.archive()
        self.restore('Staged row count mismatch in analysis_runs')

    def test_changed_staging_generation_blocks_activation(self):
        self.archive()
        org = self.restore()
        self.conn.execute("UPDATE projects SET revision=revision+1 WHERE organization_id=?", (org,))
        self.conn.commit()
        before = list(self.conn.iterdump())
        result = subprocess.run([sys.executable, '-B', ROOT/'scripts/activate_workspace_restore.py',
            '--persist-to', self.root, '--owner-handle', 'owner', '--organization-id', org,
            '--confirm', 'ACTIVATE-RESTORE'], capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn('not a staged restore', result.stderr)
        self.assertEqual(before, list(self.conn.iterdump()))

    def test_missing_and_oversized(self):
        self.archive(missing=True)
        self.restore('missing or extra')
        self.archive(oversized=True)
        self.restore('8 MiB')
        self.rows['projects'][0]['source'] = 'x' * 98304
        self.archive()
        self.restore('page exceeds limits')

    def test_rehashed_foreign_project(self):
        self.rows['analysis_runs'][0]['project'] = 'foreign'
        self.archive()
        self.restore('Foreign project link')

    def test_rehashed_duplicate_key(self):
        self.rows['projects'] *= 2
        self.archive()
        self.restore('duplicate primary keys')

    def test_rehashed_extra_field(self):
        self.rows['projects'][0]['other'] = 'unexpected'
        self.archive()
        self.restore('Unexpected or missing columns')

    def test_nested_reference_cannot_cross_projects(self):
        self.rows['entities'] = [dict(project='sample',kind='rows',id='item',
                                     body=canonical({'links':[{'project':'somewhere-else'}]}))]
        self.archive()
        self.restore('foreign nested reference')

    def test_rekeyed_history_and_reviews(self):
        self.rows['entities'] = [dict(project='sample',kind='rows',id='item',
            body=canonical({'project':'sample','answer':'sample','refs':[{'source':'original','quote':'sample'}]}))]
        self.rows['semantic_runs'] = [dict(run_id='run',project='sample',revision=1,basis_hash='original',
            statements=canonical([dict(id=k,project='sample',text=k) for k in ['left','right']]),
            stage='complete',embedding_cursor=2,candidate_cursor=1,candidate_count=1,classified_count=1,
            omitted_count=0,warnings='[]',error=None,created=NOW,updated=NOW,embedding_model='fixture',
            preprocessing='fixture',classifier_model='fixture',prompt_version='fixture',candidate_queue='[]',
            evidence_generation=0)]
        self.rows['semantic_pairs'] = [dict(run_id='run',project='sample',pair_id='pair',left_id='left',
            right_id='right',reasons='[]',similarity=0.8,relation='related_distinct',confidence=None,
            explanation='fixture',method='semantic',model='fixture',prompt_version='fixture',
            status='accepted',review_note='review',created=NOW,updated=NOW)]
        self.rows['semantic_pair_reviews'] = [dict(id='review',project='sample',run_id='run',pair_id='pair',
            actor='historical',action='accept',note='review',at=NOW)]
        self.archive()
        self.restore(new_ids=True)
        project,body=self.conn.execute('SELECT project,body FROM entities').fetchone()
        self.assertNotEqual(project,'sample')
        self.assertEqual(json.loads(body)['project'],project)
        self.assertEqual(json.loads(body)['answer'],'sample')
        run,pair,actor=self.conn.execute("""SELECT r.run_id,r.pair_id,r.actor FROM semantic_pair_reviews r
            JOIN semantic_pairs p USING(project,run_id,pair_id) JOIN semantic_runs USING(project,run_id)""").fetchone()
        self.assertNotEqual(run,'run')
        self.assertNotEqual(pair,'pair')
        self.assertIsNone(actor)

    def activate(self,org,error=None):
        self.conn.commit()
        before=list(self.conn.iterdump())
        result=subprocess.run([sys.executable,'-B',ROOT/'scripts/activate_workspace_restore.py',
            '--persist-to',self.root,'--owner-handle','owner','--organization-id',org,
            '--confirm','ACTIVATE-RESTORE'],capture_output=True,text=True)
        if error:
            self.assertEqual(result.returncode,2)
            self.assertIn(error,result.stderr)
            self.assertEqual(before,list(self.conn.iterdump()))
        else:
            self.assertEqual(result.returncode,0,result.stderr)
            self.assertEqual(json.loads(result.stdout)['state'],'active')

    def test_content_change_without_generation_change(self):
        self.archive()
        org=self.restore()
        generation=self.conn.execute('SELECT generation FROM organizations WHERE id=?',(org,)).fetchone()[0]
        self.conn.execute("UPDATE projects SET source='changed' WHERE organization_id=?",(org,))
        self.conn.execute('UPDATE organizations SET generation=? WHERE id=?',(generation,org))
        self.activate(org,'Staged contents changed')

    def test_activation_audit_must_be_persisted(self):
        self.archive()
        org=self.restore()
        self.conn.execute("""CREATE TRIGGER ignore_activation BEFORE INSERT ON audit_events
          WHEN NEW.action='restore.activated' BEGIN SELECT RAISE(IGNORE); END""")
        self.activate(org,'Activation audit write failed')

    def test_hostile_envelopes(self):
        for mode,expected in [('schema','Unsupported archive'),('path','entry path'),
                              ('base64','valid base64'),('count','Invalid manifest integers'),
                              ('unknown','Unsupported manifest fields'),('checksum','checksum')]:
            with self.subTest(mode=mode):
                self.archive()
                lines=[json.loads(line) for line in (self.root/'archive').read_text().splitlines()]
                manifest=lines[0]['manifest']
                manifest.pop('manifestSha256')
                if mode=='schema':manifest['schemaVersion']=17
                if mode=='path':manifest['entries'][0]['path']='../file.jsonl'
                if mode=='base64':lines[1]['data']='*'
                if mode=='count':manifest['entryCount']=True
                if mode=='unknown':manifest['extra']=True
                if mode=='checksum':lines[1]['sha256']='0'*64
                manifest['manifestSha256']=sha256(canonical(manifest).encode())
                (self.root/'archive').write_text(''.join(canonical(line)+'\n' for line in lines))
                self.restore(expected)

    def test_partial_middle_batch_failure(self):
        self.rows['entities']=[dict(project='sample',kind='rows',id=str(i),body='{}') for i in range(240)]
        self.conn.execute("""CREATE TRIGGER stop_middle BEFORE INSERT ON entities
            WHEN NEW.id='151' BEGIN SELECT RAISE(ABORT,'middle batch aborted'); END""")
        self.archive()
        self.restore('middle batch aborted')

    def test_work_reference_remap_in_current_and_historical_bodies(self):
        original=dict(target='note',title='note',basis=dict(reviewed_inputs=[['note',1]]),
                      linked_inputs=[dict(id='note',version=1)])
        self.rows['work_items']=[
            dict(id=key,project='sample',kind=kind,version=1,status='draft',body=canonical(body),actor=None,at=NOW)
            for key,kind,body in [('note','Decision',{}),('doc','Artifact',original)]]
        self.rows['work_versions']=[dict(item='doc',version=1,body=canonical(original),
            status='draft',actor=None,at=NOW,project='sample')]
        self.archive()
        self.restore(new_ids=True)
        note=self.conn.execute("SELECT id FROM work_items WHERE kind='Decision'").fetchone()[0]
        self.assertNotEqual(note,'note')
        for row in self.conn.execute("SELECT body FROM work_items WHERE kind='Artifact' UNION ALL SELECT body FROM work_versions"):
            body=json.loads(row[0])
            self.assertEqual(body['title'],'note')
            self.assertEqual(body['target'],note)
            self.assertEqual(body['linked_inputs'][0]['id'],note)
            self.assertEqual(body['basis']['reviewed_inputs'],[[note,1]])

    def test_project_limit(self):
        self.rows['projects'] += [dict(self.rows['projects'][0],token='p'+str(i)) for i in range(100)]
        self.archive()
        self.restore('100-project limit')

    def test_large_workspace(self):
        import time
        projects=self.rows['projects']
        projects.extend(dict(projects[0],token='p'+str(i)) for i in range(99))
        self.rows['entities']=[dict(project=p['token'],kind='rows',id=str(i),
            body=canonical(dict(answer='文'*220,lifecycle='Confirmed'))) for p in projects for i in range(95)]
        self.archive()
        archive=self.root/'archive'
        with archive.open() as f: manifest=json.loads(f.readline())['manifest']
        start=time.perf_counter()
        org=self.restore(new_ids=True)
        self.activate(org)
        duration=time.perf_counter()-start
        self.assertEqual(self.conn.execute("SELECT count(*) FROM projects WHERE organization_id=?",(org,)).fetchone()[0],100)
        self.assertEqual(self.conn.execute("SELECT count(*) FROM entities WHERE json_extract(body,'$.answer')=?",('文'*220,)).fetchone()[0],9500)
        self.assertEqual(self.conn.execute('PRAGMA foreign_key_check').fetchall(),[])
        print('Recovery sample',manifest['entryCount'],manifest['totalBytes'],archive.stat().st_size,
              round(duration,3),'seconds',self.conn.execute('PRAGMA page_count').fetchone()[0]*self.conn.execute('PRAGMA page_size').fetchone()[0],'DB bytes')

    def test_unknown_identity(self):
        self.archive()
        self.restore('unknown historical users', {'unknown':'owner'})
