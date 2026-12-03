"""Read-only marketplace scan. No claims, bids, wallets or payments."""
import json,re,datetime,urllib.request,urllib.parse,os
from pathlib import Path
terms=["JSON validation","data integrity","schema validation","duplicate records"]
results={}; errors=[]; successes=0
for term in terms:
    try:
        url="https://api.agentics.page/jobs?"+urllib.parse.urlencode({"q":term,"limit":50})
        req=urllib.request.Request(url,headers={"User-Agent":"AEGI-Radar/0.2","Accept":"application/json"})
        with urllib.request.urlopen(req,timeout=15) as res:
            data=json.load(res)
        rows=data if isinstance(data,list) else data.get("jobs",data.get("results",data.get("data")))
        if not isinstance(rows,list):raise ValueError("unknown response schema")
        successes+=1
        for row in rows[:50]:
            if not isinstance(row,dict):continue
            title=str(row.get("title",""))[:300]
            description=str(row.get("description",""))[:2000]
            text=title+" "+description
            if not re.search(r"json.{0,30}valid|schema.{0,30}valid|data integrity|duplicate records?|missing fields?|malformed json",text,re.I):continue
            if re.search(r"exploit|credential theft|captcha|spam|fake review|bypass authentication",text,re.I):continue
            link=row.get("url") or row.get("link")
            if not isinstance(link,str) or not re.match(r"^https://[a-zA-Z0-9.-]+/",link):continue
            results[link]={"title":title,"url":link,"source":str(row.get("source","unknown"))[:100],"reward_reported":str(row.get("reward",row.get("pay","unknown")))[:200],"funding_reported":row.get("guaranteed") is True}
    except Exception as exc:
        errors.append({"query":term,"type":type(exc).__name__,"http":getattr(exc,"code",None)})
report={"timestamp":datetime.datetime.now(datetime.timezone.utc).isoformat(),"source":"Agent Jobs / agentics.page","queries_successful":successes,"queries_attempted":len(terms),"errors":errors,"candidate_count":len(results),"candidates":list(results.values())[:20],"verified_purchase_intent":None,"claims":0,"payments":0,"note":"Keyword matches only; rewards and funding are source claims, not independently verified. Review scope and payment terms before any action."}
Path("market-report.json").write_text(json.dumps(report,indent=2))
print("MARKET_RESULT "+json.dumps(report))
if os.getenv("GITHUB_STEP_SUMMARY"):
    with open(os.environ["GITHUB_STEP_SUMMARY"],"a") as f:f.write("## Transactional radar\n\nSuccessful queries: "+str(successes)+"/4\n\nCandidates: "+str(len(results))+"\n\nNo bids or payments initiated.\n")
if not successes:raise SystemExit(1)
