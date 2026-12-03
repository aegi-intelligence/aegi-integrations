"""Bounded public demand discovery. Read-only; no outreach, purchases or personal profiles."""
import os, json, re, urllib.request, urllib.parse, datetime
from pathlib import Path

QUERIES = [
    '"structured output" "validation" is:issue is:open',
    '"invalid JSON" "agent" is:issue is:open',
    '"duplicate" "validation" repo:n8n-io/n8n is:issue is:open',
    '"schema validation" "MCP" is:issue is:open',
    '"missing fields" "validation" is:issue is:open',
]
PATTERNS = [
    (r'invalid json|malformed json|json validation', 3),
    (r'duplicate (?:id|record|identifier)|missing (?:field|key)|invalid type', 4),
    (r'structured output|schema validation|data integrity', 2),
    (r'agent|workflow|mcp|automation', 1),
]
def score(title):
    return sum(weight for pattern, weight in PATTERNS if re.search(pattern,title,re.I))
def lookup(query):
    url = 'https://api.github.com/search/issues?' + urllib.parse.urlencode(
        {'q':query,'sort':'updated','order':'desc','per_page':10})
    headers = {'Accept':'application/vnd.github+json','User-Agent':'AEGI-demand-research/0.1'}
    if os.getenv('GH_TOKEN'):
        headers['Authorization']='Bearer '+os.environ['GH_TOKEN']
    with urllib.request.urlopen(urllib.request.Request(url,headers=headers),timeout=15) as response:
        return json.load(response)
def main():
    since=(datetime.datetime.now(datetime.timezone.utc)-datetime.timedelta(days=30)).date().isoformat()
    found={}; failures=[]; completed=0
    for i,query in enumerate(QUERIES):
        try:
            result=lookup(query+' updated:>='+since)
            completed+=1
            for item in result.get('items',[]):
                title=item.get('title','')
                link=item.get('html_url','')
                if not re.fullmatch(r'https://github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/issues/[0-9]+',link): continue
                rank=score(title)
                if rank>=3:
                    found[link]={'url':link,'score':rank,'updated_at':item.get('updated_at')}
        except Exception as exc:
            failures.append({'query_index':i,'error_type':type(exc).__name__,'status':getattr(exc,'code',None)})
    candidates=sorted(found.values(),key=lambda x:(x['score'],x['updated_at'] or ''),reverse=True)[:15]
    report={'timestamp':datetime.datetime.now(datetime.timezone.utc).isoformat(),'queries_completed':completed,'queries_failed':failures,'candidates':candidates,'external_messages_sent':0,'paid_calls':0,'note':'Keyword relevance only; no confirmed purchase intent. Review issue context and community rules before outreach.'}
    Path('active-broadcast-report.json').write_text(json.dumps(report,indent=2))
    print(json.dumps(report,indent=2))
    summary=os.getenv('GITHUB_STEP_SUMMARY')
    if summary:
        with open(summary,'a') as f:
            f.write('## AEGI Active Broadcast — public demand scan\n\n')
            f.write(f'Queries completed: {completed}/{len(QUERIES)}. Candidate issues: {len(candidates)}. External messages: 0.\n\n')
            for c in candidates:
                f.write(f"- Score {c['score']}: {c['url']}\n")
            f.write('\nCandidates require contextual review. No automatic outreach or paid execution.\n')
    if not completed: raise SystemExit(1)
if __name__=='__main__': main()
