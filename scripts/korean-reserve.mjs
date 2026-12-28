import fs from 'node:fs'
import {pathToFileURL} from 'node:url'
import {stripTags} from './article-text.mjs'
import {enrichWithContentInsight} from './content-insight-core.mjs'
import {isBlockedItem} from './source-policy.mjs'
import {isExcludedSourceUrl} from './source-link-policy.mjs'
import {hasCompleteKoreanLocalization} from './korean-translation-core.mjs'
import {curationTitleKey,canonicalCurationUrl} from './curation-policy.mjs'
import {identityKeySet,referenceIdentityKeys} from './reference-identity.mjs'
import {todayKstKey,kstDateKeyToIso,dailyResearchItemTarget as target} from './research-policy.mjs'
import {readKoreanCodeArchive,readCinemaArchive,readUpdateArchive,archiveKoreanCodeUpdates} from './update-archive.mjs'

const sources=[
 ['design.co.kr','월간디자인','디자인/광고'],
 ['visla.kr','비슬라','음악/문화'],
 ['magazine.brique.co','브리크 매거진','건축/공간']
]
const reservePath='data/korean-code-reserve.json'
const local=/대한민국|국립|국내|우리나라|부천|광주|강원|강남|경주|성동구|성수동|대학로|충청|한남동|잠실|용산|세종시|청주|울릉도|해방촌|김해|홍대|종로|이태원|제천|국악|판소리|한국|국내|우리나라|서울|경기도|인천|부산|대구|대전|광주|전주|제주|울산|강릉|한옥|한글|한강|서촌|을지로|성수동|연희동|홍대|케이팝|K-?팝|국립현대미술관/
const topic=/일러스트|재즈|힙합|시각|타투|페스티벌|밴드|사운드|애니메이션|콘서트|다큐멘터리|건축|공간|전시|예술|미술|작가|공예|디자인|공연|음악|앨범|음반|뮤직비디오|사진|영화|패션|브랜드|시각|도시|박물관|갤러리/
const noise=/^\[알림|^\[공지|광고 문의|출품작 모집|참가자 모집|접수 마감|예약 판매|^\[모집|이 글은 .*영역에서|스크랩한 .*기사|appeared first|\[AD\]/i
const norm=s=>s.toLowerCase().replace(/[^\p{L}\p{N}]/gu,'')
const kst=d=>new Date(Date.parse(d)+32400000).toISOString().slice(0,10)
export function select(pool,existing,date,stats={}){
 const keys=identityKeySet(existing),titles=new Set(existing.map(curationTitleKey))
 const summaries=new Set(existing.map(i=>norm(i.summaryKo||'')))
 const groups=sources.map(()=>[])
 function reject(k){stats[k]=(stats[k]||0)+1}
 for(const row of pool){
  try{
   const {url,title,summary,originalDate}=row
   const link=new URL(url),idx=sources.findIndex(([host])=>link.hostname===host)
   if(idx<0||link.protocol!=='https:'||!canonicalCurationUrl(url)||isExcludedSourceUrl(url)||isBlockedItem(row)){reject('source');continue}
   const age=(Date.parse(date)-Date.parse(kst(originalDate)))/86400000
   if(age<0||age>365){reject('date');continue}
   const text=title+' '+summary
   if(!local.test(text)||!topic.test(text)||noise.test(text)){reject('topic');continue}
   if(title.length<5||summary.length<55||summary.length>360||/…|\.\.\.|\[\.\.\.\]/.test(summary)||norm(title)===norm(summary)||!hasCompleteKoreanLocalization({titleKo:title,summaryKo:summary})){reject('quality');continue}
   const itemKeys=referenceIdentityKeys(row),t=curationTitleKey(row)
   if(!t||!itemKeys.length||itemKeys.some(k=>keys.has(k))||titles.has(t)||summaries.has(norm(summary))){reject('duplicate');continue}
   itemKeys.forEach(k=>keys.add(k));titles.add(t);summaries.add(norm(summary))
   groups[idx].push({url,title,summary,originalDate})
  }catch{reject('malformed')}
 }
 for(const g of groups)g.sort((a,b)=>b.originalDate.localeCompare(a.originalDate))
 const out=[]
 while(groups.some(g=>g.length))for(const g of groups)if(g.length)out.push(g.shift())
 return out
}
export function lead(post){
 const excerpt=stripTags(post.excerpt?.rendered||'')
 if(excerpt.length>=55&&excerpt.length<=300&&!/…|\.\.\./.test(excerpt))return excerpt
 const body=stripTags(post.content?.rendered||'')
 const sentences=body.match(/[^.!?。]+[.!?。](?=\s|$)/gu)||[]
 let result=''
 for(const part of sentences.slice(0,3)){
  result=(result+' '+part.trim()).trim()
  if(result.length>=55)break
 }
 return result.length<=300?result:''
}
async function page(host,n){
 if(host==='magazine.brique.co'&&n>1)return []
 const url='https://'+host+'/wp-json/wp/v2/posts?per_page=60&page='+n+'&_fields=link,title,date,excerpt,content'
 const res=await fetch(url,{signal:AbortSignal.timeout(10000)})
 if(!res.ok)throw Error('HTTP '+res.status)
 const posts=await res.json()
 return posts.flatMap(p=>{
  try{
   if(new URL(p.link).hostname!==host)return []
   return [{url:p.link,title:stripTags(p.title.rendered),summary:lead(p),originalDate:new Date(p.date+'+09:00').toISOString()}]
  }catch{return []}
 })
}
export function prepare(row,date){
 const [host,sourceName,field]=sources.find(([h])=>h===new URL(row.url).hostname)
 const now=new Date().toISOString()
 return enrichWithContentInsight({...row,id:host+'-'+row.url,sourceId:host,sourceName,sourceUrl:'https://'+host+'/',field,
  date:kstDateKeyToIso(date),titleKo:row.title,articleTitle:row.title,summaryKo:row.summary,insight:row.summary,
  sourceLayer:'korean-reserve',backfilledAt:now,backfillFor:date,archivedAt:now,dateLabel:date},{role:'korean-code'})
}
export async function replenish({date=todayKstKey(),dry=false,offline=false}={}){
 const [k,u,c]=await Promise.all([readKoreanCodeArchive(),readUpdateArchive(),readCinemaArchive()])
 const all=[...k.items,...u.items,...c.items]
 const count=k.items.filter(i=>kst(i.date||i.archivedAt)===date).length
 let pool=fs.existsSync(reservePath)?JSON.parse(fs.readFileSync(reservePath)):[]
 let ready=select(pool,all,date)
 if(!offline&&ready.length-Math.max(0,target-count)<45){
  for(let n=1;n<=4;n++){
   const batches=await Promise.allSettled(sources.map(([host])=>page(host,n)))
   batches.forEach((b,index)=>{
    if(b.status==='fulfilled')pool.push(...b.value)
    else console.warn('Reserve unavailable',sources[index][0],b.reason.message)
   })
   ready=select(pool,all,date)
   if(ready.length>=75)break
  }
 }
 const rejected={}
 ready=select(pool,all,date,rejected)
 const additions=ready.slice(0,Math.max(0,target-count)).map(i=>prepare(i,date))
 if(!dry&&additions.length)await archiveKoreanCodeUpdates(additions,{collectionDate:kstDateKeyToIso(date),mergeExistingSnapshot:true,useCollectionDate:true})
 const after=dry?count+additions.length:(await readKoreanCodeArchive()).items.filter(i=>kst(i.date||i.archivedAt)===date).length
 const reserve=ready.slice(dry?0:Math.max(0,after-count),120)
 if(!dry)fs.writeFileSync(reservePath,JSON.stringify(reserve,null,2)+'\n')
 const report={date,count,after,reserve:reserve.length,rejected,added:after-count}
 console.log(JSON.stringify(report))
 if(!dry&&process.env.GITHUB_STEP_SUMMARY&&process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,'### Korean Code '+date+'\n'+count+' → '+after+' / '+target+' · reserve '+reserve.length+'\n')
 if(after<target||reserve.length<15)console.warn('::warning::Korean Code coverage or reserve below target')
 return {reserve,report}
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)await replenish()
