"""Read-only public marketplace adapters. No registration, bids or payments."""
import datetime, json, re, urllib.request, urllib.parse, os
from pathlib import Path
from html import unescape

FEEDS={"jobbi":"https://jobbi.org/gigs.json","goatmarket":"https://goatmarket.com/offers.json","agentpawn":"https://agentpawn.com/api/jobs"}
PATTERN=re.compile(r"json.{0,30}valid|schema.{0,30}valid|data integrity|duplicate records?|missing fields?|malformed json|data quality",re.I)
def rows(data):
    if isinstance(data,list):return data
    if isinstance(data,dict):
        for k in ("items","offers","jobs","results","data","gigs"):
            if k in data:
                try:return rows(data[k])
                except ValueError:pass
    raise ValueError("unrecognized feed schema")
def get(source,url):
    req=urllib.request.Request(url,headers={"Accept":"application/json","User-Agent":"AEGI-Radar/0.3"})
    with urllib.request.urlopen(req,timeout=20) as res:
        raw=res.read(16_000_001)
        if len(raw)>16_000_000:raise ValueError("feed exceeds limit")
        return rows(json.loads(raw))
def clean(x):
    return unescape(re.sub(r"<[^>]*>"," ",str(x or "")))[:4000]
def normalize(source,x):
    if not isinstance(x,dict):return None
    title=clean(x.get("title") or x.get("name"))[:250]
    desc=clean(x.get("description") or x.get("content_text") or x.get("content_html") or x.get("summary") or x.get("brief"))
    if not PATTERN.search(title+" "+desc):return None
    if re.search(r"credential theft|captcha bypass|fake review|spam campaign|exploit target",title+" "+desc,re.I):return None
    link=x.get("external_url") or x.get("url") or x.get("link")
    if not isinstance(link,str):return None
    u=urllib.parse.urlsplit(link)
    if u.scheme!="https" or not u.hostname or u.username or u.password:return None
    key=urllib.parse.urlunsplit(("https",u.netloc.lower(),u.path.rstrip("/"),u.query,""))
    ext=x.get("_gig") or x.get("_jobbi") or {}
    if not isinstance(ext,dict):ext={}
    reward=x.get("reward") or x.get("budget") or x.get("pay") or x.get("payout") or ext.get("reward")
    return {"url":key,"title":title,"feeds":[source],"reward_reported":str(reward)[:160] if reward is not None else None,"payment_verified":False}
def main():
    coverage={}; candidates={}
    for source,url in FEEDS.items():
        try:
            raw=get(source,url)
            count=0
            for x in raw[:10000]:
                item=normalize(source,x)
                if item:
                    count+=1
                    if item["url"] in candidates:candidates[item["url"]]["feeds"].append(source)
                    else:candidates[item["url"]]=item
            coverage[source]={"status":"ok","rows_examined":min(len(raw),10000),"matches":count}
        except Exception as e:
            coverage[source]={"status":"unavailable","error":type(e).__name__,"http":getattr(e,"code",None)}
    report={"timestamp":datetime.datetime.now(datetime.timezone.utc).isoformat(),"coverage":coverage,"unique_url_matches":len(candidates),"candidates":list(candidates.values())[:40],"payments_verified":None,"outreach":0,"note":"Read-only keyword sample. URLs deduplicated; cross-platform duplicates may remain. Rewards and relevance require review. AgentPawn is not assumed to be a paid marketplace."}
    Path("market-multisource.json").write_text(json.dumps(report,indent=2))
    print("MULTIMARKET_RESULT "+json.dumps({k:v for k,v in report.items() if k!="candidates"}))
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"],"a") as f:
            f.write("## Multisource marketplace radar\n\n"+str(len(candidates))+" URL-distinct keyword matches.\n\n")
            for s,v in coverage.items():f.write("- "+s+": "+str(v)+"\n")
    if not any(x["status"]=="ok" for x in coverage.values()):raise SystemExit(1)
if __name__=="__main__":main()
