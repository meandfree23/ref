import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import {pathToFileURL} from 'node:url'
import {todayKstKey} from './research-policy.mjs'
import {identityKeySet, referenceIdentityKeys} from './reference-identity.mjs'
import {curationTitleKey,canonicalCurationUrl} from './curation-policy.mjs'
import {isExcludedSourceUrl,isRejectedCinemaItem} from './source-link-policy.mjs'

export const starts = {updates:'2026-06-18','korean-code':'2026-07-31',cinema:'2026-07-31'}
const tabs = Object.keys(starts)
const file = t => 'data/archives/'+(t==='updates'?'update':t)+'-archive.json'
const day = i => new Date(+new Date(i.date||i.archivedAt)+32400000).toISOString().slice(0,10)
const read = path => JSON.parse(fs.readFileSync(path,'utf8'))
export function gaps(items,start,end,key=day) {
  const counts = new Map()
  for(const item of items) counts.set(key(item),(counts.get(key(item))||0)+1)
  const result=[]
  for(let ms=Date.parse(start);ms<=Date.parse(end);ms+=86400000){
    const date=new Date(ms).toISOString().slice(0,10)
    const count=counts.get(date)||0
    if(count!==15) result.push({date,count,missing:Math.max(0,15-count)})
  }
  return result
}

export function restore(tab,items,prior,used,until){
  const need=new Map(gaps(items,starts[tab],until).map(g=>[g.date,g.missing]))
  const titles=new Set(items.map(curationTitleKey).filter(Boolean))
  const restored=[]
  for(const i of prior){
    const date=day(i)
    if(!need.get(date)||!canonicalCurationUrl(i.url)||!i.titleKo?.trim()||!i.summaryKo?.trim()) continue
    if(isExcludedSourceUrl(i.url)||(tab==='cinema'&&isRejectedCinemaItem(i))) continue
    const keys=referenceIdentityKeys(i), title=curationTitleKey(i)
    if(!keys.length||keys.some(k=>used.has(k))||(title&&titles.has(title))) continue
    items.push(i)
    keys.forEach(k=>used.add(k))
    if(title)titles.add(title)
    restored.push({tab,date,url:i.url})
    need.set(date,need.get(date)-1)
  }
  return restored
}

function run(){
  const today=todayKstKey()
  const docs=Object.fromEntries(tabs.map(t=>[t,read(file(t))]))
  const used=identityKeySet(tabs.flatMap(t=>docs[t].items))
  const report={today,restored:[],remaining:[]}
  for(const t of tabs){
    const items=docs[t].items
    if(process.argv.includes('--restore')){
      const size=items.length
      for(const rev of ['HEAD','HEAD^','HEAD^^']){
        if(!gaps(items,starts[t],today).some(g=>g.date<today&&g.missing))break
        let previous
        try{previous=JSON.parse(execFileSync('git',['show',rev+':'+file(t)],{maxBuffer:128*1024*1024,stdio:['ignore','pipe','ignore']}))}
        catch{console.warn('Snapshot unavailable',rev,t);continue}
        report.restored.push(...restore(t,items,previous.items,used,today))
      }
      if(items.length!==size){
        items.sort((a,b)=>day(b).localeCompare(day(a)))
        fs.writeFileSync(file(t)+'.tmp',JSON.stringify(docs[t]))
        fs.renameSync(file(t)+'.tmp',file(t))
      }
    }
    for(const g of gaps(items,starts[t],today))report.remaining.push({tab:t,...g})
    if(process.argv.includes('--exported')){
      const published=read('public/data/'+t+'-all.json').items
      const repaired=new Set(items.filter(i=>i.backfilledAt).map(i=>i.url))
      if(published.some(i=>repaired.has(i.u)&&(!i.sum?.trim()||!i.t?.trim())))throw Error('Empty backfill: '+t)
      const expected=new Set(items.map(i=>day(i)+' '+i.url))
      if(expected.size!==published.length||published.some(i=>!expected.delete(i.day+' '+i.u))){
        throw Error('Export differs from archive: '+t)
      }
    }
  }
  const message='History '+today+' · restored '+report.restored.length+' · missing '+report.remaining.reduce((n,g)=>n+g.missing,0)
  console.log(message,JSON.stringify(report))
  if(process.env.GITHUB_STEP_SUMMARY)fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY,
    '### '+message+'\n'+report.remaining.map(g=>'- '+g.tab+' '+g.date+' '+g.count+'/15').join('\n')+'\n')
  if(process.argv.includes('--strict')&&report.remaining.length)process.exitCode=1
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)run()
