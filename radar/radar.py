"""AEGI Radar 360: bounded public demand sample, not global market measurement."""
import datetime as dt
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from pathlib import Path

UTC=dt.timezone.utc
NOW=dt.datetime.now(UTC)
TOPICS={
 "json_structure":r"invalid json|malformed json|structured output|json schema|json validation",
 "record_integrity":r"duplicate (?:id|record|identifier|order)|missing (?:field|key)|invalid type|data integrity",
 "workflow_reliability":r"workflow (?:fail|error|validation)|agent (?:output|validation)|pre.execution validation",
 "service_discovery":r"agent discovery|tool discovery|service discovery|mcp registry",
}
BUY=r"\b(?:paid service|willing to pay|budget of|looking to hire|bounty|purchase)\b"
SEARCH=["invalid JSON","structured output","data integrity","agent discovery"]
def fetch(url, github=False):
    headers={"User-Agent":"AEGI-Radar/0.1","Accept":"application/json"}
    if github and os.getenv("GH_TOKEN"):
        headers["Authorization"]="Bearer "+os.environ["GH_TOKEN"]
    with urllib.request.urlopen(urllib.request.Request(url,headers=headers),timeout=12) as res:
        return json.load(res)
def url(base, **args):
    return base+"?"+urllib.parse.urlencode(args)
def record(source,link,title,body,created,engagement):
    if not isinstance(title,str) or not isinstance(link,str): return None
    if not re.fullmatch(r"https://(?:github\.com/[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+/issues/\d+|stackoverflow\.com/questions/\d+|news\.ycombinator\.com/item\?id=\d+)",link): return None
    try:
        date=dt.datetime.fromisoformat(created.replace("Z","+00:00"))
        if not NOW-dt.timedelta(days=30)<=date<=NOW+dt.timedelta(minutes=5): return None
    except (ValueError,TypeError,AttributeError): return None
    text=title+" "+(body or "")[:4000]
    topics=[k for k,p in TOPICS.items() if re.search(p,text,re.I)]
    if not topics:return None
    return dict(source=source,url=link,created=date.isoformat(),topics=topics,
                engagement=max(0,int(engagement or 0)),purchase_language=bool(re.search(BUY,text,re.I)))
def scan(source,term):
    since=NOW-dt.timedelta(days=30)
    if source=="github":
        data=fetch(url("https://api.github.com/search/issues",q=f'"{term}" is:issue created:>={since.date()}',sort="created",order="desc",per_page=20),True)
        return [record(source,x.get("html_url"),x.get("title"),x.get("body"),x.get("created_at"),x.get("comments")) for x in data.get("items",[])]
    if source=="stackoverflow":
        data=fetch(url("https://api.stackexchange.com/2.3/search/advanced",site="stackoverflow",q=term,fromdate=int(since.timestamp()),sort="creation",order="desc",pagesize=20))
        return [record(source,f"https://stackoverflow.com/questions/{x['question_id']}",x.get("title"),"",dt.datetime.fromtimestamp(x["creation_date"],UTC).isoformat(),x.get("answer_count")) for x in data.get("items",[])]
    data=fetch(url("https://hn.algolia.com/api/v1/search_by_date",query=term,tags="story",numericFilters=f"created_at_i>{int(since.timestamp())}",hitsPerPage=20))
    return [record(source,f"https://news.ycombinator.com/item?id={x['objectID']}",x.get("title"),x.get("story_text"),x.get("created_at"),x.get("num_comments")) for x in data.get("hits",[])]
def aggregate(items):
    output={}
    for topic in TOPICS:
        rows=[x for x in items if topic in x["topics"]]
        ages=[(NOW-dt.datetime.fromisoformat(x["created"])).total_seconds()/86400 for x in rows]
        recent=sum(0<=a<7 for a in ages)
        previous=sum(7<=a<14 for a in ages)
        output[topic]={"sample_count_30d":len(rows),"last_7d":recent,"previous_7d":previous,
          "sample_change_pct":round((recent-previous)*100/previous,1) if previous else None,
          "engagement_sum":sum(x["engagement"] for x in rows),
          "purchase_language_count":sum(x["purchase_language"] for x in rows),
          "confirmed_purchase_intent":None,"competitor_saturation":None,
          "sources":sorted({x["source"] for x in rows}),
          "evidence":[x["url"] for x in sorted(rows,key=lambda x:(x["purchase_language"],x["engagement"],x["created"]),reverse=True)[:5]]}
    return output
def selftest():
    today=NOW.isoformat()
    x=record("github","https://github.com/example/project/issues/1","Invalid JSON","willing to pay",today,3)
    assert x and x["purchase_language"] and "json_structure" in x["topics"]
    assert record("github","https://example.com/","Invalid JSON","",today,0) is None
    assert record("github","https://github.com/example/project/issues/1","Hello","",today,0) is None
    assert aggregate([x])["json_structure"]["last_7d"]==1
    assert aggregate([x])["json_structure"]["sample_change_pct"] is None
    print("SELFTEST OK")
def main():
    selftest()
    if "--test" in sys.argv:return
    items={}; coverage={}
    for source in ("github","stackoverflow","hackernews"):
        success=0; errors=[]
        for term in SEARCH:
            try:
                rows=scan(source,term)
                success+=1
                for item in rows:
                    if item:items[item["url"]]=item
            except Exception as exc:
                errors.append({"query":term,"type":type(exc).__name__,"http":getattr(exc,"code",None)})
        coverage[source]={"successful_queries":success,"attempted_queries":len(SEARCH),"errors":errors}
    report={"version":"0.1","timestamp":NOW.isoformat(),"coverage":coverage,"unique_signals":len(items),
            "topics":aggregate(list(items.values())),"external_messages_sent":0,"paid_calls":0,
            "limitations":"Search samples capped at 20 per query, not exhaustive. Cross-topic counts overlap. Change in sample is not market growth. Engagement counts differ by source. Purchase keywords are not verified intent. No private agent traffic measured."}
    Path("radar-report.json").write_text(json.dumps(report,indent=2))
    print("RADAR_RESULT "+json.dumps(report))
    if os.getenv("GITHUB_STEP_SUMMARY"):
        with open(os.environ["GITHUB_STEP_SUMMARY"],"a") as f:
            f.write("## AEGI Radar 360\n\nUnique public signals: "+str(len(items))+"\n\n| Topic | 30d sample | Last 7d | Prior 7d | Purchase-language signals |\n|---|---:|---:|---:|---:|\n")
            for k,v in report["topics"].items():
                f.write(f"| {k} | {v['sample_count_30d']} | {v['last_7d']} | {v['previous_7d']} | {v['purchase_language_count']} |\n")
            f.write("\n"+report["limitations"]+"\n\n")
            for s,v in coverage.items():f.write(f"- {s}: {v['successful_queries']}/{v['attempted_queries']} queries successful\n")
            for k,v in report["topics"].items():
                f.write("\n### "+k+"\n")
                for link in v["evidence"]:f.write("- "+link+"\n")
    if not any(x["successful_queries"] for x in coverage.values()):raise SystemExit(1)
if __name__=="__main__":main()
