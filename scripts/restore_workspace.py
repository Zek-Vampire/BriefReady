#!/usr/bin/env python3
"""Restore a verified BriefReady JSONL archive into a NEW local Wrangler D1 workspace.

This offline operator tool deliberately accepts only a disposable /tmp D1
persist directory and never contacts Cloudflare. Stop Wrangler before running.
"""

import argparse
import base64
import hashlib
import json
import re
import sqlite3
import sys
import uuid
from pathlib import Path

MAX_ARCHIVE_FILE = 16 * 1024 * 1024
MAX_ARCHIVE_BYTES = 8 * 1024 * 1024
MAX_ROWS = 20_000
MAX_PROJECTS = 100

TABLES = {
    'organizations': ('id','name','kind','created','archived_at'),
    'organization_members': ('organization_id','user_id','role','created'),
    'workspace_restore_identity_intents': ('id','organization_id','project','source_user_id','source_kind','role','created'),
    'projects': ('token','name','type','source','ai','draft','revision','updated','organization_id','evidence_generation'),
    'members': ('project','user_id','role'),
    'entities': ('project','kind','id','body'),
    'events': ('id','project','label','at','before','after'),
    'snapshots': ('id','project','label','at','body'),
    'sources': ('id','project','label','removed','current_version_id','created','updated'),
    'source_versions': ('id','source','project','version','filename','ext','mime','size','sha256','stored_key','status','extraction_version','error_code','error_message','uploaded'),
    'source_extractions': ('id','version','extractor','extractor_version','status','text','char_count','meta','warnings','created'),
    'source_segments': ('id','extraction','ordinal','kind','text','start','end','locator'),
    'source_events': ('id','project','source','version','label','detail','at'),
    'document_store': ('key','project','sha256','size','chunk_count','chunk_size','uploaded'),
    'document_chunks': ('key','chunk_index','data'),
    'work_items': ('id','project','kind','version','status','body','actor','at'),
    'work_versions': ('item','version','body','status','actor','at'),
    'activity': ('id','project','actor','action','target','at'),
    'notices': ('id','project','recipient','message','target','is_read','at'),
    'project_repairs': ('project','repair_key','version','body','actor','at'),
    'analysis_runs': ('id','project','revision','engine_version','prompt_version','status','mode','stats','error','started','finished'),
    'findings': ('id','project','run_id','kind','fingerprint','severity','score','status','requirement','data','evidence','created','updated'),
    'semantic_runs': ('run_id','project','revision','basis_hash','statements','stage','embedding_cursor','candidate_cursor','candidate_count','classified_count','omitted_count','warnings','error','created','updated','embedding_model','preprocessing','classifier_model','prompt_version','candidate_queue','evidence_generation'),
    'semantic_pairs': ('run_id','project','pair_id','left_id','right_id','reasons','similarity','relation','confidence','explanation','method','model','prompt_version','status','review_note','created','updated'),
    'semantic_pair_reviews': ('id','project','run_id','pair_id','actor','action','note','at'),
    'delivery_restore_intents': ('id', 'organization_id', 'project', 'provider', 'external_site', 'destination_id', 'requirement_id', 'approved_hash', 'operation_id', 'external_id', 'external_key', 'external_status', 'verified', 'provenance', 'state'),
    'audit_events': ('id','organization_id','project','actor','action','resource_type','resource_id','outcome','request_id','detail','at'),
}

PRIMARY_KEYS = {
    'organizations': ('id',), 'organization_members': ('organization_id','user_id'),
    'workspace_restore_identity_intents': ('id',), 'projects': ('token',), 'members': ('project','user_id'),
    'entities': ('project','kind','id'), 'events': ('id',), 'snapshots': ('id',), 'sources': ('id',),
    'source_versions': ('id',), 'source_extractions': ('id',), 'source_segments': ('id',),
    'source_events': ('id',), 'document_store': ('key',), 'document_chunks': ('key','chunk_index','offset'),
    'work_items': ('id',), 'work_versions': ('item','version'), 'activity': ('id',), 'notices': ('id',),
    'project_repairs': ('project','repair_key','version'), 'analysis_runs': ('id',), 'findings': ('id',),
    'semantic_runs': ('run_id',), 'semantic_pairs': ('run_id','pair_id'),
    'semantic_pair_reviews': ('id',), 'delivery_restore_intents': ('id',), 'audit_events': ('id',),
}

INSERT_ORDER = [
    'projects','members','entities','events','snapshots','sources','source_versions','source_extractions','source_segments','source_events',
    'document_store','document_chunks','work_items','work_versions','activity','notices','project_repairs','analysis_runs','findings',
    'semantic_runs','semantic_pairs','semantic_pair_reviews','delivery_restore_intents','audit_events',
]

IDENTITY_KEYS = {'user_id','actor_id','owner_id','assignee_id','reviewer_id','created_by','invited_user_id','member_id','owner_user_id','created_by_user_id','replacement_owner'}

def canonical(value):
    return json.dumps(value, ensure_ascii=False, sort_keys=True, separators=(',',':'), allow_nan=False)

