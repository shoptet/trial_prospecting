"""Build the Keboola configuration body of "Trial prospekt – ranní běh" from ranni_beh.sql.

Usage: python build_config.py <out.json> [--test]
  --test writes the outputs to out.c-trial-prospecting-test (full load) instead of the live tables.
Then: kbagent config update -p data-apps --component-id keboola.snowflake-transformation \
        --config-id 01ma24ynmm4zm3jsjq36n52gx4 --configuration-file <out.json>
"""
import json, re, sys
from pathlib import Path

SF = '"KBC_EUW3_2010"."in.c-l0-salesforce-selection".'
OUT = '"KBC_EUW3_3071"."out.c-trial-prospecting".'
IN = '"KBC_EUW3_3071"."in.c-trial-prospecting".'
SOURCES = {
    'project_c': SF + '"project_c"', 'lead': SF + '"lead"', 'user': SF + '"user"', 'recordtype': SF + '"recordtype"',
    'task': SF + '"task_incl_deleted"', 'polozky': OUT + '"polozky"', 'trial_lookup': OUT + '"trial_lookup"',
    'behy': OUT + '"behy"', 'udalosti': IN + '"udalosti"', 'nepritomnost': IN + '"nepritomnost"',
}

sql = Path(__file__).with_name('ranni_beh.sql').read_text(encoding='utf-8')
sql = re.sub(r'((?:FROM|JOIN)\s+)"(' + '|'.join(SOURCES) + r')"(?![.\w])', lambda m: m.group(1) + SOURCES[m.group(2)], sql)
statements = []
for chunk in re.split(r';\s*\n', sql):
    code = [l for l in chunk.splitlines() if l.strip() and not l.strip().startswith('--')]
    if code:
        statements.append('\n'.join(code) + ';')

test = '--test' in sys.argv
def out(src, table, pk):
    bucket = 'out.c-trial-prospecting-test' if test else ('in.c-trial-prospecting' if table == 'udalosti' else 'out.c-trial-prospecting')
    return {'source': src, 'destination': f'{bucket}.{table}', 'primary_key': pk, 'incremental': not test}

body = {
    'parameters': {'blocks': [{'name': 'Ranní běh', 'codes': [{'name': 'ranni_beh', 'script': statements}]}]},
    'storage': {'input': {'tables': []}, 'output': {'tables': [
        out('out_polozky', 'polozky', ['cast', 'polozka_id']),
        out('out_udalosti', 'udalosti', ['event_id']),
        out('out_behy', 'behy', ['beh_id', 'cast']),
    ]}},
}
Path(sys.argv[1]).write_text(json.dumps(body, ensure_ascii=False, indent=1), encoding='utf-8')
print(len(statements), 'statements,', 'test' if test else 'live', 'outputs')
