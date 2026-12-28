import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {execFileSync} from 'node:child_process'
import {select,lead} from './korean-reserve.mjs'

const date='2026-12-28'
const row=n=>({url:'https://design.co.kr/article/'+(100000+n)+'/',title:'서울의 공간 디자인 '+n,originalDate:'2026-12-21T00:00:00Z',summary:'서울의 건축 작업을 소개한 전시에서 '+n+'번 공간에 쓰인 빛과 재료를 살펴보고 오래된 건축물을 재해석한 방식을 설명한다.'})
test('reject duplicate, unrelated, empty, stale and truncated entries',()=>{
 const pool=[row(0),row(1),row(1),{...row(2),summary:''},{...row(3),originalDate:'2024-10-20'},{...row(4),url:'https://example.org/4'},{...row(5),summary:row(5).summary+'…'}]
 assert.deepEqual(select(pool,[row(0)],date),[row(1)])
 assert.equal(lead({excerpt:{rendered:'<p>짧은 문구</p>'},content:{rendered:'<p>'+row(1).summary+'</p>'}}),row(1).summary)
})
for(const initial of [0,6,15])test('offline KR recovery from '+initial+' is idempotent',t=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'ref-reserve-'))
 t.after(()=>fs.rmSync(dir,{recursive:true,force:true}))
 fs.mkdirSync(path.join(dir,'data/archives'),{recursive:true})
 const write=(file,doc)=>fs.writeFileSync(path.join(dir,'data',file),JSON.stringify(doc))
 for(const tab of ['update','cinema'])write('archives/'+tab+'-archive.json',{items:[]})
 const existing=Array.from({length:initial},(_,i)=>({...row(i),date}))
 write('archives/korean-code-archive.json',{items:existing})
 write('korean-code-reserve.json',Array.from({length:40},(_,i)=>row(i)))
 const url=new URL('./korean-reserve.mjs',import.meta.url).href
 execFileSync(process.execPath,['--input-type=module','-e',
  'import {replenish} from '+JSON.stringify(url)+'; for(let i=0;i<2;i++)await replenish({offline:true,date:"2026-12-28"})'],{cwd:dir})
 const items=JSON.parse(fs.readFileSync(path.join(dir,'data/archives/korean-code-archive.json'))).items
 assert.equal(items.length,15)
 assert.equal(new Set(items.map(i=>i.url)).size,15)
 assert(existing.every(i=>items.some(j=>j.url===i.url)))
 assert.equal(items.filter(i=>i.contentInsight?.role==='korean-code').length,15-initial)
})