def sha256(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()

def safe_label(user_id: str) -> str:
    return f"Historical user {user_id[:10]}"

def identity_walk(value, key, source_ids, mapping):
    if isinstance(value, dict):
        return {k:identity_walk(v,k,source_ids,mapping) for k,v in value.items()}
    if isinstance(value, list):
        return [identity_walk(v,key,source_ids,mapping) for v in value]
    if isinstance(value, str) and value in source_ids:
        if key in IDENTITY_KEYS:
            return mapping.get(value)
        raise ValueError(f"Unclassified nested identity reference at key {key!r}; refusing an unsafe restore")
    return value

def unique_fields(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('Duplicate JSON field.')
        result[key] = value
    return result

ARCHIVE_COLUMNS = {table: set(columns) for table, columns in TABLES.items()}
for table in ('source_extractions', 'source_segments', 'work_versions'):
    ARCHIVE_COLUMNS[table].add('project')
ARCHIVE_COLUMNS['document_chunks'] = {
    'key','chunk_index','project','offset','total_chars','data_fragment','final_fragment'
}

def load_archive(path: Path):
    if not path.is_file() or path.stat().st_size > MAX_ARCHIVE_FILE:
        raise ValueError('Archive is missing or exceeds the 16 MiB input limit.')
    with path.open('rb') as archive:
        raw=archive.read(MAX_ARCHIVE_FILE+1)
    if len(raw)>MAX_ARCHIVE_FILE or raw.count(b'\n')>MAX_ROWS+1:
        raise ValueError('Archive exceeds input limits.')
    raw_lines=raw.splitlines()
    if not raw_lines or not raw_lines[0]:
        raise ValueError('Archive is empty.')
    try:
        envelope=json.loads(raw_lines[0].decode('utf-8'),object_pairs_hook=unique_fields)
    except Exception as exc:
        raise ValueError('Archive manifest is not valid UTF-8 JSON.') from exc
    if not isinstance(envelope,dict) or set(envelope)!={'type','manifest'} or envelope.get('type')!='manifest' or not isinstance(envelope.get('manifest'),dict):
        raise ValueError('The first JSONL record must be the manifest.')
    manifest=envelope['manifest']
    required={'format','schemaVersion','organizationId','generation','createdAt','entries','totalBytes','entryCount','tableCounts','manifestSha256'}
    if manifest.get('schemaVersion')==18:
        if manifest.get('deliveryHistory')!='disconnected-mappings':raise ValueError('Unsupported archive delivery history.')
        required.add('deliveryHistory')
    if manifest.get('schemaVersion')==17:
        if manifest.get('deliveryHistory')!='audit-only':raise ValueError('Unsupported archive delivery history.')
        required.add('deliveryHistory')
    if not required<=set(manifest) or set(manifest)-required-{'auditCutoff','exclusions'}:
        raise ValueError('Unsupported manifest fields.')
    if any(type(manifest[k]) is not int or manifest[k]<0 for k in ('schemaVersion','generation','entryCount','totalBytes')):
        raise ValueError('Invalid manifest integers.')
    if not isinstance(manifest['createdAt'],str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z',manifest['createdAt']):
        raise ValueError('Invalid snapshot timestamp.')
    digest=manifest.pop('manifestSha256',None)
    if manifest.get('format')!='briefready.workspace.v1' or manifest.get('schemaVersion') not in (16,17,18):
        raise ValueError('Unsupported archive format or schema version.')
    if not isinstance(digest,str) or sha256(canonical(manifest).encode('utf-8'))!=digest:
        raise ValueError('Manifest checksum verification failed.')
    manifest['manifestSha256']=digest
    descriptors=manifest.get('entries')
    if not isinstance(descriptors,list) or len(descriptors)>MAX_ROWS:
        raise ValueError('Manifest entry list is missing or too large.')
    if int(manifest.get('totalBytes',MAX_ARCHIVE_BYTES+1))>MAX_ARCHIVE_BYTES:
        raise ValueError('Workspace exceeds the 8 MiB decoded archive limit.')
    if not isinstance(manifest.get('organizationId'),str) or not re.fullmatch(r'[A-Za-z0-9:_-]{1,128}',manifest['organizationId']):
        raise ValueError('Manifest workspace identity is invalid.')
    if len(raw_lines)-1!=len(descriptors):
        raise ValueError('Archive has a missing or extra entry record.')
    expected={}
    for descriptor in descriptors:
        if not isinstance(descriptor,dict) or set(descriptor)!={'path','count','sha256','bytes'} or any(type(descriptor[k]) is not int for k in ('bytes','count')):raise ValueError('Malformed entry descriptor.')
        path_value=descriptor.get('path')
        if not isinstance(path_value,str) or not re.fullmatch(r'[a-z_]+/\d{6}\.jsonl',path_value) or path_value in expected:
            raise ValueError('Archive entry path is invalid or duplicated.')
        expected[path_value]=descriptor
    grouped={name:[] for name in TABLES}
    seen_paths=set();total=0;fragment_total=0
    for line in raw_lines[1:]:
        try: entry=json.loads(line.decode('utf-8'),object_pairs_hook=unique_fields)
        except Exception as exc:raise ValueError('Archive entry envelope is invalid UTF-8 JSON.') from exc
        if not isinstance(entry,dict) or set(entry)!={'type','path','bytes','sha256','count','data'} or any(type(entry[k]) is not int for k in ('count','bytes')) or entry.get('type')!='entry' or entry.get('path') not in expected:raise ValueError('Archive contains an unexpected entry path.')
        if entry['path'] in seen_paths:raise ValueError('Archive contains a duplicate entry path.')
        seen_paths.add(entry['path'])
        descriptor=expected[entry['path']]
        if not 0 < descriptor['bytes'] <= 96*1024 or not 0 < descriptor['count'] <= 40 or len(entry['data'])>128*1024:
            raise ValueError('Archive page exceeds limits.')
        try:
            encoded=entry.get('data','')
            if not isinstance(encoded,str) or not re.fullmatch(r'[A-Za-z0-9_-]*',encoded):raise ValueError('invalid base64url alphabet')
            data=base64.b64decode(encoded.replace('-','+').replace('_','/')+'='*((-len(encoded))%4),validate=True)
            if base64.urlsafe_b64encode(data).decode('ascii').rstrip('=')!=encoded:raise ValueError('non-canonical base64url')
        except Exception as exc:raise ValueError('Archive entry is not valid base64.') from exc
        if len(data)!=descriptor.get('bytes') or len(data)!=entry.get('bytes') or sha256(data)!=descriptor.get('sha256') or entry.get('sha256')!=descriptor.get('sha256'):
            raise ValueError('Archive entry byte count or checksum does not match.')
        if entry.get('count')!=descriptor.get('count'):
            raise ValueError('Archive entry record count does not match the manifest.')
        total+=len(data)
        if total>MAX_ARCHIVE_BYTES:raise ValueError('Workspace exceeds the 8 MiB decoded archive limit.')
        try: text=data.decode('utf-8','strict')
        except UnicodeDecodeError as exc:raise ValueError('Archive entries must be UTF-8.') from exc
        lines=text.removesuffix('\n').split('\n')
        if len(lines)!=entry['count'] or (text and not text.endswith('\n')):raise ValueError('Archive entry lines are not canonical JSONL.')
        for record_line in lines:
            try: record=json.loads(record_line)
            except Exception as exc:raise ValueError('Archive contains malformed record JSON.') from exc
            if canonical(record)!=record_line or set(record)!={'table','row'}:raise ValueError('Archive row is not canonical or has an unknown shape.')
            table=record['table'];row=record['row']
            if table not in TABLES or not isinstance(row,dict):raise ValueError('Archive contains an unsupported table or row.')
            if entry['path'].split('/',1)[0]!=table:raise ValueError('Entry path does not match its record table.')
            if set(row) != ARCHIVE_COLUMNS[table]:
                raise ValueError(f'Unexpected or missing columns in {table}.')
            if any(type(row[k]) not in (str, int) or row[k] == '' for k in PRIMARY_KEYS[table]):
                raise ValueError(f'Invalid primary key in {table}.')
            grouped[table].append(row);fragment_total+=1
        if fragment_total>MAX_ROWS:raise ValueError('Archive exceeds record limit.')
    if total!=manifest.get('totalBytes'):raise ValueError('Decoded entry totals do not match the manifest.')
    if fragment_total!=manifest.get('entryCount'):raise ValueError('Manifest record count does not match archive entries.')
    table_counts=manifest.get('tableCounts',{})
    if not isinstance(table_counts,dict) or set(table_counts)-set(TABLES):
        raise ValueError('Unknown manifest table.')
    for name,rows in grouped.items():
        if type(table_counts.get(name,0)) is not int or table_counts.get(name,0)!=len(rows):raise ValueError(f"Manifest table count mismatch for {name}.")
        keys=[tuple(row.get(column) for column in PRIMARY_KEYS[name]) for row in rows]
        if len(keys)!=len(set(keys)):raise ValueError(f"Archive contains duplicate primary keys in {name}.")
    if manifest['schemaVersion']<18 and grouped['delivery_restore_intents']:
        raise ValueError('Delivery mappings require schema 18.')
    return manifest,grouped

def normalize_document_chunks(rows):
    grouped={}
    for row in rows:
        required=ARCHIVE_COLUMNS['document_chunks']
        if set(row)!=required:raise ValueError('Malformed document chunk fragment.')
        if type(row['final_fragment']) is not bool or any(type(row[k]) is not int for k in ('chunk_index','offset','total_chars')):
            raise ValueError('Invalid document fragment metadata.')
        key=(row['key'],row['chunk_index'])
        grouped.setdefault(key,[]).append(row)
    result=[]
    for (key,index),fragments in sorted(grouped.items()):
        fragments.sort(key=lambda part:int(part['offset']))
        expected=1;parts=[];finished=False
        for fragment in fragments:
            if int(fragment['offset'])!=expected or fragment['total_chars']!=fragments[0]['total_chars'] or fragment['total_chars']<=0 or finished:
                raise ValueError('Document chunk fragments overlap, omit bytes, or continue after their final piece.')
            piece=fragment['data_fragment']
            if not isinstance(piece,str) or not piece or len(piece)>32768:raise ValueError('Document chunk fragment exceeds its bound.')
            parts.append(piece);expected+=len(piece);finished=bool(fragment['final_fragment'])
        encoded=''.join(parts)
        if not finished or expected-1!=int(fragments[0]['total_chars']):raise ValueError('Document chunk is incomplete.')
        try: base64.b64decode(encoded,validate=True)
        except Exception as exc:raise ValueError('Reassembled document chunk is not valid base64.') from exc
        result.append({'key':key,'chunk_index':index,'data':encoded})
    return result

def validate_relations(rows, old_org):
    orgs=rows['organizations']
    if len(orgs)!=1 or orgs[0]['id']!=old_org:raise ValueError('Archive must contain exactly its declared workspace.')
    projects=rows['projects'];project_ids={row['token'] for row in projects}
    if len(projects)>MAX_PROJECTS:raise ValueError('Workspace is above the 100-project limit.')
    if any(row['organization_id']!=old_org for row in projects):raise ValueError('Project crosses the archived workspace boundary.')
    def scoped(table):
        for row in rows[table]:
            if row.get('project') not in project_ids:raise ValueError(f"Foreign project link in {table}.")
    for table in ('members','entities','events','snapshots','sources','source_versions','source_extractions','source_segments','source_events','document_store','document_chunks','work_items','work_versions','activity','notices','project_repairs','analysis_runs','findings','semantic_runs','semantic_pairs','semantic_pair_reviews'):
        scoped(table)
    if any(row['organization_id']!=old_org for row in rows['organization_members']):raise ValueError('Foreign organization membership reference.')
    if any(row['organization_id']!=old_org or (row['project'] is not None and row['project'] not in project_ids) for row in rows['workspace_restore_identity_intents']):raise ValueError('Foreign membership-intent reference.')
    scoped('delivery_restore_intents')
    requirements={(r['project'],r['id']) for r in rows['entities'] if r['kind']=='rows'}
    reserved, operations, external = set(), set(), set()
    for m in rows['delivery_restore_intents']:
        target=(m['provider'],m['external_site'],m['destination_id'])
        def valid(field, pattern):
            return isinstance(m[field],str) and re.fullmatch(pattern,m[field])
        if m['organization_id']!=old_org or (m['project'],m['requirement_id']) not in requirements:
            raise ValueError('Foreign delivery requirement or workspace.')
        github=m['provider']=='github'
        if not (github and m['external_site']=='github.com' or m['provider']=='jira' and valid('external_site',r'[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}')):
            raise ValueError('Invalid delivery provider or site.')
        if not (valid('destination_id',r'[1-9][0-9]{0,18}') and valid('operation_id',r'[a-f0-9]{32}') and valid('approved_hash',r'[a-f0-9]{64}') and valid('provenance',r'[A-Za-z0-9_-]{1,128}')):
            raise ValueError('Invalid delivery identity.')
        if m['state'] not in ('unverified','uncertain','blocked') or m['external_status'] not in (None,'open','in_progress','done','unknown','deleted'):
            raise ValueError('Invalid delivery state.')
        if m['verified'] is not None and (type(m['verified']) is not int or m['verified']<0):
            raise ValueError('Invalid delivery timestamp.')
        if m['external_id'] is not None or m['external_key'] is not None or m['state']=='unverified':
            if not valid('external_id',r'[1-9][0-9]{0,18}') or not valid('external_key',r'[1-9][0-9]{0,18}' if github else r'[A-Z][A-Z0-9_]{0,64}-[0-9]{1,19}'):
                raise ValueError('Invalid external identity.')
            if (target,m['external_id']) in external:raise ValueError('Duplicate external issue.')
            external.add((target,m['external_id']))
        reservation=(m['project'],target,m['requirement_id'])
        if reservation in reserved or m['operation_id'] in operations:raise ValueError('Duplicate delivery intent.')
        reserved.add(reservation)
        operations.add(m['operation_id'])
    def check_parent(child, field, parent, primary='id', optional=False):
        allowed={(row['project'],row[primary]) for row in rows[parent]}
        for row in rows[child]:
            if optional and row[field] is None:
                continue
            if (row['project'],row[field]) not in allowed:
                raise ValueError(f'Missing or foreign parent in {child}.{field}.')
    check_parent('source_versions','source','sources')
    check_parent('source_extractions','version','source_versions')
    check_parent('source_segments','extraction','source_extractions')
    check_parent('document_chunks','key','document_store','key')
    check_parent('source_versions','stored_key','document_store','key',True)
    check_parent('work_versions','item','work_items')
    check_parent('findings','run_id','analysis_runs')
    check_parent('semantic_runs','run_id','analysis_runs')
    check_parent('semantic_pairs','run_id','semantic_runs','run_id')
    objects={(d['project'],d['key']):(d['size'],d['sha256']) for d in rows['document_store']}
    for v in rows['source_versions']:
        if v['stored_key'] is not None and objects[v['project'],v['stored_key']]!=(v['size'],v['sha256']):
            raise ValueError('Source version and stored document disagree.')
    versions={(v['project'],v['source'],v['id']) for v in rows['source_versions']}
    check_parent('source_events','source','sources')
    for event in rows['source_events']:
        if event['version'] is not None and (event['project'],event['source'],event['version']) not in versions:
            raise ValueError('Source event version is missing or foreign.')
    for row in rows['sources']:
        if row['current_version_id'] and (row['project'],row['id'],row['current_version_id']) not in versions:
            raise ValueError('Source current version is missing or foreign.')
    pairs={(p['project'],p['run_id'],p['pair_id']) for p in rows['semantic_pairs']}
    if any((r['project'],r['run_id'],r['pair_id']) not in pairs for r in rows['semantic_pair_reviews']):
        raise ValueError('Semantic review references a missing or foreign pair.')
    if any(row['project'] not in project_ids for row in rows['audit_events'] if row['project'] is not None):raise ValueError('Audit event references a foreign project.')
    if any(row['organization_id']!=old_org for row in rows['audit_events']):raise ValueError('Audit event references a foreign organization.')

def rewrite_links(rows, old_org, new_org, fresh):
    """Remap database keys and typed references only. Never rewrite prose."""
    registry = {
        'projects': ('token',''), 'sources': ('id','src_'), 'source_versions': ('id','ver_'),
        'source_extractions': ('id','ext_'), 'source_segments': ('id','seg_'),
        'work_items': ('id','work_'), 'analysis_runs': ('id',''), 'findings': ('id','finding_'),
        'semantic_pair_reviews': ('id','review_'),
    }
    maps = {}
    scopes = {}
    for table,(column,prefix) in registry.items():
        maps[table] = {}
        for row in rows[table]:
            key = row[column]
            scopes[table,key] = row.get('project',key)
            maps[table][key] = (prefix+uuid.uuid4().hex if fresh else key)
    maps['document_store'] = {}
    for doc in rows['document_store']:
        key = doc['key']
        project = doc['project']
        if not key.startswith(project+'/') or '..' in key:
            raise ValueError('Foreign document key.')
        scopes['document_store',key] = project
        maps['document_store'][key] = maps['projects'][project]+key[len(project):]
    pairs = {(p['run_id'],p['pair_id']):uuid.uuid4().hex if fresh else p['pair_id']
             for p in rows['semantic_pairs']}
    parents = {table:{r['id']:r[field] for r in rows[table]} for table,field in
               [('source_versions','source'),('source_extractions','version'),('source_segments','extraction')]}
    typed = {'source_id':'sources','version_id':'source_versions','source_version_id':'source_versions',
             'extraction_id':'source_extractions','segment_id':'source_segments','stored_key':'document_store',
             'item_id':'work_items','work_item_id':'work_items','artifact_id':'work_items','finding_id':'findings'}
    def link(table,key,project):
        if scopes.get((table,key)) != project or key not in maps[table]:
            raise ValueError(f'Missing or foreign nested reference to {table}.')
        return maps[table][key]

    def walk(value,project):
        if isinstance(value,list):
            return [walk(x,project) for x in value]
        if not isinstance(value,dict):
            return value
        refs = dict(typed)
        if 'quote' in value or 'extraction' in value or 'segment' in value:
            refs.update(source='sources',version='source_versions',extraction='source_extractions',segment='source_segments')
            for field,parent in [('version','source'),('extraction','version'),('segment','extraction')]:
                if value.get(field) and value.get(parent) and parents[refs[field]].get(value[field])!=value[parent]:
                    raise ValueError('Mismatched citation parent.')
        result = {}
        for field,child in value.items():
            if child is None or child=='':
                result[field]=child
            elif field=='reviewed_inputs' and isinstance(child,list):
                result[field]=[[link('work_items',key,project),version] for key,version in child]
            elif field=='linked_inputs' and isinstance(child,list):
                result[field]=[dict(walk(item,project),id=link('work_items',item['id'],project)) for item in child]
            elif field=='source_versions' and isinstance(child,list):
                result[field]=[]
                for basis in child:
                    if not isinstance(basis,list) or len(basis) not in (2,3):
                        raise ValueError('Invalid artifact evidence basis.')
                    if basis[1] and parents['source_versions'].get(basis[1])!=basis[0]:
                        raise ValueError('Mismatched artifact source version.')
                    if len(basis)==3 and basis[2] and parents['source_extractions'].get(basis[2])!=basis[1]:
                        raise ValueError('Mismatched artifact extraction.')
                    result[field].append([link(kind,key,project) if key is not None else None
                        for kind,key in zip(('sources','source_versions','source_extractions'),basis)])
            elif field in ('project','project_id','project_token','token'):
                result[field]=link('projects',child,project)
            elif field=='organization_id':
                if child!=old_org:
                    raise ValueError('Foreign nested organization.')
                result[field]=new_org
            elif field=='source' and isinstance(child,str) and (child=='original' or child.startswith(('requirement:','record:'))):
                result[field]=child
            elif field in refs and isinstance(child,str):
                result[field]=link(refs[field],child,project)
            elif field=='run_id' and project:
                result[field]=link('analysis_runs',child,project)
            elif field=='pair_id' and value.get('run_id'):
                result[field]=pairs[value['run_id'],child]
            else:
                result[field]=walk(child,project)
        return result

    bodies = {'entities':['body'],'snapshots':['body'],'work_items':['body'],'work_versions':['body'],
              'project_repairs':['body'],'findings':['data','evidence'],'semantic_runs':['statements','warnings'],
              'source_events':['detail'],'audit_events':['detail']}
    relations = {
        'sources':{'current_version_id':'source_versions'},
        'source_versions':{'source':'sources','stored_key':'document_store'},
        'source_extractions':{'version':'source_versions'},'source_segments':{'extraction':'source_extractions'},
        'source_events':{'source':'sources','version':'source_versions'},
        'document_chunks':{'key':'document_store'}, 'work_versions':{'item':'work_items'},
        'findings':{'run_id':'analysis_runs'},'semantic_runs':{'run_id':'analysis_runs'},
        'semantic_pairs':{'run_id':'analysis_runs'},'semantic_pair_reviews':{'run_id':'analysis_runs'},
    }
    kinds={w['id']:w['kind'] for w in rows['work_items']}
    for table,records in rows.items():
        for row in records:
            project=row.get('project')
            for field in bodies.get(table,[]):
                data=json.loads(row[field],object_pairs_hook=unique_fields)
                if table in ('work_items','work_versions'):
                    kind=kinds[row['id'] if table=='work_items' else row['item']]
                    if kind=='Source precedence':
                        data['order']=[link('sources',key,project) for key in data['order']]
                    if kind=='Comment' and data.get('parent'):
                        data['parent']=link('work_items',data['parent'],project)
                    for reference in ('target','estimate','supersedes'):
                        if isinstance(data.get(reference),str) and data[reference] in maps['work_items']:
                            data[reference]=link('work_items',data[reference],project)
                if table=='source_events' and data.get('extraction'):
                    data['extraction']=link('source_extractions',data['extraction'],project)
                else:
                    data=walk(data,project)
                row[field]=json.dumps(data,ensure_ascii=False,separators=(',',':'),allow_nan=False)
            if table in ('activity','notices') and row.get('target') in maps['work_items']:
                row['target']=link('work_items',row['target'],project)
            if table in ('semantic_pairs','semantic_pair_reviews'):
                row['pair_id']=pairs[row['run_id'],row['pair_id']]
            if table=='audit_events':
                if row['resource_type']=='comparison' and 'pair_id' in data:
                    row['resource_id']=data['pair_id']
                if row['resource_type']=='organization' and row['resource_id']==old_org:
                    row['resource_id']=new_org
                resource={'project':'projects','artifact':'work_items','work_item':'work_items','source':'sources',
                          'analysis':'analysis_runs','finding':'findings'}.get(row['resource_type'])
                if resource and row['resource_id'] in maps[resource]:
                    row['resource_id']=link(resource,row['resource_id'],project)
            for field,parent in relations.get(table,{}).items():
                if row[field] is not None:
                    row[field]=link(parent,row[field],project)
            if table in registry:
                column=registry[table][0]
                row[column]=maps[table][row[column]]
            if table=='document_store':
                row['key']=maps[table][row['key']]
            if project:
                row['project']=maps['projects'][project]


def find_d1(persist: Path) -> Path:
    resolved=persist.resolve()
    if not str(resolved).startswith('/tmp/briefready-audit-local-d1-'):
        raise ValueError('Refusing restore outside /tmp/briefready-audit-local-d1-* .')
    folder=resolved/'v3'/'d1'/'miniflare-D1DatabaseObject'
    files=[p for p in folder.glob('*.sqlite') if p.name!='metadata.sqlite']
    if len(files)!=1:raise ValueError('Expected exactly one local D1 database file; stop Wrangler and pass its dedicated persistence directory.')
    if files[0].resolve()!=files[0] or files[0].stat().st_nlink!=1:
        raise ValueError('Refusing linked database files.')
    return files[0]

def insert_rows(conn, table, rows):
    if not rows:return
    columns=TABLES[table]
    placeholders=','.join('?' for _ in columns)
    sql=f"INSERT INTO {table} ({','.join(columns)}) VALUES ({placeholders})"
    for start in range(0,len(rows),100):
        conn.executemany(sql,[tuple(row.get(column) for column in columns) for row in rows[start:start+100]])

def staged_digest(conn, org, expected=None):
    """Hash scoped destination rows in primary-key order inside the write lock."""
    joins = {
        'source_extractions': 'source_extractions t JOIN source_versions p ON p.id=t.version',
        'source_segments': 'source_segments t JOIN source_extractions e ON e.id=t.extraction JOIN source_versions p ON p.id=e.version',
        'work_versions': 'work_versions t JOIN work_items p ON p.id=t.item',
        'document_chunks': 'document_chunks t JOIN document_store p ON p.key=t.key',
    }
    digest = hashlib.sha256()
    for table in TABLES:
        if table == 'organizations':
            scope = 'organizations t WHERE t.id=?'
        elif 'organization_id' in TABLES[table]:
            scope = f'{table} t WHERE t.organization_id=?'
            if table == 'audit_events':
                scope += " AND t.action!='restore.staged'"
        else:
            source = joins.get(table, f'{table} t')
            alias = 'p' if table in joins else 't'
            scope = f'{source} JOIN projects scope ON scope.token={alias}.project WHERE scope.organization_id=?'
        keys = ','.join('t.'+key for key in PRIMARY_KEYS[table] if key != 'offset')
        count = 0
        for row in conn.execute(f'SELECT t.* FROM {scope} ORDER BY {keys}', (org,)):
            digest.update(canonical([table, dict(row)]).encode('utf-8'))
            digest.update(b'\n')
            count += 1
        if expected is not None and count != expected[table]:
            raise ValueError(f'Staged row count mismatch in {table}.')
    return digest.hexdigest()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive',required=True,type=Path)
    parser.add_argument('--persist-to',required=True,type=Path,help='A stopped, disposable /tmp/briefready-audit-local-d1-* Wrangler D1 persistence directory.')
    parser.add_argument('--owner-handle',required=True)
    parser.add_argument('--identity-map',required=True,type=Path,help='JSON object mapping historical user IDs to existing destination handles.')
    parser.add_argument('--workspace-name')
    parser.add_argument('--new-ids',action='store_true')
    parser.add_argument('--confirm',required=True,choices=['CREATE-NEW-WORKSPACE'])
    print(json.dumps(execute(parser.parse_args())))

def execute(args, authorize=None):
    manifest,rows=load_archive(args.archive)
    old_org=manifest['organizationId']
    validate_relations(rows,old_org)
    if not args.identity_map.is_file() or args.identity_map.stat().st_size>128*1024:raise ValueError('Identity map is missing or above the 128 KiB limit.')
    identity_handles=json.loads(args.identity_map.read_text(encoding='utf-8'),object_pairs_hook=unique_fields)
    if not isinstance(identity_handles,dict) or any(not isinstance(k,str) or not isinstance(v,str) for k,v in identity_handles.items()):raise ValueError('Identity map must be a JSON object of historical IDs to destination handles.')
    if len(set(identity_handles.values()))!=len(identity_handles):raise ValueError('Map distinct historical identities to distinct destination accounts.')
    if any(not re.fullmatch(r'[a-z0-9_.-]{3,48}',handle.lower()) for handle in identity_handles.values()):raise ValueError('Destination handles must be valid BriefReady handles.')

    db_path=find_d1(args.persist_to)
    conn=sqlite3.connect(db_path,timeout=10)
    conn.row_factory=sqlite3.Row
    conn.execute('PRAGMA foreign_keys=ON')
    try:
        migrations={row[0] for row in conn.execute('SELECT name FROM d1_migrations').fetchall()}
        if '0018_delivery_automation.sql' not in migrations:raise ValueError('Target D1 must have migrations through 0018.')
        owner=conn.execute('SELECT id,handle FROM users WHERE handle=? COLLATE NOCASE',(args.owner_handle,)).fetchone()
        if not owner:raise ValueError('Destination owner handle does not exist in the local D1.')
        handles={row['handle'].lower():row['id'] for row in conn.execute('SELECT id,handle FROM users').fetchall()}
        mapping={source:handles.get(handle.lower()) for source,handle in identity_handles.items()}
        if any(value is None for value in mapping.values()):raise ValueError('Every identity-map destination handle must exist in the local D1.')
        if len(set(mapping.values()))!=len(mapping):raise ValueError('Distinct historical identities cannot map to the same destination account.')
        owner_id=owner['id'];new_org=f"restore_{uuid.uuid4().hex}"
        rewrite_links(rows,old_org,new_org,args.new_ids)
        # Requirement IDs are logical keys inside the newly mapped project.
        for intent in rows['delivery_restore_intents']:
            intent['id']=uuid.uuid4().hex
            intent['organization_id']=new_org
        project_ids={row['token'] for row in rows['projects']}
        if any(conn.execute('SELECT 1 FROM projects WHERE token=?',(token,)).fetchone() for token in project_ids):raise ValueError('A project ID already exists in the destination; restore requires collision-free project identities.')
        mapped_users=set(mapping.values())|{owner_id}
        if any(notice['recipient'] not in mapping for notice in rows['notices']):raise ValueError('Every notice recipient needs an explicit identity mapping before restore.')

        # Reassemble base64 document chunks and verify every original object byte hash.
        chunks=normalize_document_chunks(rows['document_chunks']);rows['document_chunks']=chunks
        by_key={}
        for chunk in chunks:by_key.setdefault(chunk['key'],[]).append(chunk)
        for doc in rows['document_store']:
            if doc['project'] not in project_ids:raise ValueError('Document belongs to a foreign project.')
            doc_chunks=sorted(by_key.get(doc['key'],[]),key=lambda row:int(row['chunk_index']))
            if [c['chunk_index'] for c in doc_chunks]!=list(range(len(doc_chunks))) or len(doc_chunks)!=int(doc['chunk_count']):raise ValueError('Document chunk count does not match its manifest row.')
            file_bytes=b''.join(base64.b64decode(row['data'],validate=True) for row in doc_chunks)
            if len(file_bytes)!=int(doc['size']) or sha256(file_bytes)!=doc['sha256']:raise ValueError('Original document bytes fail their SHA-256 verification.')

        # Validate and remap structured JSON references by key, never by string replacement.
        source_ids=set()
        for table,column in (('organization_members','user_id'),('members','user_id'),('work_items','actor'),('work_versions','actor'),('activity','actor'),('notices','recipient'),('project_repairs','actor'),('semantic_pair_reviews','actor'),('audit_events','actor')):
            source_ids.update(row[column] for row in rows[table] if row.get(column))
        source_ids.update(row['source_user_id'] for row in rows['workspace_restore_identity_intents'])
        if set(identity_handles) - source_ids:
            raise ValueError('Identity map contains unknown historical users.')
        for table,column in (('snapshots','body'),('entities','body'),('work_items','body'),('work_versions','body'),('project_repairs','body'),('findings','data'),('findings','evidence'),('semantic_runs','statements'),('semantic_runs','warnings'),('semantic_runs','candidate_queue'),('semantic_pairs','reasons'),('audit_events','detail')):
            for row in rows[table]:
                try:value=json.loads(row[column])
                except Exception as exc:raise ValueError(f"Malformed nested JSON in {table}.{column}.") from exc
                mapped=identity_walk(value,None,source_ids,mapping)
                row[column]=json.dumps(mapped,ensure_ascii=False,separators=(',',':'),allow_nan=False)

        # Convert all nullable actor fields through the explicit identity map.
        for table,column in (('work_items','actor'),('work_versions','actor'),('activity','actor'),('project_repairs','actor'),('semantic_pair_reviews','actor'),('audit_events','actor')):
            for row in rows[table]:row[column]=mapping.get(row[column]) if row[column] else None

        # Build a new isolated workspace. Unmapped historic memberships become
        # inert intent rows; only explicitly mapped users receive grants.
        org_record=rows['organizations'][0]
        name=args.workspace_name or f"Restored {org_record['name']}"[:120]
        created=manifest.get('createdAt') or '1970-01-01T00:00:00Z'
        org_member_by_user={owner_id:{'organization_id':new_org,'user_id':owner_id,'role':'Owner','created':created}}
        intents=[]
        for row in rows['organization_members']:
            mapped_id=mapping.get(row['user_id'])
            intents.append({'id':f"intent_{uuid.uuid4().hex}",'organization_id':new_org,'project':None,'source_user_id':row['user_id'],'source_kind':'organization_member','role':row['role'],'created':created})
            if mapped_id:
                role='Owner' if row['role']=='Owner' and mapped_id==owner_id else row['role']
                existing=org_member_by_user.get(mapped_id)
                if not existing or (role=='Owner' and existing['role']!='Owner'):
                    org_member_by_user[mapped_id]={'organization_id':new_org,'user_id':mapped_id,'role':role,'created':row['created']}
        for project_row in rows['projects']:
            project_row['organization_id']=new_org;project_row['ai']=0
        member_by_key={(token,owner_id):{'project':token,'user_id':owner_id,'role':'Owner'} for token in project_ids}
        for row in rows['members']:
            mapped_id=mapping.get(row['user_id'])
            intents.append({'id':f"intent_{uuid.uuid4().hex}",'organization_id':new_org,'project':row['project'],'source_user_id':row['user_id'],'source_kind':'project_member','role':row['role'],'created':created})
            if mapped_id and any(item['user_id']==mapped_id for item in org_member_by_user.values()):
                key=(row['project'],mapped_id);existing=member_by_key.get(key)
                if not existing or (row['role']=='Owner' and existing['role']!='Owner'):
                    member_by_key[key]={'project':row['project'],'user_id':mapped_id,'role':row['role']}
        for row in rows['workspace_restore_identity_intents']:
            intents.append({'id':f"intent_{uuid.uuid4().hex}",'organization_id':new_org,'project':row['project'],'source_user_id':row['source_user_id'],'source_kind':row['source_kind'],'role':row['role'],'created':row['created']})
        for row in rows['semantic_runs']:
            if row['stage'] not in ('complete','partial','failed','cancelled','stale'):
                row['stage']='stale';row['error']='Imported backup; the original in-flight run is not resumable.'
        for row in rows['analysis_runs']:
            if row['status'] not in ('succeeded','complete','partial','failed','cancelled','stale'):
                row['status']='failed';row['error']='Imported backup; the original in-flight run is not resumable.'
        for row in rows['audit_events']:
            old_id=row['id'];row['id']=f"restore_event_{uuid.uuid4().hex}";row['organization_id']=new_org
            if row['resource_type'] in ('member','invitation') and row['resource_id'] in source_ids:
                row['resource_id']=mapping.get(row['resource_id']) or safe_label(row['resource_id'])
            row['action']='imported.'+row['action']
            try:detail=json.loads(row['detail'] or '{}')
            except Exception:detail={}
            if row['resource_type']=='integration':
                detail['connection_state']='disconnected'
            detail['restore_provenance']={'source_event_id':old_id,'source_organization':old_org,'historical_actor_label':safe_label(next((source for source,target in mapping.items() if target==row['actor']),'')) if row['actor'] else 'Historical user (unmapped)'}
            row['detail']=json.dumps(detail,ensure_ascii=False,separators=(',',':'))
        # Autoincrement IDs are generated afresh in the destination database.
        for table in ('events','snapshots','source_events','activity','notices'):
            for row in rows[table]:row.pop('id',None)

        conn.execute('BEGIN IMMEDIATE')
        if authorize is not None:
            authorize(conn)
        # Reject collisions for globally keyed data before the first domain write.
        collision_tables={'sources':'id','source_versions':'id','source_extractions':'id','source_segments':'id','work_items':'id','analysis_runs':'id','findings':'id','semantic_runs':'run_id','semantic_pair_reviews':'id','document_store':'key'}
        for table,column in collision_tables.items():
            values=[row[column] for row in rows[table]]
            for offset in range(0,len(values),400):
                part=values[offset:offset+400]
                if part and conn.execute(f"SELECT 1 FROM {table} WHERE {column} IN ({','.join('?' for _ in part)}) LIMIT 1",part).fetchone():
                    raise ValueError(f"A {table} identifier already exists in the destination.")
        # Keep the imported organization archived until the operator separately
        # verifies and activates this isolated restore.
        conn.execute("INSERT INTO organizations(id,name,kind,created,archived_at) VALUES(?,?,'team',?,?)",(new_org,name,created,created))
        insert_rows(conn,'organization_members',list(org_member_by_user.values()))
        insert_rows(conn,'projects',rows['projects'])
        insert_rows(conn,'members',list(member_by_key.values()))
        for row in intents:row['mapped_user_id']=mapping.get(row['source_user_id'])
        conn.executemany('INSERT INTO workspace_restore_identity_intents(id,organization_id,project,source_user_id,source_kind,role,mapped_user_id,created) VALUES(?,?,?,?,?,?,?,?)',[
            (r['id'],r['organization_id'],r['project'],r['source_user_id'],r['source_kind'],r['role'],r.get('mapped_user_id'),r['created']) for r in intents])
        for table in INSERT_ORDER:
            if table in ('projects','members','audit_events'):continue
            prepared=[]
            for row in rows[table]:
                if table=='notices':row['recipient']=mapping[row['recipient']]
                prepared.append(row)
            insert_rows(conn,table,prepared)
        # Imported audit records remain attributed only where the operator
        # explicitly mapped that historical actor to an existing account.
        insert_rows(conn,'audit_events',rows['audit_events'])
        if project_ids:
            conn.execute(f"UPDATE semantic_runs SET evidence_generation=(SELECT evidence_generation FROM projects WHERE token=semantic_runs.project) WHERE project IN ({','.join('?' for _ in project_ids)})",tuple(project_ids))
        project_count=len(project_ids);event_id=f"restore_event_{uuid.uuid4().hex}";request_id=f"restore_req_{uuid.uuid4().hex}"
        generation=conn.execute('SELECT generation FROM organizations WHERE id=?',(new_org,)).fetchone()[0]
        # Document fragments have been reassembled. Grants and intents are
        # rebuilt from the explicit mapping and the destination owner.
        expected = {table: len(records) for table, records in rows.items()}
        expected.update(organization_members=len(org_member_by_user), members=len(member_by_key),
                        workspace_restore_identity_intents=len(intents))
        verified_hash=staged_digest(conn,new_org,expected)
        inserted=conn.execute("INSERT INTO audit_events(id,organization_id,project,actor,action,resource_type,resource_id,outcome,request_id,detail,at) VALUES(?,?,NULL,?,'restore.staged','workspace',?,'success',?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'))",
          (event_id,new_org,owner_id,new_org,request_id,json.dumps({'restore_id':event_id,'manifest_hash':manifest['manifestSha256'],'project_count':project_count,'generation':generation,'verified_hash':verified_hash},separators=(',',':'))))
        if inserted.rowcount!=1:
            raise ValueError('Staging audit write failed.')
        fk=conn.execute('PRAGMA foreign_key_check').fetchall()
        if fk:raise ValueError(f"Destination foreign_key_check failed with {len(fk)} row(s).")
        conn.commit()
        return {'state':'staged','organization_id':new_org,'project_count':project_count,'manifest_sha256':manifest['manifestSha256'],'identity_intents':len(intents),'mapped_users':len(mapped_users)}
    except Exception:
        if conn.in_transaction:conn.rollback()
        raise
    finally:conn.close()

if __name__=='__main__':
    try:main()
    except Exception as error:
        print(f"restore rejected: {error}",file=sys.stderr)
        sys.exit(2)
