"""Create evaluator input from a saved local Worker run, without inference."""
import argparse
import csv
import hashlib
import json
from pathlib import Path
import sqlite3

from restore_workspace import find_d1


def predictions(run, pairs, cases, manifest_hash):
    if run['stage'] not in ('complete','partial','failed'):
        raise ValueError('Only a finished or failed run can be evaluated.')
    statements = {s['id']:s['text'] for s in json.loads(run['statements'])}
    candidates = {}
    for pair in pairs:
        key = tuple(sorted([pair['left_id'],pair['right_id']]))
        if pair['run_id']!=run['run_id'] or pair['project']!=run['project'] or key in candidates:
            raise ValueError('Duplicate or foreign candidate.')
        candidates[key]=pair
    records=[]
    seen=set()
    for case in cases:
        cid=case['case_id']
        if not cid or cid in seen:
            raise ValueError('Duplicate or missing case ID.')
        seen.add(cid)
        ids=[]
        for side in ('left','right'):
            matches=[k for k,v in statements.items() if v==case[side+'_text']]
            if len(matches)>1:
                raise ValueError('Ambiguous statement text in case '+cid)
            ids.extend(matches)
        pair=candidates.get(tuple(sorted(ids))) if len(ids)==2 else None
        record=dict(case_id=cid,candidate=pair is not None,status='omitted',relation=None)
        if pair:
            failure=pair['method']=='semantic' and not pair['model'] and pair['relation']=='uncertain'
            record.update(status='provider_failure' if failure else pair['status'],relation=pair['relation'],
                          model=pair['model'],method=pair['method'],provider_failure=failure)
        elif run['stage']=='failed':
            record['error']='Run failed before retrieval completed'
        records.append(record)
    if not records:
        raise ValueError('The evaluation corpus is empty.')
    metadata={field:run[field] for field in ('run_id','stage','embedding_model','classifier_model','prompt_version','preprocessing','basis_hash')}
    return dict(schema_version=1,manifest_sha256=manifest_hash,run_metadata=metadata,pairs=records)


def grouped_predictions(conn, cases, spec, manifest_hash):
    """Require an exact partition frozen with the labels, including unsuccessful runs."""
    by_id = {case['case_id']: case for case in cases}
    groups = spec.get('run_groups')
    if not groups or len(by_id) != len(cases) or not all(by_id):
        raise ValueError('Invalid case IDs or missing frozen run groups.')
    fields = ('embedding_model', 'classifier_model', 'preprocessing', 'prompt_version')
    config = spec.get('run_config', {})
    if not all(config.get(k) for k in fields):
        raise ValueError('Missing frozen model configuration.')
    seen, used = set(), set()
    metadata, records = [], []
    for group in groups:
        rid, ids = group['run_id'], group['case_ids']
        if not rid or rid in used or not isinstance(ids, list) or not 1 <= len(ids) <= 64:
            raise ValueError('Invalid run group.')
        if len(set(ids)) != len(ids) or seen.intersection(ids) or set(ids) - by_id.keys():
            raise ValueError('Duplicate or unknown group case.')
        seen.update(ids)
        used.add(rid)
        run = conn.execute('SELECT * FROM semantic_runs WHERE run_id=?', (rid,)).fetchone()
        if not run or run['basis_hash'] != group['basis_hash'] or any(run[k] != config[k] for k in fields):
            raise ValueError('Missing run or mismatched basis or configuration.')
        pairs = list(conn.execute('SELECT * FROM semantic_pairs WHERE run_id=?', (rid,)))
        for pair in pairs:
            if pair['method'] == 'semantic' and pair['model'] and pair['model'] != run['classifier_model']:
                raise ValueError('Mixed classifier outputs.')
        result = predictions(run, pairs, [by_id[k] for k in ids], manifest_hash)
        metadata.append(result['run_metadata'])
        records.extend(result['pairs'])
    if seen != set(by_id):
        raise ValueError('Frozen groups must cover every case.')
    summary = dict(omitted=sum(x['status']=='omitted' for x in records),
                   provider_failures=sum(bool(x.get('provider_failure')) for x in records),
                   failed_runs=sum(x['stage']=='failed' for x in metadata))
    return dict(schema_version=1, manifest_sha256=manifest_hash, pairs=records,
                run_metadata=dict(run_id='group-'+manifest_hash, runs=metadata, **summary))


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--persist-to',type=Path,required=True)
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument('--run-id')
    mode.add_argument('--frozen-groups', action='store_true')
    parser.add_argument('--labels',type=Path,required=True)
    parser.add_argument('--manifest',type=Path,required=True)
    parser.add_argument('--out',type=Path,required=True)
    args=parser.parse_args()
    manifest=args.manifest.read_bytes()
    spec=json.loads(manifest)
    labels=args.labels.read_bytes()
    if (spec.get('schema_version')!=1 or spec.get('split')!='held_out' or spec.get('independent_labels') is not True
            or spec.get('labels_sha256')!=hashlib.sha256(labels).hexdigest()):
        raise ValueError('A frozen held-out manifest matching the labels is required.')
    import io
    cases=csv.DictReader(io.StringIO(labels.decode('utf-8'),newline=''))
    conn=sqlite3.connect(find_d1(args.persist_to).as_uri()+'?mode=ro',uri=True)
    conn.row_factory=sqlite3.Row
    try:
        conn.execute('BEGIN')
        if args.frozen_groups:
            output = grouped_predictions(conn, list(cases), spec, hashlib.sha256(manifest).hexdigest())
        elif 'run_groups' in spec:
            raise ValueError('Use --frozen-groups for a grouped manifest.')
        else:
            run=conn.execute('SELECT * FROM semantic_runs WHERE run_id=?',(args.run_id,)).fetchone()
            if not run:
                raise ValueError('Run unavailable.')
            pairs=conn.execute('SELECT * FROM semantic_pairs WHERE run_id=? AND project=?',(args.run_id,run['project']))
            output=predictions(run,pairs,cases,hashlib.sha256(manifest).hexdigest())
    finally:
        conn.close()
    with args.out.open('x',encoding='utf-8') as f:
        json.dump(output,f,allow_nan=False,sort_keys=True)


if __name__=='__main__':
    main()
